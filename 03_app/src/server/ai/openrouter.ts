import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { AiProviderError } from './errors.js';

const invalid = () => new AiProviderError('AI_INVALID_OUTPUT');
const plainText = z.string().refine(value => Array.from(value).every(char => {
  const code = char.codePointAt(0)!;
  return code >= 32 || char === '\n' || char === '\r' || char === '\t';
}));
const message = z.object({
  content:plainText.nullish(), tool_calls:z.never().optional(), function_call:z.never().optional(),
  refusal:z.null().optional()
});
const deltaFrame = z.object({
  error:z.never().optional(), choices:z.array(z.object({
    index:z.literal(0).optional(), finish_reason:z.literal('stop').nullish(), delta:message
  })).max(1)
});
const reportFrame = z.object({
  error:z.never().optional(), choices:z.array(z.object({
    finish_reason:z.literal('stop'), message
  })).length(1)
});

async function* decoded(body:ReadableStream<Uint8Array>|null,limit:number,signal:AbortSignal) {
  signal.throwIfAborted();
  if (!body) throw invalid();
  const reader = body.getReader();
  const cancel=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener('abort',cancel,{once:true});
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let size=0;
  try {
    for (;;) {
      const { value, done }=await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size+=value.byteLength;
      if (size>limit) throw invalid();
      yield decoder.decode(value,{stream:true});
    }
    yield decoder.decode();
  } finally {
    signal.removeEventListener('abort',cancel);
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

function parse(text:string):unknown {
  try {return JSON.parse(text);} catch {throw invalid();}
}
export async function* readChat(response:Response,signal:AbortSignal) {
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) throw invalid();
  let pending='',stopped=false,nonblank=false,characters=0;
  for await (const chunk of decoded(response.body,512_000,signal)) {
    pending+=chunk;
    const events=pending.split(/\r?\n\r?\n/);
    pending=events.pop()!;
    for (const event of events) {
      signal.throwIfAborted();
      const lines=event.split(/\r?\n/).filter(line=>line.startsWith('data:'));
      if (!lines.length) continue;
      const data=lines.map(line=>line.slice(5).replace(/^ /,'')).join('\n');
      if (data==='[DONE]') {
        if (!nonblank || !stopped) throw invalid();
        return;
      }
      const frame=deltaFrame.safeParse(parse(data));
      if (!frame.success) throw invalid();
      const choice=frame.data.choices[0];
      if (!choice) continue; // Optional usage-only frame.
      const text=choice.delta.content;
      if (text) {
        characters+=text.length;
        if (stopped || characters>12_000) throw invalid();
        if (text.trim()) nonblank=true;
        yield text;
      }
      if (choice.finish_reason==='stop') stopped=true;
    }
  }
  throw invalid(); // A socket close is not a successful completion.
}
export async function readReport(response:Response,signal:AbortSignal) {
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw invalid();
  let text='';
  for await (const part of decoded(response.body,256_000,signal)) text+=part;
  const frame=reportFrame.safeParse(parse(text));
  const content=frame.success && frame.data.choices[0].message.content;
  if (!content) throw invalid();
  return content;
}

export function requestScope(signal:AbortSignal|undefined,timeout:number) {
  const local = new AbortController();
  const deadline=setTimeout(()=>local.abort(new AiProviderError('AI_TIMEOUT')),timeout);
  const combined=signal ? AbortSignal.any([signal,local.signal]) : local.signal;
  return {
    signal:combined,
    error(error:unknown) {
      if (signal?.aborted) return new AiProviderError('AI_CANCELLED');
      if (local.signal.aborted) return new AiProviderError('AI_TIMEOUT');
      return error instanceof AiProviderError ? error : new AiProviderError('AI_UNAVAILABLE');
    },
    close() {clearTimeout(deadline);local.abort();}
  };
}

export function createTransport(config:{apiKey:string;model:string;rpm:number},send:typeof fetch) {
  const timestamps:number[]=[];
  return async (system:string,input:unknown,options:Record<string,unknown>,signal:AbortSignal) => {
    const data=JSON.stringify(input);
    if (Buffer.byteLength(data,'utf8')>512_000) throw new AiProviderError('AI_INPUT');
    const body=JSON.stringify({
      model:config.model, messages:[{role:'system',content:system},{role:'user',content:data}],
      provider:{require_parameters:true,data_collection:'deny',zdr:true,allow_fallbacks:false},...options
    });
    for (let attempt=0;;attempt++) {
      signal.throwIfAborted();
      const now=Date.now();
      while (timestamps.length && timestamps[0]<=now-60_000) timestamps.shift();
      if (timestamps.length>=config.rpm) throw new AiProviderError('AI_RATE_LIMIT');
      timestamps.push(now);
      const response=await send('https://openrouter.ai/api/v1/chat/completions',{
        method:'POST',redirect:'error',signal,headers:{
          'Content-Type':'application/json',Authorization:'Bearer '+config.apiKey
        },body
      });
      if (response.ok) return response;
      await response.body?.cancel().catch(()=>{});
      if (response.status===429) throw new AiProviderError('AI_RATE_LIMIT');
      // Retry only an explicit unavailable gateway before any generated data. A
      // network disconnect or timeout can be an already-billed generation.
      if (attempt!==0 || ![502,503].includes(response.status)) throw new AiProviderError('AI_UNAVAILABLE');
      await delay(250,undefined,{signal});
    }
  };
}
