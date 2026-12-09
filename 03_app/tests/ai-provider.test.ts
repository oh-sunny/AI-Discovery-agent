import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage } from '../src/shared/contracts.js';
import { demoFixture } from '../src/seed/fixture.js';
import { mockCoach } from '../src/server/mock-coach.js';
import { buildCoachInput, createAiProvider, type ReportInput } from '../src/server/ai/index.js';

const training = { ...demoFixture.training, company: 'EXCLUDED_COMPANY', assumptions: '미정 조건' };
const question = training.questions.find(q => q.id === 'readiness')!;
const history: ChatMessage = {
  id:'EXCLUDED_ID', requestId:'EXCLUDED_REQUEST', questionId:question.id, questionRevision:question.revision,
  answerSnapshot:'이전 기록', draftVersion:2, userText:'앞서 한 질문', response:'이전의 모의 설명',
  createdAt:'2026-01-01', adapter:'mock'
};
const coach = buildCoachInput(training, question, {
  work:{text:'회의 결과를 전달합니다.', mode:'answered', questionRevision:1},
  readiness:{text:'',mode:'unknown',questionRevision:question.revision},
}, [history,{...history,questionId:'work',response:'EXCLUDED_THREAD'}], '준비 조건이 무슨 뜻이에요?', '', 4);
const env = { DISCOVERY_AI_PROVIDER:'openrouter', DISCOVERY_AI_LIVE_APPROVED:'true', OPENROUTER_MODEL:'synthetic/test-only', OPENROUTER_API_KEY:'synthetic-test-placeholder' };
const source = {sourceId:'s1',submissionVersion:2,questionId:'flow' as const,questionRevision:1,text:'종이표의 수량을 확인합니다.'};
const report:ReportInput = {trainingTitle:'합성 교육',sources:[source]};
const ref = {sourceId:'s1',submissionVersion:2,questionId:'flow',questionRevision:1};
const valid = {findings:[{interpretation:'수량 확인 업무가 언급됐습니다.',evidence:[ref]}],quotes:[{...ref,quote:'수량을 확인'}],unknowns:['소요 시간은 미확인입니다.']};

function frame(text:string, finish:string|null=null) {
  return {choices:[{index:0,delta:{content:text},finish_reason:finish}]};
}
function stream(frames:unknown[], done=true) {
  const data=': OPENROUTER PROCESSING\r\n\r\n'+frames.map(f=>'data: '+JSON.stringify(f)+'\r\n\r\n').join('')+(done?'data: [DONE]\r\n\r\n':'');
  const bytes=new TextEncoder().encode(data);
  return new Response(new ReadableStream({start(controller){
    for(let i=0;i<bytes.length;i+=3) controller.enqueue(bytes.slice(i,i+3));
    controller.close();
  }}),{headers:{'Content-Type':'text/event-stream'}});
}
const complete = (content:unknown) => Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(content)}}]});
async function collect(stream:AsyncIterable<string>) { const parts:string[]=[]; for await(const part of stream) parts.push(part); return parts; }

test('configuration gates key access and mock explains first, then labels its limits', async () => {
  const secret = {get OPENROUTER_API_KEY():string {throw new Error('credential access');}};
  const local = createAiProvider(secret);
  assert.equal(local.adapter,'mock');
  const reply=(await collect(local.streamChat(coach))).join('');
  assert.match(reply.split('\n')[0],/시도|시험/);
  assert.match(reply,/모의/);
  assert.doesNotMatch(reply,/\?/);
  assert.doesNotMatch(mockCoach('readiness','뜻이 뭐예요?','','b2b').split('\n')[0],/승인|모의/);
  for (const denied of [
    {DISCOVERY_AI_PROVIDER:'openrouter', get OPENROUTER_API_KEY():string{throw new Error('credential access');}},
    {...env,DISCOVERY_AI_PROVIDER:'typo'}, {...env,OPENROUTER_MODEL:''}, {...env,OPENROUTER_MODEL:'../../other'},
    {...env,OPENROUTER_API_KEY:''}, {...env,DISCOVERY_AI_LIVE_APPROVED:'yes'}
  ]) assert.throws(()=>createAiProvider(denied),{code:'AI_CONFIG'});
});


