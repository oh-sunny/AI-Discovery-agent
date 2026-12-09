import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import crypto, { randomUUID } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import writeWorkbook, { type SheetData } from 'write-excel-file/node';
import { readSheet } from 'read-excel-file/node';
import { createApp } from '../src/server/app.js';
import { inspectArchive } from '../src/server/imports.js';
import { openDatabase } from '../src/server/db.js';
import { demoFixture } from '../src/seed/fixture.js';
import type { ImportRowError } from '../src/shared/contracts.js';

const mime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const education='/api/admin/import/trainings';
const trainHeaders=['title','company','schedule','summary'];
const peopleHeaders=['trainingId','company','employeeId','name','phoneLast4','team','position'];
const training=demoFixture.training;
const rosterBase=(id:string)=>'/api/admin/trainings/'+id+'/import/participants';
const book=(data:SheetData)=>writeWorkbook(data).toBuffer();
const person=(employeeId:string,tail='0042')=>[training.id,training.company,employeeId,'예시 '+employeeId,tail,'운영','담당'];

async function setup(t:TestContext,disk=false){
  const dbPath=disk?join(mkdtempSync(join(tmpdir(),'discovery-xlsx-')),'test.sqlite'):':memory:';
  let clock=Date.parse('2026-12-06T00:00:00Z');
  const admins=['a','b'].map(id=>({id,code:randomUUID(),trainingIds:[training.id]}));
  const instance=createApp({dbPath,now:()=>clock,admins});
  const server=instance.app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const address=server.address();assert(address && typeof address!=='string');
  t.after(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));instance.close();});
  const url='http://127.0.0.1:'+address.port;
  async function call(path:string,method='GET',body?:unknown,cookie=''){
    const response=await fetch(url+path,{method,headers:{cookie,'content-type':Buffer.isBuffer(body)?mime:'application/json'},
      body:Buffer.isBuffer(body)?new Uint8Array(body):body===undefined?undefined:JSON.stringify(body)});
    const data=response.headers.get('content-type')?.startsWith(mime)?Buffer.from(await response.arrayBuffer()):await response.json();
    return {status:response.status,data,cookie:response.headers.get('set-cookie')?.split(';')[0]??''};
  }
  const [a,b]=await Promise.all(admins.map(async admin=>(await call('/api/auth/admin','POST',{code:admin.code})).cookie));
  const preview=async(base:string,data:SheetData)=>(await call(base+'/preview','POST',await book(data),a)).data;
  const commit=(base:string,token:string,cookie=a)=>call(base+'/commit','POST',{token},cookie);
  return {call,a,b,preview,commit,dbPath,advance:()=>{clock+=600_001;}};
}

test('real XLSX training templates, required headers, duplicate groups, token scope, expiry and atomic replay',async t=>{
  const s=await setup(t);
  const received=await s.call(education+'/template','GET',undefined,s.a);
  assert.equal(received.status,200);
  assert.deepEqual((await readSheet(received.data,'등록'))[0],trainHeaders);
  assert.match(JSON.stringify(await readSheet(received.data,'작성 안내')),/schedule/);
  // Use the genuine template with a reduced budget to exercise expansion limits without a large archive.
  await assert.rejects(inspectArchive(received.data,received.data.length+1),/압축/);
  const empty=await s.call(education+'/preview','POST',received.data,s.a);
  assert.equal(empty.data.token,null);assert.equal(empty.data.totalRows,0);
  const mixed=await s.preview(education,[trainHeaders,['교육 A','테스트','토요일',''],['교육 B','','','']]);
  assert.equal(mixed.validRows,1);assert.equal(mixed.token,null);assert.deepEqual(mixed.errors.map((e:ImportRowError)=>[e.row,e.field]),[[3,'company']]);
  for(const headers of [trainHeaders.slice(0,3),[...trainHeaders,'phone'],['title','company','schedule','schedule']]){
    const p=await s.preview(education,[headers,['교육 A','테스트','토요일','']]);assert.equal(p.token,null);assert(p.errors.some((e:ImportRowError)=>e.row===1));
  }
  const dup=await s.preview(education,[trainHeaders,['교육 A','테스트','월요일'],['교육 A','테스트','월요일']]);
  assert.equal(dup.validRows,0);assert.deepEqual(dup.errors.map((e:ImportRowError)=>e.row),[2,3]);
  const data=[['summary','schedule','title','company'],['요약','12월 10일 오전','교육 A','합성 회사'],['','','교육 B','합성 회사']];
  const expires=await s.preview(education,data);s.advance();assert.equal((await s.commit(education,expires.token)).status,409);
  const first=await s.preview(education,data),race=await s.preview(education,data);
  assert.equal(first.errors.length,0);assert.equal(first.validRows,2);
  assert.equal((await s.commit(education,first.token,s.b)).status,409);
  assert.equal((await s.commit(rosterBase(training.id),first.token)).status,409);
  const done=await s.commit(education,first.token);assert.equal(done.status,201);assert.equal(done.data.created,2);
  for(const token of [first.token,race.token])assert.equal((await s.commit(education,token)).status,409);
  assert.equal((await s.preview(education,data)).token,null);
  const educationA=(await s.call('/api/admin/trainings/'+done.data.trainings[0].id,'GET',undefined,s.a)).data.training;
  assert.equal(educationA.schedule,'12월 10일 오전');assert.equal(educationA.published,false);
  const educationB=(await s.call('/api/admin/trainings/'+done.data.trainings[1].id,'GET',undefined,s.a)).data.training;
  assert.equal(educationB.schedule,'');
  assert.equal((await s.call('/api/admin/trainings/'+educationA.id,'GET',undefined,s.b)).status,403);
});

