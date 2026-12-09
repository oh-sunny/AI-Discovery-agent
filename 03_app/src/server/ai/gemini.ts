import { z } from 'zod';
import { AiProviderError } from './errors.js';

const invalid = () => new AiProviderError('AI_INVALID_OUTPUT');
const plainText = z.string().refine(value => Array.from(value).every(char => {
  const code = char.codePointAt(0)!;
  return code >= 32 || char === '\n' || char === '\r' || char === '\t';
}));
const frame = z.object({
  promptFeedback:z.object({blockReason:z.string().optional()}).optional(),
  candidates:z.array(z.object({
    finishReason:z.string().optional(),
    content:z.object({role:z.literal('model').optional(),parts:z.array(z.strictObject({
      text:plainText,thoughtSignature:z.string().optional()
    }))}).optional()
  })).max(1).optional()
});

function textFromFrame(value:unknown) {
  const parsed=frame.safeParse(value);
  if (!parsed.success || parsed.data.promptFeedback?.blockReason) throw invalid();
  const candidate=parsed.data.candidates?.[0];
  if (!candidate) return null; // Usage-only stream frames can omit candidates.
  if (!candidate.content && candidate.finishReason!=='STOP') throw invalid();
  return {text:candidate.content?.parts.map(part=>part.text).join('')??'',finish:candidate.finishReason};
}

async function* decoded(body:ReadableStream<Uint8Array>|null,limit:number,signal:AbortSignal) {
  signal.throwIfAborted();
  if (!body) throw invalid();
  const reader=body.getReader();
  const cancel=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener('abort',cancel,{once:true});
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0;
  try {
    for (;;) {
      const {value,done}=await reader.read();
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

function parse(value:string):unknown {
  try {return JSON.parse(value);} catch {throw invalid();}
}

export async function* readGeminiChat(response:Response,signal:AbortSignal) {
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) throw invalid();
  let pending='',stopped=false,nonblank=false,characters=0;
  for await (const chunk of decoded(response.body,512_000,signal)) {
    pending+=chunk;
    const events=pending.split(/\r?\n\r?\n/);
    pending=events.pop()!;
    for (const event of events) {
      signal.throwIfAborted();
      const data=event.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).replace(/^ /,'')).join('\n');
      if (!data) continue;
      const result=textFromFrame(parse(data));
      if (!result) continue;
      if (stopped) throw invalid();
      characters+=result.text.length;
      if (characters>12_000 || result.finish && result.finish!=='STOP') throw invalid();
      if (result.text.trim()) nonblank=true;
      if (result.text) yield result.text;
      if (result.finish==='STOP') stopped=true;
    }
  }
  if (!stopped || !nonblank || pending.trim()) throw invalid();
}

export async function readGeminiReport(response:Response,signal:AbortSignal) {
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw invalid();
  let body='';
  for await (const part of decoded(response.body,256_000,signal)) body+=part;
  const result=textFromFrame(parse(body));
  if (!result || result.finish!=='STOP' || !result.text.trim()) throw invalid();
  return result.text;
}

export function createGeminiTransport(config:{apiKey:string;model:string;rpm:number},send:typeof fetch) {
  const timestamps:number[]=[];
  return async (system:string,input:unknown,maxOutputTokens:number,signal:AbortSignal,schema?:unknown) => {
    const data=JSON.stringify(input);
    if (Buffer.byteLength(data,'utf8')>512_000) throw new AiProviderError('AI_INPUT');
    signal.throwIfAborted();
    const now=Date.now();
    while (timestamps.length && timestamps[0]<=now-60_000) timestamps.shift();
    if (timestamps.length>=config.rpm) throw new AiProviderError('AI_RATE_LIMIT');
    timestamps.push(now);
    const stream=!schema;
    const endpoint=stream?'streamGenerateContent?alt=sse':'generateContent';
    const response=await send(`https://generativelanguage.googleapis.com/v1beta/models/${config.model}:${endpoint}`,{
      method:'POST',redirect:'error',signal,
      headers:{'Content-Type':'application/json','x-goog-api-key':config.apiKey},
      body:JSON.stringify({
        systemInstruction:{parts:[{text:system}]},
        contents:[{role:'user',parts:[{text:data}]}],
        generationConfig:{candidateCount:1,maxOutputTokens,
          ...(schema?{responseMimeType:'application/json',responseJsonSchema:schema}:{})}
      })
    });
    if (response.ok) return response;
    await response.body?.cancel().catch(()=>{});
    if (response.status===429) throw new AiProviderError('AI_RATE_LIMIT');
    // No automatic retry: a failed response may already have incurred usage.
    throw new AiProviderError('AI_UNAVAILABLE');
  };
}
