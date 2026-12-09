import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type {AddressInfo} from 'node:net';
import readWorkbook from 'read-excel-file/node';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openDatabase, seedDatabase, submissionHash} from '../src/server/db.js';
import type {Submission} from '../src/shared/contracts.js';
import {demoFixture} from '../src/seed/fixture.js';
import {mountReports} from '../src/server/reports.js';
import {createAiProvider, type AiProvider} from '../src/server/ai/index.js';
import type {DiscoveryReport} from '../src/shared/report-contracts.js';

async function harness(provider:AiProvider = createAiProvider({})) {
  const db = openDatabase(':memory:');
  const training = structuredClone(demoFixture.training);
  const basePerson = {...demoFixture.participants[0], name:'PRIVATE_NAME', employeeId:'PRIVATE_EMPLOYEE', scenario:'synthetic'};
  const answer = (text:string) => ({mode:'answered' as const, text, questionRevision:1});
  seedDatabase(db, {training,participants:[
    {...basePerson, submissions:[
      {version:1, answers:{work:answer('EARLIER_ONLY')}},
      {version:2, answers:{work:{...answer('  =SUM(1,2)'), selections:['검토','정리','검토']}, goal:answer('자료 자료 정리')}},
      {version:3, answers:{}}
    ], draft:{version:4,chatDraft:'SECRET_CHAT',answers:{goal:answer('DRAFT_ONLY')}}},
    {...basePerson, employeeId:'P2',submissions:[{version:1,answers:{goal:{...answer(''),mode:'unknown'}}}]},
    {...basePerson, employeeId:'P3',submissions:[],draft:{version:1,chatDraft:'SECRET_CHAT'}}
  ]}, Date.now());
  const app = express();
  mountReports(app, {db,training:()=>training,now:Date.now,aiProvider:provider,
    requireAdmin:(req,res,next)=>{if(req.get('x-test-admin')==='yes')next();else res.sendStatus(401);},
    assertTrainingAccess:(_res,id)=>{if(id!==training.id)throw Object.assign(new Error('forbidden'),{status:403});}
  });
  app.set('env','test');
  const server = app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const base = 'http://127.0.0.1:'+ (server.address() as AddressInfo).port +'/api/admin/trainings/';
  const request = (suffix='',method='GET',id=training.id,admin=true)=>fetch(base+id+'/report'+suffix,{method,headers:admin?{'x-test-admin':'yes'}:{}});
  return {db,training,request,close:()=>{server.closeAllConnections();server.close();db.close();}};
}