test('participant XLSX rejects mixed rows, misplaced enrollment, duplicates, formulas, broken files and full phone input',async t=>{
  const s=await setup(t);
  const base=rosterBase(training.id);
  const received=await s.call(base+'/template','GET',undefined,s.a);assert.equal(received.status,200);
  assert.deepEqual((await readSheet(received.data,1))[0],peopleHeaders);
  const guide=JSON.stringify(await readSheet(received.data,2));assert(guide.includes(training.id));assert(guide.includes('0042'));
  const wrong=person('BAD');wrong[0]='different';wrong[1]='다른 회사';wrong[4]='01012345678';wrong[5]='';wrong[6]='';
  const preview=await s.preview(base,[peopleHeaders,person('OK'),wrong]);
  assert.equal(preview.totalRows,2);assert.equal(preview.validRows,1);assert.equal(preview.token,null);
  assert.deepEqual(preview.errors.map((e:ImportRowError)=>e.field).sort(),['company','phoneLast4','position','team','trainingId']);
  assert(!JSON.stringify(preview).includes(wrong[4]));
  const tooMany=await s.preview(base,[peopleHeaders,...Array.from({length:501},(_,i)=>person('QA-'+i))]);assert.equal(tooMany.token,null);assert.match(tooMany.errors[0].message,/500행/);
  const dupe=await s.preview(base,[peopleHeaders,person('OK'),person('OK')]);assert.equal(dupe.validRows,0);
  const formula=await s.preview(base,[peopleHeaders,[...person('FORM').slice(0,4),{type:'Formula',value:'1+1'},'운영','사원']]);
  assert.equal(formula.token,null);assert.equal(formula.errors[0].row,2);assert.match(formula.errors[0].message,/수식/);
  const corrupt=await s.call(base+'/preview','POST',Buffer.from('not a workbook'),s.a);
  assert.equal(corrupt.data.token,null);
  assert.equal((await s.call(base+'/preview','POST',Buffer.alloc(2*1024*1024+1),s.a)).status,413);
  const emptyTraining=(await s.call('/api/admin/trainings','POST',{title:'미배정 교육',company:training.company},s.a)).data;
  const emptyBase=rosterBase(emptyTraining.id);
  const stale=await s.preview(emptyBase,[peopleHeaders,[emptyTraining.id,...person('OK').slice(1)]]);
  assert.equal((await s.call('/api/admin/trainings/'+emptyTraining.id,'PATCH',{company:'변경된 회사'},s.a)).status,200);
  assert.equal((await s.commit(emptyBase,stale.token)).status,409);
  const roster=(await s.call('/api/admin/trainings/'+training.id,'GET',undefined,s.a)).data.roster;
  assert.equal(roster.length,demoFixture.participants.length);assert(roster.every((p:{identityReady:boolean})=>p.identityReady===false));
});

