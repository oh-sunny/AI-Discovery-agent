import { hasCoreResponse } from '../shared/contracts.js';
import type { Distribution, Draft, Participant, Qid, Question, Stats, Submission } from '../shared/contracts.js';

export function pendingChanges(draft:Draft,questions:Question[]):Qid[] {
  return questions.filter(q=>{
    const answer=draft.answers[q.id];
    return answer && answer.mode!=='unanswered' && Math.max(answer.questionRevision,answer.confirmedRevision??0)<q.semanticRevision;
  }).map(q=>q.id);
}
export function computeStats(participants:Participant[],histories:Map<string,Submission[]>,drafts:Map<string,Draft>,questions:Question[]):Stats {
  const denominator=participants.filter(p=>(histories.get(p.id)?.some(s=>hasCoreResponse(s.answers))??false)).length;
  const frequency:Distribution={denominator,missing:0,counts:{},note:'최신 유효 제출본이 있는 참가자가 분모입니다. 빈 값은 미응답이며 미제출자는 별도 미제출 지표에 표시합니다.'};
  const motivations:Distribution={denominator,missing:0,counts:{},note:'최신 유효 제출본이 있는 참가자가 분모이며 복수 선택은 항목별 중복 집계합니다. 미선택은 미응답입니다.'};
  const work:Distribution={denominator,missing:0,counts:Object.create(null),note:'예시 카드별 선택 인원입니다. 겹치는 회상 예시이며 전체 업무나 배타적 분류를 뜻하지 않습니다. 최신 유효 제출본에서 선택한 예시별로 참가자를 한 번씩 셉니다. 업무 선택 없이 원문만 적은 응답은 직접 작성으로 집계합니다.'};
  const readiness:Distribution={denominator:0,missing:0,counts:{},note:''};
  let notShown=0,oldMeaning=0;
  let submitted=0,draftCount=0;
  const questionVersions:Record<string,number>={};
  const increment=(distribution:Distribution,value:string)=>{ distribution.counts[value]=(distribution.counts[value]??0)+1; };
  for(const participant of participants) {
    const history=histories.get(participant.id)??[];
    const latest=history.filter(s=>hasCoreResponse(s.answers)).at(-1);
    const draft=drafts.get(participant.id);
    if(draft && draft.version>0 && !latest) draftCount++;
    if(!latest) continue;
    submitted++; questionVersions[String(latest.questionVersion)]=(questionVersions[String(latest.questionVersion)]??0)+1;
    if(latest?.profile.frequency?.trim()) increment(frequency,`${latest.profile.frequencyVersion==='weekly-days-v2'?'지난 일주일 사용일수':'이전 문항 응답'} · ${latest.profile.frequency}`); else frequency.missing++;
    if(latest.profile.motivationText?.trim()) increment(motivations,'자유서술 응답 있음');
    if(latest?.profile.motivations.length) for(const motivation of new Set(latest.profile.motivations)) increment(motivations,motivation); else if(!latest.profile.motivationText?.trim()) motivations.missing++;
    const workAnswer=latest.answers.work;
    const choices=new Set(workAnswer?.mode==='answered'?workAnswer.selections?.map(s=>s.trim()).filter(Boolean):[]);
    if(choices.size) for(const choice of choices) increment(work,choice);
    else if(workAnswer?.mode==='answered' && workAnswer.text.trim()) increment(work,'직접 작성');
    else work.missing++;
    const answer=latest?.answers.readiness;
    const current=questions.find(q=>q.id==='readiness');
    const goal=latest.answers.goal;
    const visible=(goal?.mode==='answered'&&Boolean(goal.text.trim()||goal.selections?.length)) || Boolean(answer);
    if(!visible){notShown++;continue;}
    readiness.denominator++;
    if(answer && answer.mode!=='unanswered' && current && Math.max(answer.questionRevision,answer.confirmedRevision??0)<current.semanticRevision) {increment(readiness,'이전 의미 확인 필요');oldMeaning++;}
    else if(answer?.mode==='unknown') increment(readiness,'모름·미정');
    else if(answer?.mode==='skipped') increment(readiness,'건너뜀');
    else if(answer?.mode==='answered'&&(answer.text.trim()||answer.selections?.length)) increment(readiness,'직접 답변 있음');
    else readiness.missing++;
  }
  readiness.note=`최신 제출자 중 목표에 직접 답했거나 준비 조건 응답이 있는 사람만 분모입니다. 조건부 미노출 ${notShown}명은 제외합니다. 현재 의미 v${questions.find(q=>q.id==='readiness')?.semanticRevision??1}; 이전 의미 미확인 ${oldMeaning}명은 별도 상태로 표시하며 현재 의미 답변과 합산하지 않습니다. 모름·미정, 건너뜀, 미응답은 구분하며 원문에서 상태를 추정하지 않습니다.`;
  return {registered:participants.length,submitted,notSubmitted:participants.length-submitted,drafts:draftCount,work,frequency,motivations,readiness,questionVersions};
}
