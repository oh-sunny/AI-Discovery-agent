import { mockCoach, scopeRedirect } from '../mock-coach.js';
import { checkCoachInput, coachInstructions, type CoachInput } from './coach.js';
import { AiProviderError } from './errors.js';
import { createGeminiTransport, readGeminiChat, readGeminiReport } from './gemini.js';
import { createTransport, readChat, readReport, requestScope } from './openrouter.js';
import { prepareReport, reportInstructions, reportJsonSchema, validateReport, type AiReport, type ReportInput } from './report.js';

export { buildCoachInput, type CoachInput } from './coach.js';
export { AiProviderError } from './errors.js';
export type { AiReport, ReportInput } from './report.js';

interface RequestOptions {signal?:AbortSignal}
export interface AiProvider {
  readonly adapter:'mock'|'openrouter'|'gemini';
  streamChat(input:CoachInput,options?:RequestOptions):AsyncIterable<string>;
  generateReport(input:ReportInput,options?:RequestOptions):Promise<AiReport>;
}

function checkCancelled(signal?:AbortSignal) {
  if (signal?.aborted) throw new AiProviderError('AI_CANCELLED');
}

const mockProvider:AiProvider = {
  adapter:'mock',
  async *streamChat(input,{signal}={}) {
    checkCancelled(signal);
    const current=input.leftAnswers.find(a=>a.questionId===input.question.id);
    const work=input.leftAnswers.find(a=>a.questionId==='work' && a.mode==='answered' &&
      (a.questionRevision===a.currentQuestionRevision || a.confirmedRevision===a.currentQuestionRevision));
    yield mockCoach(input.question.id,input.userText,current?.text??'',{
      work:work?.text,unknown:current?.mode==='unknown',hint:input.question.hint,previous:input.history.at(-1)?.response
    });
  },
  async generateReport(input,{signal}={}) {
    checkCancelled(signal);
    prepareReport(input);
    return {findings:[],quotes:[],unknowns:['로컬 모의 모드입니다. AI 해석은 생성되지 않았습니다.']};
  }
};

function integer(value:string|undefined,fallback:number,min:number,max:number) {
  if (!value?.trim()) return fallback;
  const n=Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n<min || n>max) throw new AiProviderError('AI_CONFIG');
  return n;
}

export function createAiProvider(env:NodeJS.ProcessEnv=process.env,dependencies:{fetch?:typeof fetch}={}):AiProvider {
  const adapter=env.DISCOVERY_AI_PROVIDER?.trim() || 'mock';
  if (adapter==='mock') return mockProvider;
  if (env.DISCOVERY_AI_LIVE_APPROVED!=='true') throw new AiProviderError('AI_CONFIG');
  const timeout=integer(env.DISCOVERY_AI_TIMEOUT_MS,30_000,100,120_000);
  const rpm=integer(env.DISCOVERY_AI_REQUESTS_PER_MINUTE,10,1,120);
  if (adapter==='gemini') {
    const model=env.GEMINI_MODEL?.trim();
    // A literal model ID is required; aliases and paths can redirect unexpectedly.
    if (!model || !/^gemini-\d+(?:\.\d+)?-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(model) || model.length>100 ||
        model.endsWith('-latest') || model.includes('-preview')) throw new AiProviderError('AI_CONFIG');
    const apiKey=env.GEMINI_API_KEY?.trim();
    if (!apiKey || /\s/.test(apiKey)) throw new AiProviderError('AI_CONFIG');
    const request=createGeminiTransport({apiKey,model,rpm},dependencies.fetch??fetch);
    return {
      adapter:'gemini',
      async *streamChat(input,{signal}={}) {
        checkCancelled(signal);
        const data=checkCoachInput(input);
        const redirect=scopeRedirect(data.userText);
        if (redirect) {yield redirect;return;}
        const scope=requestScope(signal,timeout);
        try {
          const response=await request(coachInstructions,data,1536,scope.signal);
          yield* readGeminiChat(response,scope.signal);
          scope.signal.throwIfAborted();
        } catch(error) {throw scope.error(error);}
        finally {scope.close();}
      },
      async generateReport(input,{signal}={}) {
        checkCancelled(signal);
        const {data,sources}=prepareReport(input);
        if (!sources.size) return {findings:[],quotes:[],unknowns:['해석할 제출 원문이 없습니다.']};
        const scope=requestScope(signal,timeout);
        try {
          const response=await request(reportInstructions,data,4096,scope.signal,reportJsonSchema);
          const result=validateReport(await readGeminiReport(response,scope.signal),sources);
          scope.signal.throwIfAborted();
          return result;
        } catch(error) {throw scope.error(error);}
        finally {scope.close();}
      }
    };
  }
  if (adapter!=='openrouter') throw new AiProviderError('AI_CONFIG');
  const model=env.OPENROUTER_MODEL?.trim();
  // Require a named model. Search plugins, presets and automatic router aliases
  // would introduce data destinations outside this read-only contract.
  if (!model || !/^[\w-]+\/[\w-][\w.-]*(?::free)?$/.test(model) || model.length>160 ||
      /^(?:openrouter\/(?:auto|free|bodybuilder)|.*:online)$/i.test(model)) throw new AiProviderError('AI_CONFIG');
  const apiKey=env.OPENROUTER_API_KEY?.trim();
  if (!apiKey || /\s/.test(apiKey)) throw new AiProviderError('AI_CONFIG');
  const request=createTransport({apiKey,model,rpm},dependencies.fetch??fetch);

  return {
    adapter:'openrouter',
    async *streamChat(input,{signal}={}) {
      checkCancelled(signal);
      const data=checkCoachInput(input);
      const redirect=scopeRedirect(data.userText);
      if (redirect) {yield redirect;return;}
      const scope=requestScope(signal,timeout);
      try {
        const response=await request(coachInstructions,data,{stream:true,max_tokens:768},scope.signal);
        yield* readChat(response,scope.signal);
        scope.signal.throwIfAborted();
      } catch(error) {throw scope.error(error);}
      finally {scope.close();}
    },
    async generateReport(input,{signal}={}) {
      checkCancelled(signal);
      const {data,sources}=prepareReport(input);
      if (!sources.size) return {findings:[],quotes:[],unknowns:['해석할 제출 원문이 없습니다.']};
      const scope=requestScope(signal,timeout);
      try {
        const response=await request(reportInstructions,data,{
          stream:false,max_tokens:4096,
          response_format:{type:'json_schema',json_schema:{name:'discovery_report',strict:true,schema:reportJsonSchema}}
        },scope.signal);
        const result=validateReport(await readReport(response,scope.signal),sources);
        scope.signal.throwIfAborted();
        return result;
      } catch(error) {throw scope.error(error);}
      finally {scope.close();}
    }
  };
}