test('official versions, denominators, auditable tokens and privacy in both exports',async t=>{
  const h=await harness(); t.after(h.close);
  const response=await h.request(); assert.equal(response.status,200);
  const report:DiscoveryReport=await response.json();
  assert.deepEqual(report.counts,{registered:3,submitted:2,writing:1,notStarted:0});
  assert.equal(report.cards.length,2);
  assert.deepEqual(report.cards.map(c=>c.version).sort(),[1,2]);
  assert.equal(report.words.find(w=>w.token==='자료')?.count,2);
  assert.equal(report.states.find(s=>s.id==='readiness')?.notShown,1);
  assert.equal(report.states.find(s=>s.id==='goal')?.unknown,1);
  const json=JSON.stringify(report);assert.doesNotMatch(json,/PRIVATE_NAME|PRIVATE_EMPLOYEE|SECRET_CHAT|DRAFT_ONLY|EARLIER_ONLY/);
  const csv=await (await h.request('/export?format=csv')).text();
  assert.match(csv,/자료 자료 정리/);assert.match(csv,/"' {2}=SUM\(1,2\)"/);assert.doesNotMatch(csv,/EARLIER_ONLY|PRIVATE_NAME|PRIVATE_EMPLOYEE|SECRET_CHAT|DRAFT_ONLY/);
  const history=await (await h.request('/export?format=csv&scope=history')).text();
  assert.match(history,/EARLIER_ONLY/);assert.match(history,/기존 빈 제출/);
  const book=await readWorkbook(Buffer.from(await (await h.request('/export?format=xlsx')).arrayBuffer()));
  assert.deepEqual(book.map(s=>s.sheet),['제출 원자료','열 정의']);
  assert.match(JSON.stringify(book),/\[\\"검토\\"/);
  assert.equal((await h.request('/analyze','POST')).status,409);
  assert.equal(report.analysis.snapshot,null);
});

test('each route requires administrator role and matching training',async t=>{
  const h=await harness(); t.after(h.close);
  for(const [suffix,method] of [['','GET'],['/pdf','GET'],['/export?format=xlsx','GET'],['/analyze','POST']]){
    assert.equal((await h.request(suffix,method,h.training.id,false)).status,401);
    assert.equal((await h.request(suffix,method,'out-of-scope')).status,403);
  }
  assert.equal((await h.request('/pdf?snapshot=outdated')).status,409);
  assert.equal((await h.request('/export?format=csv&scope=bad')).status,400);
});

test('PDF reports a missing configured Chrome without exposing a path',async t=>{
  const h=await harness();t.after(h.close);
  const previous=process.env.DISCOVERY_CHROME_EXECUTABLE;
  process.env.DISCOVERY_CHROME_EXECUTABLE=join(tmpdir(),`discovery-missing-chrome-${randomUUID()}`);
  try {
    const result=await h.request('/pdf');
    assert.equal(result.status,503);
    const error=await result.json();
    assert.equal(error.code,'CHROME_NOT_AVAILABLE');
    assert.doesNotMatch(JSON.stringify(error),/discovery-missing-chrome/);
  } finally {
    if(previous===undefined) delete process.env.DISCOVERY_CHROME_EXECUTABLE;
    else process.env.DISCOVERY_CHROME_EXECUTABLE=previous;
  }
});

function resubmit(h:Awaited<ReturnType<typeof harness>>,version:number){
  const row=h.db.prepare('SELECT participant_id,payload FROM submissions WHERE version=2').get()!;
  const current:Submission=JSON.parse(String(row.payload));
  const next:Submission={...current,id:'synthetic-'+version,version,
    profile:{profileVersion:2,frequencyVersion:'weekly-days-v2',legacyFrequency:'4~11회',frequency:'3~4일',motivations:['이전 동기'],motivationText:'새 동기 원문'}};
  h.db.prepare('INSERT INTO submissions VALUES(?,?,?,?,?)').run(next.id,row.participant_id,version,submissionHash(next),JSON.stringify(next));
}

test('프로필 문항은 실제 문구·버전·원문을 기록하고 이전 빈도와 사용일수 분모를 나눈다',async t=>{
  const h=await harness();t.after(h.close);resubmit(h,4);
  const text=await (await h.request('/export?format=csv')).text();
  assert.match(text,/"frequency","지난 일주일간, 업무에서 AI를 사용한 날은 며칠인가요\?","2"/);
  assert.match(text,/"frequency","최근 4주 동안 AI를 얼마나 사용하셨나요\?","1"/);
  assert.match(text,/새 동기 원문/);
  const r:DiscoveryReport=await (await h.request()).json();
  const weekly=r.distributions.find(d=>d.title.includes('사용일수'))!;
  assert.deepEqual(weekly.value.counts,{'3~4일':1});
  assert.equal(weekly.value.denominator,1);
  assert.equal(r.distributions.find(d=>d.title.includes('기존 빈도'))?.value.counts['4~11회'],1);
});

test('분석 입력 고정, 중복 요청 차단, 변경·실패·늦은 결과 처리',async t=>{
  let calls=0;
  let markStarted!:()=>void;
  let pending=new Promise<void>(resolve=>{markStarted=resolve;});
  let resume!:()=>void;
  let failing=false;
  const provider:AiProvider={...createAiProvider({}),adapter:'openrouter',async generateReport(input){
    calls++;
    if(failing)throw new Error('synthetic failure');
    const thisCall=calls;
    if(thisCall===1||thisCall===3){
      const blocked=new Promise<void>(resolve=>{resume=resolve;});
      markStarted();await blocked;
    }
    const {text,...ref}=input.sources[0];
    return {quotes:[{...ref,quote:text}],unknowns:[],findings:[{interpretation:'합성 해석 '+thisCall,evidence:[ref]}]};
  }};
  const h=await harness(provider);t.after(h.close);
  const analyze=()=>h.request('/analyze','POST');
  const first=analyze();await pending;
  assert.equal((await analyze()).status,409);
  resubmit(h,4);resume();
  const result:DiscoveryReport=await (await first).json();
  assert.equal(result.analysis.snapshot?.output.findings[0].interpretation,'합성 해석 1');
  assert.equal(result.analysis.pending,1);assert.equal(result.analysis.changed,true);
  failing=true;
  assert.equal((await analyze()).status,502);
  const afterFailure:DiscoveryReport=await (await h.request()).json();
  assert.deepEqual(afterFailure.analysis.snapshot,result.analysis.snapshot);
  assert.equal(afterFailure.analysis.error,true);
  failing=false;pending=new Promise<void>(resolve=>{markStarted=resolve;});
  const delayed=analyze();await pending;
  h.db.prepare('UPDATE discovery_report_state SET lease_until=0 WHERE training_id=?').run(h.training.id);
  const newer:DiscoveryReport=await (await analyze()).json();
  assert.equal(newer.analysis.snapshot?.output.findings[0].interpretation,'합성 해석 4');
  assert.equal(newer.analysis.pending,0);
  resume();assert.equal((await delayed).status,409);
  assert.deepEqual((await (await h.request()).json()).analysis.snapshot,newer.analysis.snapshot);
  assert.equal((await analyze()).status,200);assert.equal(calls,4);
});

test('최대 길이 합성 제목·원문과 선택 항목도 A4 한 장으로 제한',async t=>{
  const h=await harness();t.after(h.close);
  h.training.title='가'.repeat(500);
  const row=h.db.prepare('SELECT participant_id,payload FROM submissions WHERE version=2').get()!;
  const next:Submission={...JSON.parse(String(row.payload)),id:'long-test-submission',version:4};
  next.answers.work={text:'긴'.repeat(20_000),mode:'answered',questionRevision:1,selections:Array.from({length:30},(_,i)=>'선택'.repeat(149)+String(i))};
  h.db.prepare('INSERT INTO submissions VALUES(?,?,?,?,?)').run(next.id,row.participant_id,next.version,submissionHash(next),JSON.stringify(next));
  const r=await h.request('/pdf');assert.equal(r.status,200);
  const bytes=Buffer.from(await r.arrayBuffer());
  assert.equal(bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length,1);
});

test('이전 의미의 응답은 원문을 보존하고 현재 의미 집계에서 분리한다',async t=>{
  const h=await harness();t.after(h.close);
  const work=h.training.questions.find(q=>q.id==='work')!;
  work.semanticRevision=2;work.revision=2;
  const r:DiscoveryReport=await (await h.request()).json();
  const state=r.states.find(s=>s.id==='work')!;
  assert.deepEqual([state.denominator,state.answered,state.previousMeaning,state.unanswered],[2,0,1,1]);
  assert.ok(r.distributions.some(d=>d.title.includes('이전 의미')&&d.value.counts['검토']===1));
  assert.equal(r.cards.find(c=>c.version===2)?.answers[0].text,'  =SUM(1,2)');
});
