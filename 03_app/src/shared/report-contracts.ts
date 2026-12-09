import type {Qid, Distribution, ParticipantProfile} from './contracts.js';

export type ResponseState = 'answered'|'unknown'|'skipped'|'unanswered'|'notShown';
export const stateLabels:Record<ResponseState,string> = {
  answered:'응답 있음',unknown:'명시적 유보',skipped:'건너뜀',unanswered:'미응답',notShown:'미노출'
};
export const wordRule = '규칙 v1 · 최신 유효 제출의 다섯 문항 중 직접 작성한 응답만 사용합니다. NFKC 정규화와 영문 소문자 변환 후 연속된 글자·숫자를 나누어 두 글자 이상을 셉니다. 불용어 제외와 어간 통합은 하지 않습니다. 단위는 등장 횟수이며 동일 빈도는 문자순입니다.';
export interface ReportAnswer {
  id:Qid; title:string; revision:number; answerRevision:number|null; confirmedRevision:number|null;
  state:ResponseState; text:string; selections:string[]; previousMeaning:boolean;
}
export interface ReportCard {
  alias:string; participantId:string; sourceId:string; version:number; submittedAt:string; questionVersion:number;
  valid:boolean; fixture:boolean; profile:ParticipantProfile; answers:ReportAnswer[];
}
export interface Evidence {sourceId:string;submissionVersion:number;questionId:string;questionRevision:number}
export interface AnalysisOutput {
  findings:{interpretation:string;evidence:Evidence[]}[];quotes:(Evidence & {quote:string})[];unknowns:string[];
}
export interface AnalysisSnapshot {
  input:string; at:string; questionVersion:number; refs:{alias:string;sourceId:string;version:number}[]; output:AnalysisOutput;
}
export interface DiscoveryReport {
  title:string; fixture:boolean; asOf:string; questionVersion:number; snapshot:string;
  counts:{registered:number;submitted:number;writing:number;notStarted:number};
  states:({id:Qid;denominator:number;previousMeaning:number} & Record<ResponseState,number>)[];
  distributions:{title:string;value:Distribution}[];
  words:{token:string;count:number}[];
  cards:ReportCard[];
  analysis:{snapshot:AnalysisSnapshot|null;pending:number;changed:boolean;running:boolean;error:boolean;connected:boolean};
}
