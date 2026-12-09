import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.js';
import type { Answer, DemoFixture, Qid } from '../src/shared/contracts.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase, seedDatabase } from '../src/server/db.js';
import { b2bAutomationFixture } from '../src/seed/b2b-automation-demo.js';

const ids: Qid[] = ['work','flow','friction','goal','readiness'];
const fixture: DemoFixture = {
  training:{id:'demo',title:'가상 교육',company:'가상 회사',summary:'테스트',category:'AI',objectives:'업무 개선',currentState:'시작',audience:'참가자',scope:'실습',fixedConditions:'',adjustableConditions:'',environment:'PC',assumptions:'',curriculum:[],sources:[],deadline:'2026-12-06T11:00:00.000Z',closed:false,published:true,questionVersion:1,questions:ids.map(id=>({id,title:id,hint:'설명',revision:1,semanticRevision:1})),draftQuestions:[],fixture:true},
  participants:[{employeeId:'FAKE-1',name:'가상 하나',company:'가상 회사',team:'운영',position:'담당',roleContext:'기획',frequency:'weekly',motivations:['efficiency'],fixture:true,scenario:'미응답'},{employeeId:'FAKE-2',name:'가상 둘',company:'가상 회사',team:'기획',position:'담당',roleContext:'기획',frequency:'',motivations:[],fixture:true,scenario:'미응답'}]
};

async function setup(t: {after:(fn:()=>Promise<void>)=>void},sample:DemoFixture=fixture) {
  let now = Date.parse('2026-12-06T10:00:00Z');
  const instance=createApp({developmentAccess:true,dbPath:':memory:',fixture:sample,now:()=>now});
  const server=instance.app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const address=server.address(); assert(address && typeof address!=='string');
  const base=`http://127.0.0.1:${address.port}`;
  t.after(async()=>{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));instance.close();});
  async function request(path:string,method='GET',body?:unknown,cookie='') {
    const result=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(cookie?{cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:result.status,body:await result.json(),cookie:result.headers.get('set-cookie')?.split(';')[0]??'',headers:result.headers};
  }
  const demo=await request('/api/demo'); assert.equal(demo.status,200);
  const auth=await request('/api/auth/participant','POST',{code:demo.body.participants[0].code});
  const admin=await request('/api/auth/admin','POST',{code:demo.body.adminCode});
  return {request,cookie:auth.cookie,admin:admin.cookie,demo:demo.body,auth,setNow:(value:number)=>{now=value;}};
}
function answers(text='업무 사례'):Record<Qid,Answer> { return Object.fromEntries(ids.map(id=>[id,{text,mode:'answered',questionRevision:1}])) as Record<Qid,Answer>; }

