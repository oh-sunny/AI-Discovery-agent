import express, { type NextFunction, type Request, type Response } from 'express';
import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z, ZodError } from 'zod';
import { demoFixture } from '../seed/fixture.js';
import { b2bAutomationFixture } from '../seed/b2b-automation-demo.js';
import type { ChatMessage, DemoAccess, DemoFixture, Draft, Participant, Question, RosterRow, Submission, Training } from '../shared/contracts.js';
import { addTrainingFixture, insertParticipant, hash, openDatabase, readPayload, rows, seedDatabase, submissionHash, transaction } from './db.js';
import { computeStats, pendingChanges } from './stats.js';
import { DISCOVERY_QUESTIONS, hasCoreResponse } from '../shared/contracts.js';
import { mountImports } from './imports.js';
import { createAiProvider, buildCoachInput, AiProviderError, type AiProvider } from './ai/index.js';
import { mountReports } from './reports.js';

class ApiFailure extends Error {
  constructor(public status:number,public code:string,message:string,public extra:Record<string,unknown>={}) { super(message); }
}
interface Session { role:'participant'|'admin';participant_id:string|null;admin_id?:string|null;expires_at:number }
interface Options {aiProvider?:AiProvider;dbPath:string;fixture?:DemoFixture;now?:()=>number;recommendedTrainingId?:string;includeB2BDemo?:boolean;developmentAccess?:boolean;admins?:{id:string;code:string;trainingIds:string[]}[]}
const qid=z.enum(['work','flow','friction','goal','readiness']);
const short=z.string().trim().max(500);
const text=z.string().max(20_000);
const answerSchema=z.object({text,mode:z.enum(['answered','unknown','skipped','unanswered']),questionRevision:z.number().int().min(1),confirmedRevision:z.number().int().min(1).optional(),selections:z.array(short).max(30).optional()}).strict();
const answerSet=z.object({work:answerSchema.optional(),flow:answerSchema.optional(),friction:answerSchema.optional(),goal:answerSchema.optional(),readiness:answerSchema.optional()}).strict();
const draftSchema=z.object({expectedVersion:z.number().int().min(0),answers:answerSet,step:z.union([qid,z.literal('review')]),chatDraft:text,profile:z.object({frequency:short,motivations:z.array(short).max(30),profileVersion:z.literal(2).optional(),frequencyVersion:z.literal('weekly-days-v2').optional(),legacyFrequency:short.optional(),motivationText:z.string().max(300).optional()}).strict().optional(),profileStep:z.enum(['frequency','motivation','done']).optional()}).strict();
const questionSchema=z.object({id:qid,title:z.string().trim().min(1).max(500),hint:z.string().max(5000),revision:z.number().int().positive(),semanticRevision:z.number().int().positive(),changeReason:short.optional(),previousTitle:short.optional()}).strict();
const phoneLast4=z.string().regex(/^\d{4}$/);
const participantLogin=z.object({code:z.string().regex(/^\d{6}$/),name:short.min(1),phoneLast4}).strict();
const newTraining=z.object({title:short.min(1),company:short.min(1),schedule:short.optional(),summary:text.optional()}).strict();
const newParticipant=z.object({name:short.min(1),team:short.min(1),position:short.min(1),employeeId:short.min(1),company:short.min(1).optional(),phoneLast4,roleContext:short.optional(),frequency:short.optional(),motivations:z.array(short).max(30).optional()}).strict();
const trainingSettings=z.object({participantCopy:z.object({intro:z.string().trim().min(1).max(2000),transition:z.string().trim().min(1).max(2000),completion:z.string().trim().min(1).max(2000)}).strict(),schedule:short,title:short.min(1),company:short.min(1),summary:text,category:short,objectives:text,currentState:text,audience:text,scope:text,fixedConditions:text,adjustableConditions:text,environment:text,assumptions:text,curriculum:z.array(z.object({title:short.min(1),minutes:z.number().int().min(0).max(1440),activity:text,output:text}).strict()).max(100),sources:z.array(z.object({title:short,url:z.url().refine(value=>/^https?:\/\//.test(value),'http(s) 주소만 허용합니다.')}).strict()).max(100),deadline:z.iso.datetime({offset:true}),closed:z.boolean()}).partial().strict();

export function createApp(options:Options) {
  const now=options.now??Date.now;
  const aiProvider=options.aiProvider??createAiProvider({});
  const developmentAccess=options.developmentAccess===true && process.env.NODE_ENV!=='production';
  const sessionTable=developmentAccess?'sessions':'secure_sessions';
  const db=openDatabase(options.dbPath);
  seedDatabase(db,options.fixture??demoFixture,now());
  if(options.includeB2BDemo)addTrainingFixture(db,b2bAutomationFixture,now());
  const app=express();
  app.disable('x-powered-by');
  app.use(express.json({limit:'256kb'}));
  app.use('/api',(req,res,next)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    const address=req.socket.remoteAddress;
    if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address??'')) return next(new ApiFailure(403,'LOCAL_ONLY','이 데모는 현재 PC에서만 사용할 수 있습니다.'));
    const host=req.hostname;
    if(!['localhost','127.0.0.1','::1','[::1]'].includes(host)) return next(new ApiFailure(403,'LOCAL_ONLY','로컬 주소로 접속해 주세요.'));
    const origin=req.get('origin');
    if(origin) {
      try { if(new URL(origin).host!==req.get('host')) return next(new ApiFailure(403,'ORIGIN_DENIED','동일한 로컬 앱에서 요청해 주세요.')); }
      catch { return next(new ApiFailure(403,'ORIGIN_DENIED','허용되지 않은 요청입니다.')); }
    }
    next();
  });
  const fail=(status:number,code:string,message:string,extra?:Record<string,unknown>):never=>{throw new ApiFailure(status,code,message,extra);};
  const displayTraining=(t:Training):Training=>({...t,questions:currentQuestions(t),draftQuestions:t.draftQuestions.map(q=>isDefaultQuestion(t,q)?{...q,...DISCOVERY_QUESTIONS[q.id]}:q)});
  const training=(id:string):Training=>displayTraining(readPayload<Training>(db,'trainings',id)??fail(404,'NOT_FOUND','교육을 찾을 수 없습니다.'));
  const participant=(id:string):Participant=>readPayload<Participant>(db,'participants',id)??fail(404,'NOT_FOUND','참가자를 찾을 수 없습니다.');
  const draft=(id:string):Draft=>readPayload<Draft>(db,'drafts',id)??fail(404,'NOT_FOUND','초안을 찾을 수 없습니다.');
  const submissions=(id:string):Submission[]=>rows(db,'SELECT payload FROM submissions WHERE participant_id=? ORDER BY version',id);
  const session=(res:Response):Session=>res.locals.session;
  const canManage=(res:Response,id:string):boolean=>developmentAccess||Boolean(options.admins?.find(a=>a.id===session(res).admin_id)?.trainingIds.includes(id))||Boolean(db.prepare('SELECT 1 FROM admin_training_access WHERE admin_id=? AND training_id=?').get(session(res).admin_id??'',id));
  const oldDefaults:Partial<Record<Question['id'],Pick<Question,'title'|'hint'>>>={
    work:{title:'이번 업무자동화 교육에서 다뤄보고 싶은 반복 업무 하나를 선택해 적어 주세요.',hint:'자주 반복하거나 손이 많이 가는 업무 한 가지를 골라 주세요.'},
    flow:{title:'선택한 업무는 지금 어떤 순서로 처리하고 계신가요?',hint:'평소 처리하는 흐름을 한 칸에 편하게 이어 적어 주세요. 어떤 자료를 받아 무엇을 정리하고 전달하는지 떠올려 보세요.'},
    friction:{title:'이 흐름에서 가장 반복적이거나 시간이 오래 걸리는 지점은 어디인가요?',hint:'매번 옮겨 적거나, 다시 확인하고 기다리느라 번거로운 구간을 알려 주세요.'},
    goal:{title:'이 업무가 자동화된다면 어떤 모습으로 달라지면 좋을까요?',hint:'특정 도구 이름보다 줄어들 작업이나 달라졌으면 하는 결과를 적어 주세요.'}
  };
  const isDefaultQuestion=(t:Training,q:Question)=>q.revision===1 && (
    (t.fixture && q.title===oldDefaults[q.id]?.title && q.hint===oldDefaults[q.id]?.hint) ||
    (t.fixture && [demoFixture,b2bAutomationFixture].some(f=>f.training.id===t.id && f.training.questions.some(original=>original.id===q.id && original.title===q.title && original.hint===q.hint)))
  );
  const currentQuestions=(t:Training)=>t.questions.map(q=>isDefaultQuestion(t,q)?{...q,...DISCOVERY_QUESTIONS[q.id]}:q);
  const salt=String(db.prepare('SELECT value FROM auth_salt WHERE id=1').get()!.value);
  const digest=(...parts:string[])=>createHmac('sha256',salt).update(JSON.stringify(parts)).digest('hex');
  const identityReady=(pid:string)=>Boolean(db.prepare('SELECT 1 FROM participant_identity WHERE participant_id=?').get(pid));
  const issueCode=(pid:string,last4?:string)=>{
    if(last4) db.prepare('INSERT INTO participant_identity VALUES(?,?) ON CONFLICT(participant_id) DO UPDATE SET phone_digest=excluded.phone_digest').run(pid,digest('phone',pid,last4));
    else if(!identityReady(pid)) return fail(422,'IDENTITY_REQUIRED','본인 확인에 사용할 휴대전화 뒷자리 네 자리를 입력해 주세요.');
    for(let attempt=0;attempt<100;attempt++){
      const code=randomInt(1_000_000).toString().padStart(6,'0');
      const key=digest('code',code);
      if(db.prepare('SELECT 1 FROM secure_access_codes WHERE code_hash=?').get(key))continue;
      db.prepare('DELETE FROM secure_access_codes WHERE participant_id=?').run(pid);
      db.prepare('DELETE FROM secure_sessions WHERE participant_id=?').run(pid);
      db.prepare('DELETE FROM sessions WHERE participant_id=?').run(pid);
      db.prepare('INSERT INTO secure_access_codes VALUES(?,?)').run(key,pid);
      return code;
    }
    return fail(503,'CODE_UNAVAILABLE','새 코드를 발급하지 못했습니다. 다시 시도해 주세요.');
  };
  const subject=(res:Response):Participant=>participant(session(res).participant_id!);
  const readOnly=(value:Training)=>value.closed||!value.published||now()>=Date.parse(value.deadline);
  const assertWritable=(value:Training)=>{if(readOnly(value)) fail(423,'READ_ONLY','마감되었거나 아직 공개되지 않은 교육입니다. 기존 기록만 확인할 수 있습니다.');};
  const persistTraining=(value:Training)=>db.prepare('UPDATE trainings SET payload=? WHERE id=?').run(JSON.stringify(value),value.id);
  const versionCheck=(value:Draft,expected:number)=>{if(value.version!==expected) fail(409,'VERSION_CONFLICT','다른 탭에서 변경된 내용이 있습니다. 최신 내용을 불러와 주세요.',{currentVersion:value.version});};
  function requireRole(role?:Session['role']) {
    return (req:Request,res:Response,next:NextFunction)=>{
      const token=req.headers.cookie?.split(';').map(value=>value.trim()).find(value=>value.startsWith('discovery_session='))?.slice('discovery_session='.length);
      // Old production participant sessions predate identity verification. Preserve old admin sessions only.
      const lookup=token && (db.prepare(`SELECT * FROM ${sessionTable} WHERE token_hash=?`).get(hash('verified:'+token))
        ?? db.prepare(`SELECT * FROM ${sessionTable} WHERE token_hash=? AND role='admin'`).get(hash(token)));
      const found=lookup as Session|undefined;
      if(!found||found.expires_at<=now()) return next(new ApiFailure(401,'UNAUTHORIZED','접속 코드로 로그인해 주세요.'));
      if(role&&found.role!==role) return next(new ApiFailure(403,'FORBIDDEN','이 화면에 접근할 권한이 없습니다.'));
      res.locals.session=found;
      if(found.role==='participant') {
        const own=participant(found.participant_id!);
        for(const source of [req.body,req.query]) if(source && typeof source==='object') {
          if(('participantId' in source && source.participantId!==own.id)||('trainingId' in source && source.trainingId!==own.trainingId)||('employeeId' in source && source.employeeId!==own.employeeId)) return next(new ApiFailure(403,'IDENTITY_MISMATCH','다른 참가자나 교육의 자료에 접근할 수 없습니다.'));
        }
      }
      next();
    };
  }
  app.get('/api/health',(_req,res)=>res.json({ok:true}));
  const orderedTrainings=()=>rows<Training>(db,'SELECT payload FROM trainings ORDER BY rowid').map(displayTraining).sort((a,b)=>Number(b.id===options.recommendedTrainingId)-Number(a.id===options.recommendedTrainingId));
  app.use('/api/demo',(_req,_res,next)=>developmentAccess?next():next(new ApiFailure(404,'NOT_FOUND','요청한 API를 찾을 수 없습니다.')));
  app.get('/api/demo/trainings',(_req,res)=>res.json(orderedTrainings().filter(t=>t.fixture).map(t=>({id:t.id,title:t.title,company:t.company,recommended:t.id===options.recommendedTrainingId}))));
  app.get('/api/demo',(req,res)=>{
    const requested=z.string().optional().parse(req.query.trainingId);
    const first=requested?training(requested):orderedTrainings()[0];
    const demoPeople=db.prepare('SELECT d.code,d.scenario,p.payload FROM demo_codes d JOIN participants p ON p.id=d.participant_id WHERE p.training_id=? ORDER BY p.rowid').all(first.id);
    const value:DemoAccess={trainingId:first.id,trainingTitle:first.title,company:first.company,adminCode:String(db.prepare("SELECT code FROM demo_codes WHERE role='admin' LIMIT 1").get()!.code),participants:demoPeople.map(row=>{const p:Participant=JSON.parse(String(row.payload));return {id:p.id,name:p.name,employeeId:p.employeeId,team:p.team,position:p.position,code:String(row.code),scenario:String(row.scenario)};}),localOnly:true};
    value.adminScope='local-demo-all-trainings';
    value.recommendedParticipantId=value.participants[0]?.id;
    res.json(value);
  });
  const attempts=new Map<string,{count:number;since:number}>();
  for(const role of ['participant','admin'] as const) app.post(`/api/auth/${role}`,(req,res)=>{
    const key=role+':'+(req.socket.remoteAddress??'local');
    const previous=attempts.get(key);
    const active=previous && now()-previous.since<600_000 ? previous : undefined;
    if(active && active.count>=30) fail(429,'TOO_MANY_ATTEMPTS','확인 요청이 많습니다. 10분 뒤 다시 시도해 주세요.');
    const credential=typeof req.body?.code==='string'?req.body.code.trim():'';
    let found:{role:Session['role'];participant_id:string|null;admin_id?:string}|undefined;
    if(developmentAccess && /^DEMO-[0-9A-F]{24}$/.test(credential)) {
      found=db.prepare('SELECT role,participant_id FROM access_codes a WHERE code_hash=? AND role=? AND NOT EXISTS(SELECT 1 FROM participant_identity i WHERE i.participant_id=a.participant_id)').get(hash(credential),role) as typeof found;
    } else if(role==='participant') {
      const input=participantLogin.safeParse(req.body);
      if(input.success) {
        const row=db.prepare(`SELECT p.id,p.payload,t.payload AS education,i.phone_digest FROM secure_access_codes c
          JOIN participants p ON p.id=c.participant_id JOIN trainings t ON t.id=p.training_id
          JOIN participant_identity i ON i.participant_id=p.id WHERE c.code_hash=?`).get(digest('code',input.data.code));
        if(row) {
          const person=JSON.parse(String(row.payload)) as Participant;
          const education=JSON.parse(String(row.education)) as Training;
          if(person.id===row.id && person.trainingId===education.id && person.company===education.company && person.name===input.data.name &&
            timingSafeEqual(Buffer.from(String(row.phone_digest),'hex'),Buffer.from(digest('phone',person.id,input.data.phoneLast4),'hex'))) found={role,participant_id:person.id};
        }
      }
    } else if(!developmentAccess && z.object({code:z.string().min(1).max(150)}).strict().safeParse(req.body).success) {
      const admin=options.admins?.find(a=>hash(a.code)===hash(credential));
      if(admin && !db.prepare('SELECT 1 FROM demo_codes WHERE code=?').get(credential))found={role,participant_id:null,admin_id:admin.id};
    }
    if(!found) {
      attempts.set(key,{count:(active?.count??0)+1,since:active?.since??now()});
      return fail(401,'INVALID_CODE',role==='participant'?'입력한 참가 정보를 확인해 주세요.':'관리자 접속 코드를 확인해 주세요.');
    }
    const token=randomBytes(32).toString('hex');
    if(developmentAccess)db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(hash('verified:'+token),role,found!.participant_id,now()+8*60*60*1000);
    else db.prepare('INSERT INTO secure_sessions VALUES(?,?,?,?,?)').run(hash('verified:'+token),role,found!.participant_id,found!.admin_id??null,now()+8*60*60*1000);
    res.cookie('discovery_session',token,{httpOnly:true,sameSite:'strict',path:'/',maxAge:8*60*60*1000});
    res.json({role});
  });
  app.get('/api/auth/me',requireRole(),(_req,res)=>res.json({role:session(res).role,...(session(res).participant_id?{participantId:session(res).participant_id}:{scope:developmentAccess?'local-demo-all-trainings':'assigned-trainings'})}));
  app.post('/api/auth/logout',(req,res)=>{
    const token=req.headers.cookie?.split(';').map(value=>value.trim()).find(value=>value.startsWith('discovery_session='))?.slice('discovery_session='.length);
    if(token) db.prepare(`DELETE FROM ${sessionTable} WHERE token_hash IN (?,?)`).run(hash(token),hash('verified:'+token));
    res.clearCookie('discovery_session',{httpOnly:true,sameSite:'strict',path:'/'}).json({ok:true});
  });
  app.use('/api/participant',requireRole('participant'));
  app.get('/api/participant/state',(_req,res)=>{
    const p=subject(res),t=training(p.trainingId),d=draft(p.id);
    // Unpublished question drafts are an administrator workspace, never participant data.
    const visibleTraining={...t,questions:currentQuestions(t),draftQuestions:structuredClone(currentQuestions(t))};
    res.json({chatAdapter:aiProvider.adapter,participant:p,training:visibleTraining,draft:d,submissions:submissions(p.id),messages:rows<ChatMessage>(db,'SELECT payload FROM chats WHERE participant_id=? ORDER BY rowid',p.id),serverTime:new Date(now()).toISOString(),readOnly:readOnly(t),pendingChanges:pendingChanges(d,t.questions)});
  });
  app.put('/api/participant/draft',(req,res)=>{
    const input=draftSchema.parse(req.body),p=subject(res);
    const saved=transaction(db,()=>{
      const t=training(p.trainingId),d=draft(p.id);assertWritable(t);versionCheck(d,input.expectedVersion);
      for(const q of t.questions) {
        const answer=input.answers[q.id]; if(!answer) continue;
        if(answer.questionRevision>q.revision || (answer.confirmedRevision??0)>q.revision) fail(400,'INVALID_REVISION','존재하지 않는 질문 버전입니다.');
        if(answer.confirmedRevision && answer.confirmedRevision!==q.revision && answer.confirmedRevision!==q.semanticRevision && answer.confirmedRevision!==d.answers[q.id]?.confirmedRevision) fail(400,'INVALID_REVISION','현재 질문 버전을 확인해 주세요.');
        const prior=d.answers[q.id];
        if(answer.questionRevision<q.semanticRevision && prior && (answer.text!==prior.text||answer.mode!==prior.mode||JSON.stringify(answer.selections??[])!==JSON.stringify(prior.selections??[])) && answer.confirmedRevision!==q.revision) fail(409,'QUESTION_CHANGED','질문이 변경되었습니다. 현재 질문을 확인한 뒤 수정해 주세요.');
      }
      const result:Draft={version:d.version+1,answers:input.answers,step:input.step,chatDraft:input.chatDraft,updatedAt:new Date(now()).toISOString(),...((input.profile??d.profile)?{profile:input.profile??d.profile}:{}),...((input.profileStep??d.profileStep)?{profileStep:input.profileStep??d.profileStep}:{}),...(d.previousAnswers?{previousAnswers:d.previousAnswers}:{})};
      db.prepare('UPDATE drafts SET version=?,payload=? WHERE participant_id=? AND version=?').run(result.version,JSON.stringify(result),p.id,d.version);
      return result;
    }); res.json(saved);
  });
  app.post('/api/participant/submit',(req,res)=>{
    const input=z.object({expectedVersion:z.number().int().min(0),idempotencyKey:z.string().min(8).max(150)}).strict().parse(req.body),p=subject(res);
    const value=transaction(db,()=>{
      const requestHash=hash(JSON.stringify(input));
      const accepted=db.prepare('SELECT request_hash,submission_id FROM submission_requests WHERE participant_id=? AND request_key=?').get(p.id,input.idempotencyKey);
      if(accepted) {
        if(accepted.request_hash!==requestHash) fail(409,'IDEMPOTENCY_CONFLICT','같은 요청 키를 다른 제출에 사용할 수 없습니다.');
        return JSON.parse(String(db.prepare('SELECT payload FROM submissions WHERE id=?').get(String(accepted.submission_id))!.payload)) as Submission;
      }
      const t=training(p.trainingId),d=draft(p.id); assertWritable(t);versionCheck(d,input.expectedVersion);
      // Navigation and draft saves stay free; final submission needs content or explicit core deferral.
      if(!hasCoreResponse(d.answers))fail(422,'EMPTY_SUBMISSION','반복 업무·업무 흐름·불편 지점·기대 변화 중 한 가지를 답하거나 기대 변화에 유보를 선택해 주세요.');
      const normalized=Object.fromEntries(t.questions.filter(q=>d.answers[q.id]).map(q=>[q.id,d.answers[q.id]]));
      const profile=d.profile??{frequency:p.frequency,motivations:p.motivations};
      const contentHash=submissionHash({answers:normalized,questionVersion:t.questionVersion,profile});
      const latest=db.prepare('SELECT payload,content_hash FROM submissions WHERE participant_id=? ORDER BY version DESC LIMIT 1').get(p.id);
      let submission:Submission;
      if(latest&&(latest.content_hash===contentHash||submissionHash(JSON.parse(String(latest.payload)) as Submission)===contentHash)) submission=JSON.parse(String(latest.payload));
      else {
        const latestVersion=latest?(JSON.parse(String(latest.payload)) as Submission).version:0;
        submission={id:randomUUID(),version:latestVersion+1,submittedAt:new Date(now()).toISOString(),answers:structuredClone(normalized),questions:structuredClone(currentQuestions(t)),questionVersion:t.questionVersion,profile,fixture:p.fixture};
        db.prepare('INSERT INTO submissions VALUES(?,?,?,?,?)').run(submission.id,p.id,submission.version,contentHash,JSON.stringify(submission));
        db.prepare('INSERT INTO events VALUES(?,?,?,?,?)').run(randomUUID(),p.id,'submit',null,submission.submittedAt);
      }
      db.prepare('INSERT INTO submission_requests VALUES(?,?,?,?)').run(p.id,input.idempotencyKey,requestHash,submission.id);
      return submission;
    });res.json(value);
  });
  const chatSchema=z.object({requestId:z.string().min(8).max(150),questionId:qid,questionRevision:z.number().int().positive(),answerSnapshot:text,draftVersion:z.number().int().min(0),text:z.string().trim().min(1).max(6000)}).strict();
  const activeChats=new Set<string>();
  const chatHandler=(stream:boolean)=>async(req:Request,res:Response,next:NextFunction)=>{
    const controller=new AbortController();let activeKey='';
    const abort=()=>{if(!res.writableEnded)controller.abort();};
    req.on('aborted',abort);res.on('close',abort);
    const emit=(event:string,data:unknown)=>res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    try{
      const input=chatSchema.parse(req.body),p=subject(res),requestHash=hash(JSON.stringify(input));
      const previous=db.prepare('SELECT request_hash,payload FROM chats WHERE participant_id=? AND request_id=?').get(p.id,input.requestId);
      if(previous){
        if(previous.request_hash!==requestHash)fail(409,'IDEMPOTENCY_CONFLICT','같은 요청 키에 다른 대화를 보낼 수 없습니다.');
        const result=JSON.parse(String(previous.payload));
        if(stream){res.setHeader('Content-Type','text/event-stream');emit('done',result);res.end();}else res.json(result);
        return;
      }
      const key=p.id+':'+input.requestId;
      if(activeChats.has(key))fail(409,'CHAT_IN_PROGRESS','같은 도움 요청을 처리하고 있습니다.');
      const t=training(p.trainingId),d=draft(p.id);assertWritable(t);
      const q=t.questions.find(item=>item.id===input.questionId);
      if(!q||q.revision!==input.questionRevision||d.version!==input.draftVersion||(d.answers[input.questionId]?.text??'')!==input.answerSnapshot) fail(409,'CHAT_CONTEXT_CHANGED','질문 또는 답변이 변경되었습니다. 저장 상태를 확인한 뒤 다시 보내 주세요.');
      const history=rows<ChatMessage>(db,'SELECT payload FROM chats WHERE participant_id=? ORDER BY rowid',p.id);
      const context=buildCoachInput(t,q!,d.answers,history,input.text,input.answerSnapshot,d.version);
      activeChats.add(key);activeKey=key;
      if(stream){res.setHeader('Content-Type','text/event-stream');res.setHeader('X-Accel-Buffering','no');res.flushHeaders();}
      let response='';
      for await(const delta of aiProvider.streamChat(context,{signal:controller.signal})){
        if(controller.signal.aborted)throw new Error('cancelled');
        response+=delta;if(stream)emit('delta',{text:delta});
      }
      if(controller.signal.aborted)return;
      if(!response.trim())fail(502,'EMPTY_AI_RESPONSE','도움 응답이 비어 있습니다. 다시 요청해 주세요.');
      const result:ChatMessage={id:randomUUID(),requestId:input.requestId,questionId:input.questionId,questionRevision:input.questionRevision,answerSnapshot:input.answerSnapshot,draftVersion:input.draftVersion,userText:input.text,response,createdAt:new Date(now()).toISOString(),adapter:aiProvider.adapter};
      transaction(db,()=>{
        db.prepare('INSERT INTO chats VALUES(?,?,?,?)').run(p.id,input.requestId,requestHash,JSON.stringify(result));
        db.prepare('INSERT INTO events VALUES(?,?,?,?,?)').run(randomUUID(),p.id,'help',input.questionId,new Date(now()).toISOString());
      });
      if(stream){emit('done',result);res.end();}else res.json(result);
    }catch(error){
      if(controller.signal.aborted)return;
      const safe=error instanceof AiProviderError?{error:error.message,code:error.code}:error instanceof ApiFailure?{error:error.message,code:error.code}:{error:'도움 응답을 완료하지 못했습니다. 다시 요청해 주세요.',code:'CHAT_FAILED'};
      if(res.headersSent){emit('error',safe);res.end();}
      else if(error instanceof AiProviderError)res.status(error.status).json(safe);
      else next(error);
    }finally{if(activeKey)activeChats.delete(activeKey);req.off('aborted',abort);res.off('close',abort);}
  };
  app.post('/api/participant/chat',chatHandler(false));
  app.post('/api/participant/chat/stream',chatHandler(true));
  app.post('/api/participant/events',(req,res)=>{
    const input=z.object({type:z.enum(['navigate','pause','resume']),questionId:qid.optional()}).strict().parse(req.body),p=subject(res);
    assertWritable(training(p.trainingId));
    db.prepare('INSERT INTO events VALUES(?,?,?,?,?)').run(randomUUID(),p.id,input.type,input.questionId??null,new Date(now()).toISOString());res.json({ok:true});
  });
  app.use('/api/admin',requireRole('admin'));
  app.use('/api/admin/trainings/:id',(req,res,next)=>canManage(res,String(req.params.id))?next():next(new ApiFailure(403,'TRAINING_FORBIDDEN','이 교육을 관리할 권한이 없습니다.')));
  app.get('/api/admin/trainings',(_req,res)=>res.json(orderedTrainings().filter(t=>canManage(res,t.id))));
  const registerTraining=(res:Response,input:z.infer<typeof newTraining>)=>{
    const template=options.fixture??demoFixture;
    const result:Training={id:randomUUID(),title:input.title,company:input.company,schedule:input.schedule??'',summary:input.summary??'',
      category:'',objectives:'',currentState:'',audience:'',scope:'',fixedConditions:'',adjustableConditions:'',environment:'',assumptions:'',curriculum:[],sources:[],
      deadline:new Date(now()+7*86_400_000).toISOString(),closed:false,published:false,questionVersion:0,questions:[],
      draftQuestions:template.training.questions.map(q=>({id:q.id,...DISCOVERY_QUESTIONS[q.id],revision:1,semanticRevision:1})),fixture:false};
    db.prepare('INSERT INTO trainings VALUES(?,?)').run(result.id,JSON.stringify(result));
    if(!developmentAccess) db.prepare('INSERT INTO admin_training_access VALUES(?,?)').run(session(res).admin_id!,result.id);
    return result;
  };
  const registerParticipant=(t:Training,input:z.infer<typeof newParticipant>)=>{
    if(input.company!==undefined && input.company!==t.company)fail(422,'COMPANY_MISMATCH','대상자의 회사가 선택한 교육의 회사와 다릅니다.');
    if(db.prepare('SELECT id FROM participants WHERE training_id=? AND employee_id=?').get(t.id,input.employeeId)) fail(409,'DUPLICATE_EMPLOYEE','이 교육에 같은 사번이 이미 등록되어 있습니다.');
    const p:Participant={id:randomUUID(),trainingId:t.id,employeeId:input.employeeId,name:input.name,company:t.company,team:input.team,position:input.position,roleContext:input.roleContext??'',frequency:input.frequency??'',motivations:input.motivations??[],fixture:false};
    insertParticipant(db,p,now());
    return {participant:p,code:issueCode(p.id,input.phoneLast4)};
  };
  mountImports(app,{db,now,training,owner:res=>session(res).admin_id??'local-demo-admin',registerTraining,registerParticipant,fail});
  app.post('/api/admin/trainings',(req,res)=>{
    const input=newTraining.parse(req.body);
    res.status(201).json(transaction(db,()=>registerTraining(res,input)));
  });
  app.get('/api/admin/trainings/:id',(req,res)=>{
    const t=training(String(req.params.id));
    const people=rows<Participant>(db,'SELECT payload FROM participants WHERE training_id=? ORDER BY rowid',t.id);
    const histories=new Map(people.map(p=>[p.id,submissions(p.id)]));
    const drafts=new Map(people.map(p=>[p.id,draft(p.id)]));
    const roster:RosterRow[]=people.map(p=>{
      const history=histories.get(p.id)!,d=drafts.get(p.id)!;
      const lastSubmitted=history.filter(s=>hasCoreResponse(s.answers)).at(-1);
      const dirty=lastSubmitted && submissionHash({
        answers:d.answers,profile:d.profile??{frequency:p.frequency,motivations:p.motivations},
        questionVersion:lastSubmitted.questionVersion
      })!==submissionHash(lastSubmitted);
      return {...p,identityReady:identityReady(p.id),status:lastSubmitted?'제출완료':d.version>0?'작성중':'미시작',hasUnsubmittedChanges:Boolean(dirty),submissionCount:history.length,latestVersion:lastSubmitted?.version??null,lastActivity:d.version>0?d.updatedAt:lastSubmitted?.submittedAt??null};
    });
    res.json({educationPlanAvailable:t.id===b2bAutomationFixture.training.id,training:t,roster,stats:computeStats(people,histories,drafts,t.questions)});
  });
  app.get('/api/admin/trainings/:id/education-plan',(req,res)=>{
    const t=training(String(req.params.id));
    if(t.id!==b2bAutomationFixture.training.id)return fail(404,'NOT_FOUND','이 교육의 별도 기획안 파일은 없습니다.');
    res.download('education-plan.md','education-plan.md',{root:fileURLToPath(new URL('../../../01_docs/',import.meta.url))});
  });
  app.patch('/api/admin/trainings/:id',(req,res)=>{
    const input=trainingSettings.parse(req.body);
    const result=transaction(db,()=>{
      const t=training(String(req.params.id));
      if(input.company!==undefined && input.company!==t.company &&
        db.prepare('SELECT 1 FROM participants WHERE training_id=? LIMIT 1').get(t.id)){
        return fail(409,'TRAINING_COMPANY_LOCKED','대상자가 등록된 교육은 회사를 변경할 수 없습니다.');
      }
      Object.assign(t,input);
      persistTraining(t);
      return t;
    });
    res.json(result);
  });
  app.put('/api/admin/trainings/:id/questions',(req,res)=>{
    const input=z.object({questions:z.array(questionSchema).length(5)}).strict().parse(req.body);
    if(new Set(input.questions.map(q=>q.id)).size!==5) fail(400,'INVALID_QUESTIONS','다섯 질문의 ID는 중복될 수 없습니다.');
    const result=transaction(db,()=>{
      const t=training(String(req.params.id));
      t.draftQuestions=input.questions.map(q=>{const original=t.questions.find(prior=>prior.id===q.id);return {...q,revision:original?.revision??1,semanticRevision:original?.semanticRevision??1};});
      persistTraining(t);return t;
    });res.json(result);
  });
  app.post('/api/admin/trainings/:id/publish',(req,res)=>{
    const changeSchema=z.object({semantic:z.boolean(),reason:z.string().trim().min(1).max(500)}).strict();
    const changes=z.object({changes:z.object({work:changeSchema.optional(),flow:changeSchema.optional(),friction:changeSchema.optional(),goal:changeSchema.optional(),readiness:changeSchema.optional()}).strict()}).strict().parse(req.body).changes;
    const result=transaction(db,()=>{
      const t=training(String(req.params.id));
      if(t.draftQuestions.length!==5) fail(422,'INVALID_QUESTIONS','공개할 질문 다섯 개를 작성해 주세요.');
      let changed=!t.published;
      const published:Question[]=t.draftQuestions.map(next=>{
        const prior=t.questions.find(q=>q.id===next.id);
        if(!prior) return {...next,revision:1,semanticRevision:1};
        if(prior.title===next.title&&prior.hint===next.hint) return prior;
        const change=changes[next.id];
        if(!change) fail(422,'CHANGE_REASON_REQUIRED','변경된 질문마다 수정 유형과 이유를 입력해 주세요.');
        changed=true;const revision=prior.revision+1;
        return {...next,revision,semanticRevision:change!.semantic?revision:prior.semanticRevision,changeReason:change!.reason,previousTitle:prior.title};
      });
      const semanticChanges=published.filter(q=>{const prior=t.questions.find(p=>p.id===q.id);return prior && q.semanticRevision>prior.semanticRevision;});
      if(semanticChanges.length) {
        const people=rows<Participant>(db,'SELECT payload FROM participants WHERE training_id=?',t.id);
        for(const p of people) {
          const d=draft(p.id);
          let preserved=false;
          for(const q of semanticChanges) {
            const a=d.answers[q.id];if(!a)continue;
            const previous=t.questions.find(original=>original.id===q.id)!;
            d.previousAnswers??={};const history=d.previousAnswers[q.id]??=[];
            const originalTitle=history.find(entry=>entry.questionRevision===a.questionRevision)?.questionTitle??previous.title;
            if(!history.some(entry=>entry.questionRevision===a.questionRevision&&JSON.stringify(entry.answer)===JSON.stringify(a))) history.push({answer:structuredClone(a),questionTitle:originalTitle,questionRevision:a.questionRevision,preservedAt:new Date(now()).toISOString()});
            preserved=true;
          }
          if(preserved){d.version++;d.updatedAt=new Date(now()).toISOString();db.prepare('UPDATE drafts SET version=?,payload=? WHERE participant_id=?').run(d.version,JSON.stringify(d),p.id);}
        }
      }
      t.questions=published;t.draftQuestions=structuredClone(published);t.published=true;if(changed)t.questionVersion++;
      persistTraining(t);return t;
    });res.json(result);
  });
  app.post('/api/admin/trainings/:id/participants',(req,res)=>{
    const input=newParticipant.parse(req.body);
    res.status(201).json(transaction(db,()=>registerParticipant(training(String(req.params.id)),input)));
  });
  app.patch('/api/admin/trainings/:id/participants/:pid',(req,res)=>{
    const input=z.object({name:short.min(1).optional(),team:short.min(1).optional(),position:short.min(1).optional(),roleContext:short.optional(),phoneLast4:phoneLast4.optional()}).strict().refine(v=>Object.keys(v).length>0).parse(req.body);
    const value=transaction(db,()=>{
      const p=participant(String(req.params.pid));
      if(p.trainingId!==String(req.params.id))fail(404,'NOT_FOUND','해당 교육의 참가자가 아닙니다.');
      const {phoneLast4:phone,...fields}=input;
      const result={...p,...fields};
      db.prepare('UPDATE participants SET payload=? WHERE id=?').run(JSON.stringify(result),p.id);
      if(phone!==undefined) db.prepare('INSERT INTO participant_identity VALUES(?,?) ON CONFLICT(participant_id) DO UPDATE SET phone_digest=excluded.phone_digest').run(p.id,digest('phone',p.id,phone));
      // Identity edits require re-authentication; the access code and all responses remain unchanged.
      if(phone!==undefined||input.name!==undefined&&input.name!==p.name) {
        db.prepare('DELETE FROM secure_sessions WHERE participant_id=?').run(p.id);
        db.prepare('DELETE FROM sessions WHERE participant_id=?').run(p.id);
      }
      return result;
    });res.json(value);
  });
  app.post('/api/admin/trainings/:id/participants/:pid/code',(req,res)=>{
    const input=z.object({phoneLast4:phoneLast4.optional()}).strict().parse(req.body??{});
    const p=participant(String(req.params.pid));if(p.trainingId!==String(req.params.id))fail(404,'NOT_FOUND','해당 교육의 참가자가 아닙니다.');
    res.json({code:transaction(db,()=>issueCode(p.id,input.phoneLast4))});
  });
  app.get('/api/admin/trainings/:id/participants/:pid/submissions',(req,res)=>{
    const t=training(String(req.params.id)),p=participant(String(req.params.pid));
    if(p.trainingId!==t.id) fail(404,'NOT_FOUND','해당 교육의 참가자가 아닙니다.');
    res.json({participant:p,submissions:submissions(p.id)});
  });
  mountReports(app,{db,now,training,aiProvider,requireAdmin:requireRole('admin'),assertTrainingAccess:(res,id)=>{if(!canManage(res,id))fail(403,'TRAINING_FORBIDDEN','이 교육을 관리할 권한이 없습니다.');}});
  app.use('/api',(_req,res)=>res.status(404).json({error:'요청한 API를 찾을 수 없습니다.',code:'NOT_FOUND'}));
  app.use((error:unknown,_req:Request,res:Response,_next:NextFunction)=>{
    if(error instanceof ApiFailure) return res.status(error.status).json({error:error.message,code:error.code,...error.extra});
    if(error instanceof ZodError) return res.status(400).json({error:'입력값의 형식이나 필수 항목을 확인해 주세요.',code:'INVALID_INPUT'});
    if(typeof error==='object' && error && 'type' in error && error.type==='entity.too.large') return res.status(413).json({error:'업로드 용량 제한을 초과했습니다.',code:'TOO_LARGE'});
    if(error instanceof SyntaxError) return res.status(400).json({error:'올바른 JSON 요청이 아닙니다.',code:'INVALID_JSON'});
    console.error('Local discovery API: unhandled server error');
    return res.status(500).json({error:'로컬 저장 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.',code:'INTERNAL_ERROR'});
  });
  return {app,close:()=>db.close()};
}