test('row insertion fault rolls back identities and codes; retry, leading zero codes, collision retry and identity checks',async t=>{
  const s=await setup(t,true);
  const db=openDatabase(s.dbPath);t.after(()=>db.close());
  const base=rosterBase(training.id);
  const dataset=[peopleHeaders,person('QA-1'),person('QA-2')];
  const preview=await s.preview(base,dataset);
  const other=await s.call('/api/admin/trainings','POST',{company:training.company,title:'추가 교육'},s.a);
  assert.equal((await s.commit(rosterBase(other.data.id),preview.token)).status,409);
  db.exec("CREATE TRIGGER qa_fail BEFORE INSERT ON participants WHEN NEW.employee_id='QA-2' BEGIN SELECT RAISE(ABORT,'synthetic rollback'); END");
  assert.equal((await s.commit(base,preview.token)).status,500);
  assert.equal(db.prepare("SELECT count(*) AS n FROM participants WHERE employee_id LIKE 'QA-%'").get()!.n,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM participant_identity').get()!.n,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM secure_access_codes').get()!.n,0);
  db.exec('DROP TRIGGER qa_fail');
  const numbers=[1,1,2];
  const draw=t.mock.method(crypto,'randomInt',()=>numbers.shift()!);
  syncBuiltinESMExports();
  let confirmed;
  try{confirmed=await s.commit(base,preview.token);}finally{draw.mock.restore();syncBuiltinESMExports();}
  assert.equal(confirmed.status,201);
  assert.deepEqual(confirmed.data.participants.map((p:{code:string})=>p.code),['000001','000002']);
  assert.equal((await s.commit(base,preview.token)).status,409);
  assert.equal((await s.preview(base,dataset)).token,null);
  for(const table of ['participant_identity','secure_access_codes']){
    const stored=db.prepare('SELECT * FROM '+table).all();
    assert.equal(stored.length,2);
    assert(stored.every(row=>[row.phone_digest??row.code_hash].every(hash=>typeof hash==='string' && /^[a-f0-9]{64}$/.test(hash))));
  }
  const person1=confirmed.data.participants[0];
  const login=(input:unknown)=>s.call('/api/auth/participant','POST',input);
  const identity={code:person1.code,name:person1.name,phoneLast4:'0042'};
  assert.equal((await login({code:person1.code})).status,401);
  assert.equal((await login({...identity,code:'000002'})).status,401);
  const accepted=await login(identity);assert.equal(accepted.status,200);
  const state=await s.call('/api/participant/state','GET',undefined,accepted.cookie);
  assert.equal(state.data.participant.id,person1.id);assert(!JSON.stringify(state.data).includes('phoneLast4'));
  const detail=(await s.call('/api/admin/trainings/'+training.id,'GET',undefined,s.a)).data;
  assert.equal(detail.roster.find((row:{id:string})=>row.id===person1.id).identityReady,true);
  assert(!JSON.stringify(detail.roster).includes('phoneLast4'));
  const selections=['접수','정산','접수'];
  await s.call('/api/participant/draft','PUT',{expectedVersion:0,answers:{work:{text:'직접 작성한 업무',mode:'answered',questionRevision:1,selections}},step:'review',chatDraft:''},accepted.cookie);
  const submit=(key:string)=>s.call('/api/participant/submit','POST',{expectedVersion:1,idempotencyKey:key},accepted.cookie);
  const result=await submit('xlsx-test-first');assert.equal(result.status,200);assert.deepEqual(result.data.answers.work.selections,selections);
  assert.equal((await submit('xlsx-test-first')).data.id,result.data.id);
  assert.equal((await submit('xlsx-test-second')).data.id,result.data.id);
  const updated=(await s.call('/api/admin/trainings/'+training.id,'GET',undefined,s.a)).data.stats.work;
  assert.equal(updated.counts['접수'],(detail.stats.work.counts['접수']??0)+1);
  assert.equal(updated.counts['정산'],(detail.stats.work.counts['정산']??0)+1);
  assert.equal(updated.denominator,detail.stats.work.denominator+1);
  assert.equal((await s.call('/api/participant/submit','POST',{expectedVersion:0,idempotencyKey:'xlsx-test-stale'},accepted.cookie)).status,409);
});


test('production blocks the fixture access switch and code-only participant login',async t=>{
  const previous=process.env.NODE_ENV;
  process.env.NODE_ENV='production';
  let app;
  try{app=createApp({dbPath:':memory:',developmentAccess:true});}
  finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}
  const server=app.app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const address=server.address();assert(address && typeof address!=='string');
  const url='http://127.0.0.1:'+address.port;
  t.after(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));app.close();});
  assert.equal((await fetch(url+'/api/demo')).status,404);
  assert.equal((await fetch(url+'/api/auth/participant',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:'000042'})})).status,401);
});
