import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage } from '../src/shared/contracts.js';
import { demoFixture } from '../src/seed/fixture.js';
import { buildCoachInput, createAiProvider, type ReportInput } from '../src/server/ai/index.js';

const env={DISCOVERY_AI_PROVIDER:'gemini',DISCOVERY_AI_LIVE_APPROVED:'true',GEMINI_MODEL:'gemini-3.8-flash',GEMINI_API_KEY:'synthetic-test-placeholder'};
const training=demoFixture.training;
const question=training.questions.find(q=>q.id==='readiness')!;
const history:ChatMessage={
  id:'EXCLUDED_ID',requestId:'EXCLUDED_REQUEST',questionId:question.id,questionRevision:question.revision,
  answerSnapshot:'이전 기록',draftVersion:1,userText:'앞선 도움 질문',response:'앞선 도움 설명',
  createdAt:'2026-01-01',adapter:'mock'
};
const coach=buildCoachInput(training,question,{
  work:{text:'표를 확인합니다.',mode:'answered',questionRevision:1},
  readiness:{text:'',mode:'unknown',questionRevision:question.revision}
},[history],'준비 조건이 무슨 뜻인가요?','',2);
const source={sourceId:'s1',submissionVersion:1,questionId:'flow' as const,questionRevision:1,text:'종이표의 수량을 확인합니다.'};
const report:ReportInput={trainingTitle:'합성 교육',sources:[source]};
const ref={sourceId:'s1',submissionVersion:1,questionId:'flow',questionRevision:1};
const valid={findings:[{interpretation:'수량 확인 업무가 언급됐습니다.',evidence:[ref]}],quotes:[{...ref,quote:'수량을 확인'}],unknowns:['소요 시간은 미확인입니다.']};

function candidate(text:string,finishReason?:string) {
  return {candidates:[{content:{role:'model',parts:[{text}]},...(finishReason?{finishReason}:{})}]};
}
function stream(frames:unknown[],complete=true) {
  const bytes=new TextEncoder().encode(frames.map(frame=>'data: '+JSON.stringify(frame)+'\r\n\r\n').join(''));
  return new Response(new ReadableStream({start(controller){
    for(let i=0;i<bytes.length;i+=3) controller.enqueue(bytes.slice(i,i+3));
    if (complete) controller.close();
  }}),{headers:{'Content-Type':'text/event-stream'}});
}
const response=(value:unknown,finish='STOP')=>Response.json(candidate(JSON.stringify(value),finish));
async function collect(parts:AsyncIterable<string>) {const result:string[]=[];for await(const part of parts)result.push(part);return result;}

test('Gemini requires explicit approval, literal model and server key; mock does not read secrets',()=>{
  assert.equal(createAiProvider({get GEMINI_API_KEY():string{throw Error('read secret');}}).adapter,'mock');
  for(const denied of [
    {...env,DISCOVERY_AI_LIVE_APPROVED:''},{...env,GEMINI_MODEL:''},{...env,GEMINI_API_KEY:''},
    {...env,GEMINI_MODEL:'gemini-flash-latest'},{...env,GEMINI_MODEL:'gemini-3-flash-preview'},
    {...env,GEMINI_MODEL:'../other'},{...env,DISCOVERY_AI_PROVIDER:'google'}
  ]) assert.throws(()=>createAiProvider(denied),{code:'AI_CONFIG'});
});

test('Gemini chat sends bounded read-only context to one explicit model and streams deltas',async()=>{
  let calls=0;
  const provider=createAiProvider(env,{fetch:async(url,init)=>{
    calls++;
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse');
    assert.equal(init?.redirect,'error');
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'),env.GEMINI_API_KEY);
    const body=JSON.parse(String(init?.body));
    assert.equal(body.generationConfig.maxOutputTokens,1536);
    assert.equal(body.tools,undefined);
    assert.match(body.systemInstruction.parts[0].text,/공식 답안 작성/);
    const outbound=body.contents[0].parts[0].text;
    for(const needed of [training.title,question.title,'표를 확인','앞선 도움 질문','앞선 도움 설명','준비 조건이 무슨 뜻','draftVersion']) assert.ok(outbound.includes(needed),needed);
    assert.doesNotMatch(outbound,/EXCLUDED|employeeId|phoneLast4/);
    return stream([candidate('첫'),candidate(' 부분','STOP'),{usageMetadata:{totalTokenCount:40}}]);
  }});
  assert.equal(provider.adapter,'gemini');
  assert.deepEqual(await collect(provider.streamChat(coach)),['첫',' 부분']);
  assert.equal(calls,1);
});