test('default entry rejects exposed codes, scopes every admin route, isolates IDs, rotates credentials and preserves records',async t=>{
  const file=join(mkdtempSync(join(tmpdir(),'discovery-security-')),'test.sqlite');
  const original=openDatabase(file);seedDatabase(original,fixture,Date.parse('2026-12-06T10:00:00Z'));
  const legacy=original.prepare("SELECT code FROM demo_codes WHERE role='participant' LIMIT 1").get()!.code;
  const legacyAdmin=original.prepare("SELECT code FROM demo_codes WHERE role='admin' LIMIT 1").get()!.code;
  const originalPeople=original.prepare('SELECT payload FROM participants ORDER BY id').all();original.close();
  const a=randomUUID(),b=randomUUID();
  const instance=createApp({dbPath:file,fixture,includeB2BDemo:true,now:()=>Date.parse('2026-12-06T10:00:00Z'),admins:[{id:'a',code:a,trainingIds:['demo']},{id:'b',code:b,trainingIds:[b2bAutomationFixture.training.id]}]});
  const server=instance.app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
  const address=server.address();assert(address&&typeof address!=='string');const port=address.port;
  t.after(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));instance.close();});
  async function req(path:string,method='GET',body?:unknown,cookie='') {const r=await fetch(`http://127.0.0.1:${port}${path}`,{method,headers:{'content-type':'application/json',cookie},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]??''};}
  for(const path of ['/api/demo','/api/demo/trainings'])assert.equal((await req(path)).status,404);
  assert.equal((await req('/api/auth/participant','POST',{code:legacy})).status,401);
  assert.equal((await req('/api/auth/admin','POST',{code:legacyAdmin})).status,401);
  assert.equal((await req('/api/admin/trainings')).status,401);
  const admin=(await req('/api/auth/admin','POST',{code:a})).cookie;
  const other=(await req('/api/auth/admin','POST',{code:b})).cookie;
  assert.deepEqual((await req('/api/admin/trainings','GET',undefined,admin)).body.map((x:{id:string})=>x.id),['demo']);
  for(const [method,path,body] of [['GET','',undefined],['PATCH','',{title:'tampered'}],['PUT','/questions',{questions:fixture.training.questions}],['POST','/publish',{changes:{}}],['POST','/participants',{}],['GET','/participants/demo-p1/submissions',undefined],['POST','/participants/demo-p1/code',{}],['GET','/education-plan',undefined]] as const) assert.equal((await req('/api/admin/trainings/demo'+path,method,body,other)).status,403,method+path);
  const identity={name:fixture.participants[0].name,phoneLast4:'0042'};
  assert.equal((await req('/api/admin/trainings/demo/participants/demo-p1/code','POST',{},admin)).status,422);
  const first=await req('/api/admin/trainings/demo/participants/demo-p1/code','POST',{phoneLast4:identity.phoneLast4},admin);assert.equal(first.status,200);
  assert.match(first.body.code,/^\d{6}$/);
  const rejected=await req('/api/auth/participant','POST',{code:first.body.code});
  assert.equal(rejected.status,401);assert.equal(rejected.cookie,'');
  for(const wrong of [{company:'다른 회사'},{name:'다른 이름'},{phoneLast4:'9999'},{phoneLast4:'01012340042'},{code:123456}]) {
    const denied=await req('/api/auth/participant','POST',{...identity,code:first.body.code,...wrong});
    assert.equal(denied.status,401);assert.deepEqual(denied.body,rejected.body);
  }
  const login=await req('/api/auth/participant','POST',{...identity,code:first.body.code});assert.equal(login.status,200);
  const state=(await req('/api/participant/state','GET',undefined,login.cookie)).body;assert.equal(state.participant.trainingId,'demo');
  for(const suffix of ['?participantId=demo-p2','?trainingId=other','?employeeId=FAKE-2'])assert.equal((await req('/api/participant/state'+suffix,'GET',undefined,login.cookie)).status,403);
  assert.equal((await req('/api/admin/trainings/demo/participants/demo-p2/submissions','GET',undefined,login.cookie)).status,403);
  assert.equal((await req('/api/participant/submissions/demo-p2','GET',undefined,login.cookie)).status,404);
  assert.equal((await req('/api/participant/submit','POST',{expectedVersion:0,idempotencyKey:'empty-final'},login.cookie)).status,422);
  for(const [index,answer] of [{text:'',mode:'skipped'},{text:' ',mode:'answered'},{text:'',mode:'unanswered'}].entries()){
    assert.equal((await req('/api/participant/draft','PUT',{expectedVersion:index,answers:{goal:{...answer,questionRevision:1}},step:'review',chatDraft:''},login.cookie)).status,200);
    assert.equal((await req('/api/participant/submit','POST',{expectedVersion:index+1,idempotencyKey:`empty-final-${index}`},login.cookie)).status,422);
  }
  await req('/api/participant/draft','PUT',{expectedVersion:3,answers:{goal:{text:'',mode:'unknown',questionRevision:1}},step:'review',chatDraft:''},login.cookie);
  const deferred=await req('/api/participant/submit','POST',{expectedVersion:4,idempotencyKey:'explicit-deferred'},login.cookie);assert.equal(deferred.status,200);
  await req('/api/participant/draft','PUT',{expectedVersion:4,answers:{work:{text:'일',mode:'answered',questionRevision:1}},step:'flow',chatDraft:'공식 집계 제외'},login.cookie);
  assert.equal((await req('/api/participant/submit','POST',{expectedVersion:5,idempotencyKey:'one-char-enough'},login.cookie)).status,200);
  const history=(await req('/api/admin/trainings/demo/participants/demo-p1/submissions','GET',undefined,admin)).body;
  assert.deepEqual(history.submissions[0],deferred.body);assert.equal(history.submissions.length,2);assert.equal(JSON.stringify(history).includes('공식 집계 제외'),false);
  const rotated=await req('/api/admin/trainings/demo/participants/demo-p1/code','POST',{},admin);
  assert.equal((await req('/api/participant/state','GET',undefined,login.cookie)).status,401);
  assert.equal((await req('/api/auth/participant','POST',{...identity,code:first.body.code})).status,401);
  assert.equal((await req('/api/auth/participant','POST',{...identity,code:rotated.body.code})).status,200);
  const newTraining=await req('/api/admin/trainings','POST',{title:'새 교육',company:'가상회사'},admin);
  assert.equal((await req(`/api/admin/trainings/${newTraining.body.id}`,'GET',undefined,admin)).status,200);
  assert.equal((await req(`/api/admin/trainings/${newTraining.body.id}`,'GET',undefined,other)).status,403);
  const check=openDatabase(file);assert.deepEqual(check.prepare("SELECT payload FROM participants WHERE training_id='demo' ORDER BY id").all(),originalPeople);assert.equal(check.prepare("SELECT code FROM demo_codes WHERE role='admin' LIMIT 1").get()!.code,legacyAdmin);check.close();
});

