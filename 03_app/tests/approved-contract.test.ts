import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createApp} from '../src/server/app.js';
import {demoFixture} from '../src/seed/fixture.js';

test('three-field login, scoped profile edit and versioned profile preserve identity and submissions',async t=>{
  const adminCode=randomUUID(), trainingId=demoFixture.training.id;
  const instance=createApp({dbPath:':memory:',now:()=>Date.parse('2026-12-06T00:00:00Z'),admins:[{id:'owner',code:adminCode,trainingIds:[trainingId]},{id:'outsider',code:'outsider-test',trainingIds:[]}]});
  const server=instance.app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
  const address=server.address();assert(address&&typeof address!=='string');
  const port=address.port;
  t.after(async()=>{await new Promise<void>(r=>server.close(()=>r()));instance.close();});
  async function call(path:string,method='GET',body?:unknown,cookie=''){
    const r=await fetch(`http://127.0.0.1:${port}`+path,{method,headers:{'content-type':'application/json',cookie},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]??''};
  }
  const a=(await call('/api/auth/admin','POST',{code:adminCode})).cookie;
  const other=(await call('/api/auth/admin','POST',{code:'outsider-test'})).cookie;
  const base='/api/admin/trainings/'+trainingId;
  const p=(await call(base+'/participants','POST',{name:'합성 검증',employeeId:'UPGRADE-QA',team:'검증',position:'담당',phoneLast4:'0007'},a)).data;
  const login={code:p.code,name:'합성 검증',phoneLast4:'0007'};
  assert.equal((await call('/api/auth/participant','POST',{...login,name:'틀림'})).status,401);
  assert.equal((await call('/api/auth/participant','POST',{...login,phoneLast4:'7'})).status,401);
  const auth=await call('/api/auth/participant','POST',login);assert.equal(auth.status,200);
  const state=(await call('/api/participant/state','GET',undefined,auth.cookie)).data;
  const profile={frequency:'1~2일',motivations:['기존 선택'],legacyFrequency:'최근 4주 4~11회',frequencyVersion:'weekly-days-v2',profileVersion:2,motivationText:'새로운 방식을 알고 싶어서'};
  const saved=await call('/api/participant/draft','PUT',{expectedVersion:0,answers:{work:{text:'합성 자료 비교',mode:'answered',questionRevision:state.training.questions[0].revision}},step:'review',chatDraft:'',profile},auth.cookie);
  assert.equal(saved.status,200);
  const submitted=await call('/api/participant/submit','POST',{expectedVersion:saved.data.version,idempotencyKey:'upgrade-submit-1'},auth.cookie);
  assert.equal(submitted.status,200);assert.deepEqual(submitted.data.profile,profile);
  const path=base+'/participants/'+p.participant.id;
  assert.equal((await call(path,'PATCH',{name:'권한 없음'},other)).status,403);
  assert.equal((await call(path,'PATCH',{employeeId:'REASSIGN'},a)).status,400);
  assert.equal((await call(path,'PATCH',{phoneLast4:'01012345678'},a)).status,400);
  const edited=await call(path,'PATCH',{name:'합성 변경',team:'운영',position:'팀원',roleContext:'자료 확인'},a);
  assert.equal(edited.status,200);assert.equal(edited.data.id,p.participant.id);assert.equal(edited.data.employeeId,'UPGRADE-QA');
  assert.equal((await call('/api/auth/participant','POST',login)).status,401);
  const resumed=await call('/api/auth/participant','POST',{...login,name:'합성 변경'});assert.equal(resumed.status,200);
  const after=(await call('/api/participant/state','GET',undefined,resumed.cookie)).data;
  assert.deepEqual(after.submissions[0],submitted.data);assert.deepEqual(after.draft.profile,profile);assert.equal(after.chatAdapter,'mock');
  const copy={intro:'교육 안내를 읽고 경험을 돌아봅니다.',transition:'본인의 업무를 적어 주세요.',completion:'응답해 주셔서 감사합니다.'};
  assert.equal((await call(base,'PATCH',{participantCopy:copy},a)).status,200);
  assert.deepEqual((await call('/api/participant/state','GET',undefined,resumed.cookie)).data.training.participantCopy,copy);
});