test('Gemini report requests JSON schema and validates source-linked output',async()=>{
  const run=(value:unknown,finish='STOP')=>createAiProvider(env,{fetch:async(url,init)=>{
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
    const body=JSON.parse(String(init?.body));
    assert.equal(body.generationConfig.maxOutputTokens,4096);
    assert.equal(body.generationConfig.responseMimeType,'application/json');
    assert.equal(body.generationConfig.responseJsonSchema.additionalProperties,false);
    assert.equal(JSON.parse(body.contents[0].parts[0].text).sources.length,1);
    return response(value,finish);
  }}).generateReport(report);
  assert.deepEqual(await run(valid),valid);
  for(const bad of [{...valid,stats:{count:2}},{...valid,quotes:[{...ref,quote:'없는 인용'}]}])
    await assert.rejects(run(bad),{code:'AI_INVALID_OUTPUT'});
  await assert.rejects(run(valid,'MAX_TOKENS'),{code:'AI_INVALID_OUTPUT'});
});

test('Gemini accepts a documented thought signature on answer text',async()=>{
  const provider=createAiProvider(env,{fetch:async()=>stream([{
    candidates:[{content:{role:'model',parts:[{text:'짧은 도움말',thoughtSignature:'opaque-signature'}]},finishReason:'STOP'}]
  }])});
  assert.deepEqual(await collect(provider.streamChat(coach)),['짧은 도움말']);
});

test('Gemini rejects blocked, truncated and tool output without retry or mock fallback',async()=>{
  for(const frame of [
    {promptFeedback:{blockReason:'SAFETY'}},candidate('일부','MAX_TOKENS'),
    {candidates:[{content:{role:'model',parts:[{functionCall:{name:'search'}}]},finishReason:'STOP'}]}
  ]) {
    let calls=0;
    const provider=createAiProvider(env,{fetch:async()=>{calls++;return stream([frame]);}});
    await assert.rejects(collect(provider.streamChat(coach)),{code:'AI_INVALID_OUTPUT'});
    assert.equal(calls,1);
  }
  await assert.rejects(collect(createAiProvider(env,{fetch:async()=>stream([candidate('일부')])}).streamChat(coach)),{code:'AI_INVALID_OUTPUT'});
  let calls=0;
  const unavailable=createAiProvider(env,{fetch:async()=>{calls++;return new Response('private',{status:503});}});
  await assert.rejects(unavailable.generateReport(report),{code:'AI_UNAVAILABLE'});
  assert.equal(calls,1);
});

test('Gemini input, cancellation, timeout and request cap stay server controlled',async()=>{
  let calls=0;
  const provider=createAiProvider({...env,DISCOVERY_AI_TIMEOUT_MS:'100'},{fetch:async(_url,init)=>{
    calls++;
    return new Promise((_,reject)=>init!.signal!.addEventListener('abort',()=>reject(Error('private')),{once:true}));
  }});
  const controller=new AbortController();
  const pending=provider.generateReport(report,{signal:controller.signal});
  setTimeout(()=>controller.abort(),10);
  await assert.rejects(pending,{code:'AI_CANCELLED'});
  await assert.rejects(provider.generateReport(report),{code:'AI_TIMEOUT'});
  assert.equal(calls,2);
  const limited=createAiProvider({...env,DISCOVERY_AI_REQUESTS_PER_MINUTE:'1'},{fetch:async()=>response(valid)});
  await limited.generateReport(report);
  await assert.rejects(limited.generateReport(report),{code:'AI_RATE_LIMIT'});
  let sent=0;
  const boundary=createAiProvider(env,{fetch:async()=>{sent++;return response(valid);}});
  const extra={...coach,employeeId:'private'};
  await assert.rejects(collect(boundary.streamChat(extra)),{code:'AI_INPUT'});
  await assert.rejects(boundary.generateReport({...report,sources:[source,source]}),{code:'AI_INPUT'});
  const redirect=await collect(boundary.streamChat({...coach,userText:'메일을 대신 작성해 주세요.'}));
  assert.match(redirect.join(''),/교육 문항/);
  assert.equal(sent,0);
});

test('Gemini chat abort cancels the upstream stream and never completes it',async()=>{
  let cancelled=false;
  const provider=createAiProvider(env,{fetch:async()=>new Response(new ReadableStream<Uint8Array>({
    start(controller){controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify(candidate('먼저'))+'\n\n'));},
    cancel(){cancelled=true;}
  }),{headers:{'Content-Type':'text/event-stream'}})});
  const controller=new AbortController();
  const iterator=provider.streamChat(coach,{signal:controller.signal})[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value,'먼저');
  controller.abort();
  await assert.rejects(Promise.race([
    iterator.next(),new Promise((_,reject)=>setTimeout(()=>reject(Error('abort not observed')),350))
  ]),{code:'AI_CANCELLED'});
  assert.equal(cancelled,true);
});