test('session authorization, strict cookies and identifier tampering',async t=>{
  const s=await setup(t);
  assert.match(s.auth.headers.get('set-cookie')??'',/HttpOnly/); assert.match(s.auth.headers.get('set-cookie')??'',/SameSite=Strict/);
  assert.equal((await s.request('/api/participant/state')).status,401);
  assert.equal((await s.request('/api/admin/trainings','GET',undefined,s.cookie)).status,403);
  assert.equal((await s.request('/api/participant/state','GET',undefined,s.admin)).status,403);
  assert.equal((await s.request('/api/auth/admin','POST',{code:s.demo.participants[0].code})).status,401);
  assert.equal((await s.request('/api/participant/draft','PUT',{expectedVersion:0,answers:answers(),step:'work',chatDraft:'',participantId:s.demo.participants[1].id},s.cookie)).status,403);
  assert.equal((await s.request('/api/participant/state?trainingId=other','GET',undefined,s.cookie)).status,403);
  assert.equal((await s.request(`/api/participant/state?participantId=${s.demo.participants[1].id}`,'GET',undefined,s.cookie)).status,403);
  assert.equal((await s.request('/api/participant/draft','PUT',{expectedVersion:0,answers:answers(),step:'work',chatDraft:'',trainingId:'other'},s.cookie)).status,403);
  const state=await s.request('/api/participant/state','GET',undefined,s.cookie);
  assert.equal(state.body.participant.id,s.demo.participants[0].id);
  await s.request('/api/auth/logout','POST',{},s.cookie);
  assert.equal((await s.request('/api/participant/state','GET',undefined,s.cookie)).status,401);
});

test('optimistic save, immutable submission, content dedupe and deadline replay',async t=>{
  const s=await setup(t);
  const saved=await s.request('/api/participant/draft','PUT',{expectedVersion:0,answers:answers(),step:'review',chatDraft:'초안'},s.cookie);
  assert.equal(saved.status,200); assert.equal(saved.body.version,1);
  assert.equal((await s.request('/api/participant/draft','PUT',{expectedVersion:0,answers:answers('경합'),step:'work',chatDraft:''},s.cookie)).status,409);
  const first=await s.request('/api/participant/submit','POST',{expectedVersion:1,idempotencyKey:'submit-key-00001'},s.cookie);
  assert.equal(first.status,200); assert.equal(first.body.version,1);
  const duplicate=await s.request('/api/participant/submit','POST',{expectedVersion:1,idempotencyKey:'submit-key-00002'},s.cookie);
  assert.equal(duplicate.body.id,first.body.id);
  await s.request('/api/participant/draft','PUT',{expectedVersion:1,answers:answers('변경 사례'),step:'review',chatDraft:''},s.cookie);
  const second=await s.request('/api/participant/submit','POST',{expectedVersion:2,idempotencyKey:'submit-key-00003'},s.cookie);
  assert.equal(second.body.version,2);
  s.setNow(Date.parse('2026-12-06T12:00:00Z'));
  assert.equal((await s.request('/api/participant/draft','PUT',{expectedVersion:2,answers:answers(),step:'work',chatDraft:''},s.cookie)).status,423);
  const replay=await s.request('/api/participant/submit','POST',{expectedVersion:1,idempotencyKey:'submit-key-00001'},s.cookie);
  assert.equal(replay.body.id,first.body.id);
  assert.equal((await s.request('/api/participant/submit','POST',{expectedVersion:2,idempotencyKey:'submit-key-00004'},s.cookie)).status,423);
  const state=await s.request('/api/participant/state','GET',undefined,s.cookie);
  assert.equal(state.body.submissions.length,2); assert.equal(state.body.submissions[0].answers.work.text,'업무 사례');
});

