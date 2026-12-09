import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {createApp} from '../src/server/app.js';
import type {AiProvider} from '../src/server/ai/index.js';

test('authenticated SSE binds saved context, persists only done and cancels without fallback',async t=>{
  let cancelled=false;
  const provider:AiProvider={adapter:'openrouter',generateReport:async()=>({findings:[],quotes:[],unknowns:[]}),async *streamChat(input,{signal}={}){
    if(input.userText==='cancel'){
      yield '부분 응답';
      try{await delay(5000,undefined,{signal});}catch{cancelled=true;throw new Error('cancelled');}
    }else if(input.userText==='fail'){throw new Error('secret-upstream-body');}
    else {yield '질문의 뜻입니다. ';yield '본인 상황을 생각해 보세요.';}
  }};
  const app=createApp({dbPath:':memory:',developmentAccess:true,aiProvider:provider,now:()=>Date.parse('2026-12-06T00:00:00Z')});
  const server=app.app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
  const address=server.address();assert(address&&typeof address!=='string');const url='http://127.0.0.1:'+address.port;
  t.after(async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));app.close();});
  const demo=await (await fetch(url+'/api/demo')).json();
  const auth=await fetch(url+'/api/auth/participant',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:demo.participants[0].code})});
  const cookie=auth.headers.get('set-cookie')!.split(';')[0];
  const state=await (await fetch(url+'/api/participant/state',{headers:{cookie}})).json();
  const input={requestId:'stream-success',questionId:'work',questionRevision:state.training.questions[0].revision,draftVersion:state.draft.version,answerSnapshot:state.draft.answers.work?.text??'',text:'explain'};
  const post=(data:unknown,signal?:AbortSignal,credentials=cookie)=>fetch(url+'/api/participant/chat/stream',{method:'POST',signal,headers:{cookie:credentials,'content-type':'application/json'},body:JSON.stringify(data)});
  assert.equal((await post(input,undefined,'')).status,401);
  assert.equal((await post({...input,draftVersion:999})).status,409);
  const stream=await post(input);assert.equal(stream.status,200);
  const text=await stream.text();assert.match(text,/event: delta/);assert.match(text,/event: done/);assert.match(text,/"adapter":"openrouter"/);
  const replay=await(await post(input)).text();assert.match(replay,/event: done/);assert.doesNotMatch(replay,/event: delta/);
  const error=await(await post({...input,requestId:'stream-fail',text:'fail'})).text();assert.match(error,/event: error/);assert.doesNotMatch(error,/secret-upstream-body|event: done/);
  const controller=new AbortController();
  const partial=await post({...input,requestId:'stream-cancel',text:'cancel'},controller.signal);
  const reader=partial.body!.getReader();await reader.read();controller.abort();
  await reader.cancel().catch(()=>{});
  for(let i=0;i<50&&!cancelled;i++)await delay(10);
  assert.equal(cancelled,true);
  const after=await(await fetch(url+'/api/participant/state',{headers:{cookie}})).json();
  assert.equal(after.messages.length,state.messages.length+1);assert.deepEqual(after.draft,state.draft);assert.deepEqual(after.submissions,state.submissions);
});
