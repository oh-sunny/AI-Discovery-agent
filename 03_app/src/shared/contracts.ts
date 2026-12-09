export type Qid = 'work' | 'flow' | 'friction' | 'goal' | 'readiness';
// Reviewed with gemini-4-hydrogen; only default fixture v1 copy is presented this way.
export const DISCOVERY_QUESTIONS: Record<Qid,{title:string;hint:string}> = {
  work:{title:'이번 교육에서 바꿔 보고 싶은 업무는 무엇인가요?',hint:'자주 반복하거나 손이 많이 가는 일을 떠올려 보세요. 여러 업무를 선택하거나 직접 적어도 좋습니다.'},
  flow:{title:'적어 주신 업무는 평소 어떤 순서로 처리하시나요?',hint:'업무마다 순서가 다르면 나눠 적고, 겹치는 단계는 함께 적어 주세요. 어떤 자료를 받아 무엇을 정리하고 전달하는지 떠올려 보세요.'},
  friction:{title:'어떤 단계에서 같은 일을 반복하거나 시간이 오래 걸리나요?',hint:'매번 옮겨 적거나, 다시 확인하고 기다리느라 번거로운 구간을 알려 주세요.'},
  goal:{title:'말씀하신 일들이 어떻게 달라지면 좋을까요?',hint:'특정 도구 이름보다 줄어들 작업이나 달라졌으면 하는 결과를 적어 주세요.'},
  readiness:{title:'실제로 작게 시도해 보기 전에 미리 확인할 조건이 있나요?',hint:'자료 접근 범위, 권한, 함께 확인할 담당자 등 시도하기 전에 살펴볼 점을 적어 주세요.'}
};
export function hasCoreResponse(answers:Partial<Record<Qid,Answer>>):boolean {
  return (['work','flow','friction','goal'] as Qid[]).some(id=>{
    const a=answers[id]; return a?.mode==='unknown'||(a?.mode==='answered'&&Boolean(a.text.trim()||a.selections?.some(s=>s.trim())));
  });
}
export type AnswerMode = 'answered' | 'unknown' | 'skipped' | 'unanswered';
export interface Answer { text: string; mode: AnswerMode; questionRevision: number; confirmedRevision?: number; selections?: string[] }
export interface Question { id: Qid; title: string; hint: string; revision: number; semanticRevision: number; changeReason?: string; previousTitle?: string }
export interface CurriculumItem { title: string; minutes: number; activity: string; output: string }
export interface ParticipantCopy { intro:string; transition:string; completion:string }
export const DEFAULT_PARTICIPANT_COPY:ParticipantCopy={intro:"교육 안내를 확인한 뒤, 평소 업무에서 바꾸고 싶은 부분을 돌아봅니다. 아직 정하지 못한 내용은 비워 두거나 유보할 수 있습니다.",transition:"이제 평소 하시는 업무와 바꾸고 싶은 지점을 생각해 봅니다. 답은 본인의 말로 짧게 적어 주세요.",completion:"남겨 주신 내용은 담당자가 교육 준비에 참고합니다."};
export interface ParticipantProfile { frequency:string; motivations:string[]; profileVersion?:2; frequencyVersion?:'weekly-days-v2'; legacyFrequency?:string; motivationText?:string }
export interface Training { participantCopy?:ParticipantCopy; schedule?: string; collectProfile?: boolean; id: string; title: string; company: string; summary: string; category: string; objectives: string; currentState: string; audience: string; scope: string; fixedConditions: string; adjustableConditions: string; environment: string; assumptions: string; curriculum: CurriculumItem[]; sources: {title:string;url:string}[]; deadline: string; closed: boolean; published: boolean; questionVersion: number; questions: Question[]; draftQuestions: Question[]; fixture: boolean }
export interface Participant { id: string; trainingId: string; employeeId: string; name: string; company: string; team: string; position: string; roleContext: string; frequency: string; motivations: string[]; fixture: boolean }
export interface Draft { version: number; answers: Partial<Record<Qid, Answer>>; step: Qid | 'review'; chatDraft: string; updatedAt: string; profile?: ParticipantProfile; profileStep?: 'frequency'|'motivation'|'done'; previousAnswers?: Partial<Record<Qid,{answer:Answer;questionTitle:string;questionRevision:number;preservedAt:string}[]>> }
export interface Submission { id: string; version: number; submittedAt: string; answers: Partial<Record<Qid, Answer>>; questions: Question[]; questionVersion: number; profile: ParticipantProfile; fixture: boolean }
export interface ChatMessage { id: string; requestId: string; questionId: Qid; questionRevision: number; answerSnapshot: string; draftVersion: number; userText: string; response: string; createdAt: string; adapter: 'mock'|'openrouter'|'gemini' }
export interface ParticipantState { chatAdapter?:'mock'|'openrouter'|'gemini'; participant: Participant; training: Training; draft: Draft; submissions: Submission[]; messages: ChatMessage[]; serverTime: string; readOnly: boolean; pendingChanges: Qid[] }
export interface DemoParticipant { id: string; name: string; employeeId: string; team: string; position: string; code: string; scenario: string }
export interface DemoTraining { id:string;title:string;company:string;recommended:boolean }
export interface DemoAccess { trainingId: string; trainingTitle: string; company: string; adminCode: string; participants: DemoParticipant[]; localOnly: true; adminScope?:'local-demo-all-trainings'; recommendedParticipantId?:string }
export interface Distribution { denominator: number; missing: number; counts: Record<string, number>; note: string }
export interface Stats { registered: number; submitted: number; notSubmitted: number; drafts: number; work: Distribution; frequency: Distribution; motivations: Distribution; readiness: Distribution; questionVersions: Record<string,number> }
export interface RosterRow extends Participant { hasUnsubmittedChanges?:boolean; identityReady?: boolean; status: string; submissionCount: number; latestVersion: number | null; lastActivity: string | null }
export interface AdminDetail { educationPlanAvailable?:boolean; training: Training; roster: RosterRow[]; stats: Stats }
export interface FixtureParticipant extends Omit<Participant,'id'|'trainingId'> { scenario: string; draft?: Partial<Draft>; submissions?: {answers: Partial<Record<Qid,Answer>>; version: number}[] }
export interface DemoFixture { training: Training; participants: FixtureParticipant[] }
export interface ImportRow { row:number; values:Record<string,string> }
export interface ImportRowError { row:number; field:string; message:string }
export interface ImportPreview { token:string|null; totalRows:number; validRows:number; rows:ImportRow[]; errors:ImportRowError[] }
export interface ImportCommitResult { created:number; trainings:{id:string;title:string}[]; participants:{id:string;employeeId:string;name:string;code:string}[] }
export interface ApiError { error: string; code: string; currentVersion?: number }
/* HTTP contract (JSON except XLSX download/upload; failures {error,code}; no direct DB access from client):
GET /api/health -> {ok:true}; /api/demo is 404 by default; explicit developmentAccess tests only expose DemoAccess
POST /api/auth/participant {code,name,phoneLast4} /api/auth/admin {code} -> {role}; POST /api/auth/logout -> {ok:true}
GET /api/auth/me -> {role:'participant'|'admin',participantId?:string}; unauthorized=401, wrong role=403
GET /api/participant/state -> ParticipantState
PUT /api/participant/draft {expectedVersion,answers,step,chatDraft} -> Draft; optimistic 409 on stale version
POST /api/participant/submit {expectedVersion,idempotencyKey} -> Submission; immutable, same content no new version
POST /api/participant/chat {requestId,questionId,questionRevision,answerSnapshot,draftVersion,text} -> ChatMessage
POST /api/participant/events {type:'navigate'|'pause'|'resume',questionId?} -> {ok:true}; metadata only
GET /api/admin/trainings -> Training[] (only authenticated administrator assignments)
POST /api/admin/trainings {title,company,schedule?,summary?} -> Training
GET /api/admin/trainings/:id -> AdminDetail
PATCH /api/admin/trainings/:id (partial training settings excluding versions/IDs/questions) -> Training
PUT /api/admin/trainings/:id/questions {questions:Question[]} -> Training (draft only)
POST /api/admin/trainings/:id/publish {changes:{[qid]:{semantic:boolean,reason:string}}} -> Training
POST /api/admin/trainings/:id/participants {name,team,position,employeeId,phoneLast4,company?,roleContext?,frequency?,motivations?} -> {participant:Participant,code:string}
GET /api/admin/trainings/:id/participants/:pid/submissions -> {participant:Participant,submissions:Submission[]} (never drafts/chats)
POST /api/admin/trainings/:id/participants/:pid/code {phoneLast4?} -> {code} (rotate, hash only; invalidate old participant sessions)
Excel base /api/admin/import/trainings or /api/admin/trainings/:id/import/participants:
GET base/template -> .xlsx; POST base/preview (raw XLSX) -> ImportPreview; POST base/commit {token} -> ImportCommitResult.
Final submit requires hasCoreResponse; blank drafts and navigation remain unrestricted.
All participant resources derive participant and training from session; reject supplied mismatching IDs. Deadline uses server clock.
*/