test('chat snapshot isolation, metadata only events, admin excludes draft and chat',async t=>{
  const s=await setup(t);
  await s.request('/api/participant/draft','PUT',{expectedVersion:0,answers:{work:answers().work},step:'work',chatDraft:'개인 비밀 초안'},s.cookie);
  const chat={requestId:'chat-request-0001',questionId:'work',questionRevision:1,answerSnapshot:'업무 사례',draftVersion:1,text:'어떻게 작성할까요?'};
  const response=await s.request('/api/participant/chat','POST',chat,s.cookie);
  assert.equal(response.status,200); assert.equal(response.body.adapter,'mock');
  assert.equal((await s.request('/api/participant/chat','POST',{...chat,requestId:'chat-request-0002',answerSnapshot:'변조'},s.cookie)).status,409);
  assert.equal((await s.request('/api/participant/events','POST',{type:'navigate',questionId:'work',text:'입력 원문'},s.cookie)).status,400);
  assert.equal((await s.request('/api/participant/events','POST',{type:'pause',questionId:'work'},s.cookie)).status,200);
  const state=await s.request('/api/participant/state','GET',undefined,s.cookie);
  assert.equal(state.body.draft.answers.work.text,'업무 사례'); assert.equal(state.body.messages.length,1);
  const detail=await s.request('/api/admin/trainings/demo','GET',undefined,s.admin);
  assert.equal(JSON.stringify(detail.body).includes('개인 비밀 초안'),false); assert.equal(JSON.stringify(detail.body).includes('어떻게 작성할까요?'),false);
  const history=await s.request(`/api/admin/trainings/demo/participants/${s.demo.participants[0].id}/submissions`,'GET',undefined,s.admin);
  assert.deepEqual(Object.keys(history.body).sort(),['participant','submissions']);
});

test('published semantic changes preserve snapshots without blocking submission; explicit confirmation clears pending',async t=>{
  const s=await setup(t);
  await s.request('/api/participant/draft','PUT',{expectedVersion:0,answers:answers(),step:'review',chatDraft:''},s.cookie);
  await s.request('/api/participant/submit','POST',{expectedVersion:1,idempotencyKey:'revision-submit-01'},s.cookie);
  const questions=fixture.training.questions.map(q=>({...q,title:q.id==='work'?'새 업무 질문':q.title}));
  assert.equal((await s.request('/api/admin/trainings/demo/questions','PUT',{questions},s.admin)).status,200);
  assert.equal((await s.request('/api/participant/state','GET',undefined,s.cookie)).body.training.questions[0].title,'work');
  assert.equal((await s.request('/api/admin/trainings/demo/publish','POST',{changes:{work:{semantic:true,reason:'업무 범위 변경'}}},s.admin)).status,200);
  let state=(await s.request('/api/participant/state','GET',undefined,s.cookie)).body;
  assert.deepEqual(state.pendingChanges,['work']); assert.equal(state.submissions[0].questions[0].title,'work');
  assert.equal((await s.request('/api/participant/submit','POST',{expectedVersion:state.draft.version,idempotencyKey:'revision-submit-02'},s.cookie)).status,200);
  const confirmed=answers(); confirmed.work.confirmedRevision=2;
  const saved=await s.request('/api/participant/draft','PUT',{expectedVersion:state.draft.version,answers:confirmed,step:'review',chatDraft:''},s.cookie);
  assert.equal((await s.request('/api/participant/submit','POST',{expectedVersion:saved.body.version,idempotencyKey:'revision-submit-03'},s.cookie)).status,200);
  state=(await s.request('/api/participant/state','GET',undefined,s.cookie)).body;
  assert.deepEqual(state.pendingChanges,[]);
  const detail=(await s.request('/api/admin/trainings/demo','GET',undefined,s.admin)).body;
  assert.equal(detail.stats.registered,2); assert.equal(detail.stats.submitted,1); assert.equal(detail.stats.notSubmitted,1);
  assert.equal(detail.stats.frequency.denominator,1); assert.equal(detail.stats.frequency.missing,0);
  assert.equal(detail.stats.readiness.denominator,1); assert.equal(detail.stats.readiness.missing,0);
});