test('OpenRouter receives a bounded, read-only context; only text deltas reach the caller',async()=>{
  let calls=0;
  const provider=createAiProvider(env,{fetch:async(url,init)=>{
    calls++;
    assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(init?.redirect,'error');
    assert.equal(new Headers(init?.headers).get('authorization'),'Bearer '+env.OPENROUTER_API_KEY);
    const body=JSON.parse(String(init?.body));
    assert.equal(body.model,env.OPENROUTER_MODEL);
    assert.equal(body.stream,true);
    assert.ok(body.max_tokens>0 && body.max_tokens<=1024);
    assert.equal(body.tools,undefined);
    assert.equal(body.provider.data_collection,'deny');
    assert.equal(body.provider.require_parameters,true);
    assert.deepEqual(body.messages.map((m:{role:string})=>m.role),['system','user']);
    const data=body.messages[1].content;
    for(const needed of [training.title, question.title, '회의 결과', '앞서 한 질문', '준비 조건이 무슨 뜻', 'draftVersion', '미정 조건']) assert.ok(data.includes(needed),needed);
    assert.doesNotMatch(data,/EXCLUDED/);
    assert.match(body.messages[0].content,/데이터/);
    assert.doesNotMatch(body.messages[0].content,/회의 결과/);
    return stream([frame('첫'),{choices:[{index:0,delta:{reasoning:'비공개'}}]},frame(' 부분','stop')]);
  }});
  assert.equal(provider.adapter,'openrouter');
  assert.deepEqual(await collect(provider.streamChat(coach)),['첫',' 부분']);
  assert.equal(calls,1);
});

test('report schema, references and exact substrings are mandatory, with no model-written statistics', async () => {
  const run=(value:unknown)=>createAiProvider(env,{fetch:async(_url,init)=>{
    const body=JSON.parse(String(init?.body));
    assert.equal(body.response_format.type,'json_schema');
    assert.equal(body.response_format.json_schema.strict,true);
    assert.equal(body.response_format.json_schema.schema.additionalProperties,false);
    assert.equal(JSON.parse(body.messages[1].content).sources.length,1);
    return complete(value);
  }}).generateReport(report);
  assert.deepEqual(await run(valid),valid);
  for(const bad of [
    {...valid,stats:{submitted:100}}, {...valid,quotes:[{...ref,quote:'수량을  확인'}]},
    {...valid,quotes:[{...ref,quote:' '}]}, {...valid,quotes:[{...ref,submissionVersion:1,quote:'수량'}]},
    {...valid,findings:[{interpretation:'추정',evidence:[{...ref,sourceId:'other'}]}]},
    {...valid,findings:[{interpretation:'“가짜 원문”',evidence:[ref]}]},
    {...valid,unknowns:["참가자가 '지어낸 표현'이라고 했습니다."]},
    {...valid,quotes:[{...ref,questionRevision:9,quote:'수량'}]}
  ]) await assert.rejects(run(bad),{code:'AI_INVALID_OUTPUT'});
  const result=await createAiProvider({}).generateReport(report);
  assert.deepEqual(result.findings,[]);
  assert.ok(result.unknowns.some(s=>s.includes('모의')));
});

test('one transient HTTP retry before output, with no retries for partial or malformed streams',async()=>{
  let calls=0;
  const provider=createAiProvider(env,{fetch:async()=>++calls===1?new Response('',{status:503}):stream([frame('회복','stop')])});
  assert.deepEqual(await collect(provider.streamChat(coach)),['회복']);assert.equal(calls,2);
  for(const makeResponse of [
    ()=>stream([frame('일부'),{error:{message:'private'}}]), ()=>stream([frame('일부','length')]),
    ()=>stream([frame('일부')]), ()=>stream([frame('일부','stop')],false),
    ()=>stream([{choices:[{index:0,delta:{tool_calls:[{}]}}]},frame('끝','stop')])
  ]){
    let requests=0;
    const p=createAiProvider(env,{fetch:async()=>{requests++;return makeResponse();}});
    await assert.rejects(collect(p.streamChat(coach)),e=>e instanceof Error&&'code' in e&&!e.message.includes('private'));
    assert.equal(requests,1);
  }
});

