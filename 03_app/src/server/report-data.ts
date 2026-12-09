import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {hasCoreResponse, type Qid, type Submission, type Training} from '../shared/contracts.js';
import type {DiscoveryReport,ReportCard,ReportAnswer} from '../shared/report-contracts.js';

const ids:Qid[]=['work','flow','friction','goal','readiness'];
export function fingerprint(value:unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function reportAnswers(s:Submission,t:Training):ReportAnswer[] {
  return ids.map(id=>{
    const q=s.questions.find(q=>q.id===id);
    const a=s.answers[id], goal=s.answers.goal;
    const visible=Boolean(q) && (id!=='readiness'||Boolean(a)||Boolean(goal?.mode==='answered' && (goal.text.trim()||goal.selections?.length)));
    const state=!visible?'notShown':a?.mode==='answered' && !a.text.trim() && !a.selections?.length?'unanswered':a?.mode??'unanswered';
    const current=t.questions.find(item=>item.id===id);
    return {id,title:q?.title??'',revision:q?.revision??0,answerRevision:a?.questionRevision??null,confirmedRevision:a?.confirmedRevision??null,state,
      text:a?.text??'',selections:a?.selections??[],previousMeaning:Boolean(a && current && state!=='unanswered' && state!=='notShown' && Math.max(a.questionRevision,a.confirmedRevision??0)<current.semanticRevision)};
  });
}
export function readReportData(db:DatabaseSync,t:Training,scope:'latest'|'history'='latest') {
  // Only the version of a draft contributes to the roster counters.
  const people=db.prepare('SELECT p.id, d.version FROM participants p LEFT JOIN drafts d ON d.participant_id=p.id WHERE p.training_id=? ORDER BY p.rowid').all(t.id);
  const rows=db.prepare(`SELECT s.participant_id,s.payload FROM submissions s JOIN participants p ON p.id=s.participant_id
    WHERE p.training_id=? ORDER BY p.rowid,s.version`).all(t.id);
  const histories=new Map<string,Submission[]>();
  for(const row of rows){
    const key=String(row.participant_id);
    const history=histories.get(key)??[];
    history.push(JSON.parse(String(row.payload)));
    histories.set(key,history);
  }
  const counts={registered:people.length,submitted:0,writing:0,notStarted:0};
  const cards:ReportCard[]=[];
  for(const person of people){
    const history=histories.get(String(person.id))??[];
    const latest=history.findLast(s=>hasCoreResponse(s.answers));
    if(latest)counts.submitted++;
    else if(Number(person.version)>0)counts.writing++;
    else counts.notStarted++;
    const versions=scope==='history'?history:latest?[latest]:[];
    for(const s of versions){
      cards.push({alias:'P-'+fingerprint([t.id,history[0].id]).slice(0,12),participantId:String(person.id),sourceId:s.id,
        version:s.version,submittedAt:s.submittedAt,questionVersion:s.questionVersion,valid:hasCoreResponse(s.answers),fixture:s.fixture,
        answers:reportAnswers(s,t),profile:s.profile});
    }
  }
  return {cards,counts};
}

export function inputVersion(t:Training,cards:ReportCard[]) {
  const {draftQuestions,...published}=t;
  void draftQuestions;
  return fingerprint([published,cards.map(c=>[c.sourceId,c.version])]);
}
export function describeResponses(cards:ReportCard[]) {
  const states=ids.map(id=>{
    const counts={id,answered:0,unknown:0,skipped:0,unanswered:0,notShown:0,denominator:0,previousMeaning:0};
    for(const c of cards){
      const a=c.answers.find(a=>a.id===id)!;
      if(a.state!=='notShown')counts.denominator++;
      if(a.previousMeaning)counts.previousMeaning++;
      else counts[a.state]++;
    }
    return counts;
  });
  const tokens=new Map<string,number>();
  for(const c of cards)for(const a of c.answers)if(a.state==='answered'){
    for(const token of a.text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)??[])tokens.set(token,(tokens.get(token)??0)+1);
  }
  const words=[...tokens].sort(([a,n],[b,m])=>m-n||(a<b?-1:a>b?1:0)).slice(0,20).map(([token,count])=>({token,count}));
  const distributions:DiscoveryReport['distributions']=[];
  function distribution(title:string,group:ReportCard[],getChoices:(c:ReportCard)=>string[],note:string){
    const counts:Record<string,number>=Object.create(null);
    let missing=0,total=0;
    for(const c of group){
      const choices=new Set(getChoices(c).map(s=>s.trim()).filter(Boolean));
      if(!choices.size)missing++;
      for(const choice of choices){counts[choice]=(counts[choice]??0)+1;total++;}
    }
    distributions.push({title,value:{counts,missing,denominator:group.length,note:note.replace('{total}',String(total))}});
  }
  const workGroups=new Map<string,ReportCard[]>();
  for(const c of cards){
    const a=c.answers[0];
    const label=a.previousMeaning?'이전 의미 · 답 문항 v'+(a.answerRevision??a.revision):'문항 v'+a.revision;
    const group=workGroups.get(label)??[];
    group.push(c);
    workGroups.set(label,group);
  }
  if(!workGroups.size)workGroups.set('',[]);
  for(const [label,group] of workGroups){
    const title=workGroups.size>1||label.startsWith('이전 의미')?'바꾸고 싶은 업무 · '+label:'바꾸고 싶은 업무';
    distribution(title,group,c=>c.answers[0].state==='answered'?c.answers[0].selections:[],
      '선택 항목별 1인 1회 · 실제 선택 합계 {total}건. 미선택에는 직접 작성만 한 사람도 포함됩니다.');
  }
  const weekly=cards.filter(c=>c.profile.frequencyVersion==='weekly-days-v2');
  const old=cards.filter(c=>c.profile.frequencyVersion!=='weekly-days-v2'||c.profile.legacyFrequency);
  if(weekly.length)distribution('AI 사용 경험 · 지난 일주일 사용일수',weekly,c=>[c.profile.frequency],'본인 자가보고 · 단일 응답');
  if(old.length)distribution('AI 사용 경험 · 기존 빈도 문항',old,c=>[c.profile.legacyFrequency??c.profile.frequency],'제출 당시 선지를 그대로 집계합니다.');
  const oldMotivations=cards.filter(c=>c.profile.profileVersion!==2||c.profile.motivations?.length);
  if(oldMotivations.length)distribution('참여 계기 · 기존 복수선택',oldMotivations,c=>c.profile.motivations??[],'선택 항목별 1인 1회 · 선택 합계 {total}건');
  return {states,words,distributions};
}