test('seeded content is idempotent and empty optional answers can be submitted',async t=>{
  const sample=structuredClone(fixture);
  sample.participants[0].submissions=[{version:1,answers:answers('기존 제출')}];
  const s=await setup(t,sample);
  const state=(await s.request('/api/participant/state','GET',undefined,s.cookie)).body;
  const same=await s.request('/api/participant/submit','POST',{expectedVersion:state.draft.version,idempotencyKey:'seed-submit-0001'},s.cookie);
  assert.equal(same.body.version,1,'동일한 seed 제출 내용은 새 버전을 만들지 않는다');
  const saved=await s.request('/api/participant/draft','PUT',{expectedVersion:state.draft.version,answers:{work:answers().work,goal:{text:'',mode:'unknown',questionRevision:1}},step:'review',chatDraft:''},s.cookie);
  assert.equal(saved.status,200);
  assert.equal((await s.request('/api/participant/submit','POST',{expectedVersion:saved.body.version,idempotencyKey:'partial-submit-01'},s.cookie)).status,200);
});

test('semantic publish preserves unsubmitted raw answers across edits; typo does not request confirmation',async t=>{
  const s=await setup(t);
  const original={work:answers('미제출 원문').work};
  await s.request('/api/participant/draft','PUT',{expectedVersion:0,answers:original,step:'work',chatDraft:''},s.cookie);
  let edited=fixture.training.questions.map(q=>({...q,title:q.id==='work'?'새 업무 질문':q.title}));
  await s.request('/api/admin/trainings/demo/questions','PUT',{questions:edited},s.admin);
  await s.request('/api/admin/trainings/demo/publish','POST',{changes:{work:{semantic:true,reason:'업무 범위 변경'}}},s.admin);
  let state=(await s.request('/api/participant/state','GET',undefined,s.cookie)).body;
  assert.equal(state.draft.previousAnswers.work[0].answer.text,'미제출 원문');
  assert.equal(state.draft.previousAnswers.work[0].questionTitle,'work');
  const save=await s.request('/api/participant/draft','PUT',{expectedVersion:state.draft.version,answers:{work:{text:'새 질문에 새 답',mode:'answered',questionRevision:2}},step:'work',chatDraft:''},s.cookie);
  assert.equal(save.body.previousAnswers.work[0].answer.text,'미제출 원문');
  edited=state.training.questions.map((q: {id:Qid;title:string})=>({...q,title:q.id==='work'?'새 업무 질문.':q.title}));
  await s.request('/api/admin/trainings/demo/questions','PUT',{questions:edited},s.admin);
  await s.request('/api/admin/trainings/demo/publish','POST',{changes:{work:{semantic:false,reason:'마침표 교정'}}},s.admin);
  state=(await s.request('/api/participant/state','GET',undefined,s.cookie)).body;
  assert.deepEqual(state.pendingChanges,[]); assert.equal(state.training.questions[0].revision,3); assert.equal(state.training.questions[0].semanticRevision,2);
});

test('readiness distinguishes explicit states, conditional non-exposure and semantic cohorts',async t=>{
  const sample=structuredClone(fixture);
  sample.participants=Array.from({length:6},(_,index)=>({...sample.participants[0],employeeId:`S-${index}`,scenario:'통계 테스트'}));
  const base=answers('원문으로 준비수준을 추정하면 안 됨');
  sample.participants[0].submissions=[{version:1,answers:{goal:{text:'',mode:'unknown',questionRevision:1}}}];
  sample.participants[1].submissions=[{version:1,answers:{...base,readiness:{text:'',mode:'unknown',questionRevision:1}}}];
  sample.participants[2].submissions=[{version:1,answers:{...base,readiness:{text:'',mode:'skipped',questionRevision:1}}}];
  sample.participants[3].submissions=[{version:1,answers:base}];
  sample.participants[4].submissions=[{version:1,answers:{goal:base.goal}}];
  const s=await setup(t,sample);
  let stats=(await s.request('/api/admin/trainings/demo','GET',undefined,s.admin)).body.stats;
  assert.equal(stats.frequency.denominator,5); assert.equal(stats.readiness.denominator,4); assert.equal(stats.readiness.missing,1);
  assert.deepEqual(stats.readiness.counts,{'모름·미정':1,'건너뜀':1,'직접 답변 있음':1});
  assert.match(stats.readiness.note,/미노출 1명/);
  const edited=sample.training.questions.map(q=>({...q,title:q.id==='readiness'?'새 준비 질문':q.title}));
  await s.request('/api/admin/trainings/demo/questions','PUT',{questions:edited},s.admin);
  await s.request('/api/admin/trainings/demo/publish','POST',{changes:{readiness:{semantic:true,reason:'준비 기준 변경'}}},s.admin);
  stats=(await s.request('/api/admin/trainings/demo','GET',undefined,s.admin)).body.stats;
  assert.equal(stats.readiness.counts['직접 답변 있음'],undefined); assert.equal(stats.readiness.counts['이전 의미 확인 필요'],3);
});