test('abort, deadline and shared request limit guard chat and report, upstream errors are sanitized',async()=>{
  let calls=0;
  const p=createAiProvider({...env,DISCOVERY_AI_TIMEOUT_MS:'100'},{fetch:async(_url,init)=>{
    calls++;
    return new Promise((_,reject)=>init!.signal!.addEventListener('abort',()=>reject(new Error('private')),{once:true}));
  }});
  const controller=new AbortController();
  const pending=p.generateReport(report,{signal:controller.signal});
  setTimeout(()=>controller.abort(),10);
  await assert.rejects(pending,{code:'AI_CANCELLED'});
  await assert.rejects(p.generateReport(report),{code:'AI_TIMEOUT'});
  assert.equal(calls,2);
  const limited=createAiProvider({...env,DISCOVERY_AI_REQUESTS_PER_MINUTE:'1'},{fetch:async()=>complete(valid)});
  await limited.generateReport(report);
  await assert.rejects(collect(limited.streamChat(coach)),{code:'AI_RATE_LIMIT'});
  const upstream=createAiProvider(env,{fetch:async()=>new Response('synthetic private credential',{status:429})});
  await assert.rejects(upstream.generateReport(report),e=>e instanceof Error&&'code' in e&&e.code==='AI_RATE_LIMIT'&&!e.message.includes('credential'));
});

test('input and cost controls fail before sending; an unrelated work request receives a brief redirect',async()=>{
  let sent=0;
  const p=createAiProvider(env,{fetch:async()=>{sent++;return stream([frame('결과','stop')]);}});
  const extra={...coach,employeeId:'private-field'};
  await assert.rejects(collect(p.streamChat(extra)),{code:'AI_INPUT'});
  await assert.rejects(p.generateReport({...report,sources:[source,source]}),{code:'AI_INPUT'});
  const privateSource={...source,employeeId:'private-field'};
  await assert.rejects(p.generateReport({...report,sources:[privateSource]}),{code:'AI_INPUT'});
  const reply=await collect(p.streamChat({...coach,userText:'메일을 대신 작성해 주세요.'}));
  assert.match(reply.join(''),/교육 문항/);
  for(const invalid of [{...env,DISCOVERY_AI_TIMEOUT_MS:'x'},{...env,DISCOVERY_AI_REQUESTS_PER_MINUTE:'0'},{...env,OPENROUTER_MODEL:'someone/model:online'}]){
    assert.throws(()=>createAiProvider(invalid),{code:'AI_CONFIG'});
  }
  assert.equal(sent,0);
});

test('a live stream abort releases its body and never completes or retries',async()=>{
  let cancelled=false;
  let requests=0;
  const p=createAiProvider(env,{fetch:async()=>{
    requests++;
    const body=new ReadableStream<Uint8Array>({start(controller){
      controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify(frame('먼저'))+'\n\n'));
    },cancel(){cancelled=true;}});
    return new Response(body,{headers:{'Content-Type':'text/event-stream'}});
  }});
  const controller=new AbortController();
  const streamIt=p.streamChat(coach,{signal:controller.signal})[Symbol.asyncIterator]();
  assert.equal((await streamIt.next()).value,'먼저');
  controller.abort();
  await assert.rejects(Promise.race([streamIt.next(),new Promise((_,reject)=>setTimeout(()=>reject(new Error('abort not observed')),350))]),{code:'AI_CANCELLED'});
  assert.equal(cancelled,true);
  assert.equal(requests,1);
});
