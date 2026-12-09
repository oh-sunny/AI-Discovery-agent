import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import type { AdminDetail, ParticipantState } from '../src/shared/contracts.js';

test('real server process restart preserves SQLite draft, chat and immutable submission; new login restores', {timeout:45000}, async () => {
  const dbPath=join(mkdtempSync(join(tmpdir(),'discovery-restart-')),'test.sqlite');
  const appRoot=join(dirname(fileURLToPath(import.meta.url)),'..');
  const reservation=net.createServer();
  await new Promise<void>(resolve=>reservation.listen(0,'127.0.0.1',resolve));
  const port=(reservation.address() as net.AddressInfo).port;
  await new Promise<void>(resolve=>reservation.close(()=>resolve()));
  const base=`http://127.0.0.1:${port}`;
  const adminSecret=randomUUID();
  let child:ChildProcess|undefined;
  let output='';
  const start=async()=>{
    output='';
    child=spawn(process.execPath,['--import','tsx','src/server/index.ts'],{cwd:appRoot,env:{...process.env,GEMINI_API_KEY:'',OPENROUTER_API_KEY:'',DISCOVERY_AI_PROVIDER:'mock',DISCOVERY_AI_LIVE_APPROVED:'',DISCOVERY_DEV_ACCESS:'',ADMIN_ACCESS_CODE:adminSecret,ADMIN_TRAINING_IDS:'demo-daon-b2b-automation-2026',PORT:String(port),DB_PATH:dbPath},stdio:['ignore','pipe','pipe'],windowsHide:true});
    child.stdout?.on('data',chunk=>{output+=String(chunk);});
    child.stderr?.on('data',chunk=>{output+=String(chunk);});
    const startupDeadline=Date.now()+20_000;
    while(Date.now()<startupDeadline){
      if(child.exitCode!==null) throw new Error(`server exited ${child.exitCode}: ${output}`);
      try{if((await fetch(`${base}/api/health`)).ok)return;}catch{/* startup */}
      await new Promise(r=>setTimeout(r,100));
    }
    throw new Error(`server health timed out: ${output}`);
  };
  const stop=async()=>{
    if(!child || child.exitCode!==null)return;
    const exited=new Promise<void>(resolve=>child!.once('exit',()=>resolve()));
    child.kill();await exited;
  };
  let cookie='';
  const req=async(route:string,method='GET',body?:unknown)=>{
    const response=await fetch(base+route,{method,headers:{'content-type':'application/json',cookie},body:body===undefined?undefined:JSON.stringify(body)});
    const data=await response.json();
    assert.equal(response.ok,true,`${method} ${route}: ${JSON.stringify(data)}`);
    return {response,data};
  };
  try{
    await start();
    const admin=(await req('/api/auth/admin','POST',{code:adminSecret}));
    cookie=admin.response.headers.get('set-cookie')!.split(';')[0];
    const detail=(await req('/api/admin/trainings/demo-daon-b2b-automation-2026')).data as AdminDetail;
    const person=detail.roster.find(p=>p.status==='미시작')!;
    const target=(await req(`/api/admin/trainings/${detail.training.id}/participants/${person.id}/code`,'POST',{phoneLast4:'0042'})).data as {code:string};
    const login=await req('/api/auth/participant','POST',{code:target.code,name:person.name,phoneLast4:'0042'});
    cookie=login.response.headers.get('set-cookie')!.split(';')[0];
    const state=(await req('/api/participant/state')).data as ParticipantState;
    const text='서버 재시작 뒤에도 남아야 하는 본인 업무 원문';
    const draft=(await req('/api/participant/draft','PUT',{expectedVersion:state.draft.version,answers:{work:{text,mode:'answered',questionRevision:1}},step:'flow',chatDraft:'아직 보내지 않은 도움 질문'})).data;
    await req('/api/participant/chat','POST',{requestId:crypto.randomUUID(),questionId:'work',questionRevision:1,answerSnapshot:text,draftVersion:draft.version,text:'업무 장면은 어디까지 적나요?'});
    const submitted=(await req('/api/participant/submit','POST',{expectedVersion:draft.version,idempotencyKey:crypto.randomUUID()})).data;
    await stop();cookie='';await start();
    const newLogin=await req('/api/auth/participant','POST',{code:target.code,name:person.name,phoneLast4:'0042'});
    cookie=newLogin.response.headers.get('set-cookie')!.split(';')[0];
    const restored=(await req('/api/participant/state')).data as ParticipantState;
    assert.equal(restored.draft.answers.work?.text,text);
    assert.equal(restored.draft.step,'flow');
    assert.equal(restored.draft.chatDraft,'아직 보내지 않은 도움 질문');
    assert.equal(restored.messages.length,1);
    assert.equal(restored.submissions.at(-1)?.id,submitted.id);
    assert.equal(restored.submissions.at(-1)?.answers.work?.text,text);
  }finally{await stop();}
});