test('admin creates isolated training and participant, publishes draft and rejects duplicate employee',async t=>{
  const s=await setup(t);
  const made=await s.request('/api/admin/trainings','POST',{title:'추가 가상 교육',company:'등록 전 회사'},s.admin);
  assert.equal(made.status,201);assert.equal(made.body.published,false);
  const path='/api/admin/trainings/'+made.body.id;
  assert.equal((await s.request(path,'PATCH',{company:'가상 회사'},s.admin)).status,200);
  const enrolled=await s.request(`/api/admin/trainings/${made.body.id}/participants`,'POST',{employeeId:'NEW-1',phoneLast4:'0123',name:'가상 셋',team:'팀',position:'담당'},s.admin);
  assert.equal(enrolled.status,201);
  const blocked=await s.request(path,'PATCH',{company:'다른 회사',title:'거절될 제목'},s.admin);
  assert.equal(blocked.status,409);assert.equal(blocked.body.code,'TRAINING_COMPANY_LOCKED');
  const unchanged=(await s.request(path,'GET',undefined,s.admin)).body;
  assert.equal(unchanged.training.title,made.body.title);assert.equal(unchanged.training.company,'가상 회사');
  assert.equal(unchanged.roster[0].company,'가상 회사');
  assert.equal((await s.request(path,'PATCH',{company:'가상 회사',summary:'교육 안내'},s.admin)).status,200);
  const duplicate=await s.request(`/api/admin/trainings/${made.body.id}/participants`,'POST',{employeeId:'NEW-1',phoneLast4:'0123',name:'가상 셋',team:'팀',position:'담당'},s.admin);
  assert.equal(duplicate.status,409);
  const login=await s.request('/api/auth/participant','POST',{code:enrolled.body.code,name:'가상 셋',phoneLast4:'0123'});
  assert.equal((await s.request('/api/participant/state','GET',undefined,login.cookie)).body.readOnly,true);
  assert.equal((await s.request(`/api/admin/trainings/${made.body.id}/publish`,'POST',{changes:{}},s.admin)).status,200);
  assert.equal((await s.request('/api/participant/state','GET',undefined,login.cookie)).body.readOnly,false);
  assert.equal((await s.request(`/api/admin/trainings/demo/participants/${enrolled.body.participant.id}/submissions`,'GET',undefined,s.admin)).status,404);
  assert.equal((await s.request('/api/admin/trainings/demo','PATCH',{id:'tampered'},s.admin)).status,400);
});

test('admin roster compares work selections and profile by content across question versions',async t=>{
  const s=await setup(t);
  const save=async(version:number,selections:string[],motivations:string[])=>{
    const values=answers();
    values.work.selections=selections;
    const saved=await s.request('/api/participant/draft','PUT',{expectedVersion:version,answers:values,
      profile:{frequency:'weekly',motivations},step:'review',chatDraft:''},s.cookie);
    assert.equal(saved.status,200);
  };
  const rosterStatus=async()=>{const row=(await s.request('/api/admin/trainings/demo','GET',undefined,s.admin)).body.roster[0];assert.equal(row.status,'제출완료');return row.hasUnsubmittedChanges;};
  await save(0,['접수','검토'],['시간','품질']);
  const submitted=await s.request('/api/participant/submit','POST',{expectedVersion:1,idempotencyKey:'roster-order-test'},s.cookie);
  assert.equal(submitted.status,200);
  const questions=fixture.training.questions.map(q=>q.id==='flow'?{...q,title:'업무 흐름 확인'}:q);
  assert.equal((await s.request('/api/admin/trainings/demo/questions','PUT',{questions},s.admin)).status,200);
  assert.equal((await s.request('/api/admin/trainings/demo/publish','POST',{changes:{flow:{semantic:false,reason:'표현 정리'}}},s.admin)).status,200);
  await save(1,['검토','접수'],['품질','시간']);
  assert.equal(await rosterStatus(),false);
  await save(2,['검토'],['품질','시간']);
  assert.equal(await rosterStatus(),true);
  await save(3,['접수','검토'],['품질']);
  assert.equal(await rosterStatus(),true);
  const state=(await s.request('/api/participant/state','GET',undefined,s.cookie)).body;
  assert.deepEqual(state.submissions,[submitted.body]);
});
