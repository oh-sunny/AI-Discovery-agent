import type { ApiError, ChatMessage, Qid } from '../shared/contracts';

export class RequestError extends Error {
  constructor(message: string, public code: string, public status: number, public currentVersion?: number) { super(message); }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) });
  let data: unknown;
  try { data = await response.json(); } catch { throw new RequestError('서버 응답을 읽지 못했습니다.', 'BAD_RESPONSE', response.status); }
  if (!response.ok) {
    const error = data as ApiError;
    throw new RequestError(error.error || '요청을 처리하지 못했습니다.', error.code || 'ERROR', response.status, error.currentVersion);
  }
  return data as T;
}

export function errorText(error: unknown): string { return error instanceof Error ? error.message : '요청을 처리하지 못했습니다.'; }

export interface ChatRequest { requestId:string; questionId:Qid; questionRevision:number; answerSnapshot:string; draftVersion:number; text:string }
export async function streamChat(request:ChatRequest, options:{signal?:AbortSignal;onDelta?:(text:string)=>void}={}):Promise<ChatMessage> {
  const response=await fetch('/api/participant/chat/stream',{method:'POST',credentials:'same-origin',signal:options.signal,headers:{'Content-Type':'application/json','Accept':'text/event-stream'},body:JSON.stringify(request)});
  if(!response.ok){
    let body:Partial<ApiError>={};try{body=await response.json();}catch{/* generic safe failure */}
    throw new RequestError(body.error??'도움 요청을 처리하지 못했습니다.',body.code??'CHAT_FAILED',response.status);
  }
  if(!response.body)throw new RequestError('도움 응답 연결이 끊겼습니다.','STREAM_INTERRUPTED',502);
  const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';let done:ChatMessage|undefined;
  try{
    while(true){
      const chunk=await reader.read();buffer+=decoder.decode(chunk.value,{stream:!chunk.done}).replace(/\r\n/g,'\n');
      let boundary:number;
      while((boundary=buffer.indexOf('\n\n'))>=0){
        const frame=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);
        const event=frame.split('\n').find(line=>line.startsWith('event:'))?.slice(6).trim();
        const data=frame.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
        if(!data)continue;
        const parsed=JSON.parse(data);
        if(event==='delta'&&typeof parsed.text==='string')options.onDelta?.(parsed.text);
        if(event==='error')throw new RequestError(parsed.error??'도움 응답을 완료하지 못했습니다.',parsed.code??'CHAT_FAILED',502);
        if(event==='done')done=parsed as ChatMessage;
      }
      if(chunk.done)break;
    }
  }finally{reader.releaseLock();}
  if(!done)throw new RequestError('도움 응답이 중단되었습니다. 다시 요청해 주세요.','STREAM_INTERRUPTED',502);
  return done;
}
