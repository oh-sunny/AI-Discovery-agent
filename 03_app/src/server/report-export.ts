import writeWorkbook from 'write-excel-file/node';
import {stateLabels,type ReportCard} from '../shared/report-contracts.js';

export const columns=[
  ['가명ID','동일 교육의 같은 참가자에게 유지되는 가명'],
  ['제출버전','같은 사람의 공식 제출 순번'],['제출시각','서버가 수락한 ISO 시각'],
  ['제출상태','유효 제출 또는 기존 빈 제출(공식 집계 제외)'],['자료구분','제출본의 합성 자료 표시'],
  ['질문지버전','제출 당시 질문지 버전'],['문항ID','질문을 식별하는 고정 ID'],
  ['질문문구','제출 당시 질문지에 보존된 제목'],['문항버전','저장된 질문 제목의 개정 번호'],
  ['답작성문항버전','답을 처음 작성하거나 수정한 문항 개정 번호'],['답확인문항버전','마지막으로 다시 확인한 문항 개정 번호'],
  ['현재의미확인','현재 질문 의미가 달라져 재확인이 필요한지 여부'],
  ['응답상태','응답 있음, 명시적 유보, 건너뜀, 미응답, 미노출'],['직접작성원문','제출 당시의 직접 입력'],
  ['선택값JSON','복수선택은 원래 순서의 JSON 배열, 단일선택은 항목 하나의 배열, 미선택은 빈 배열'],
  ['문항구분','업무 탐색, 프로필 또는 보존된 이전 프로필 문항']
];
const profileTitles={
  frequency:['최근 4주 동안 AI를 얼마나 사용하셨나요?','지난 일주일간, 업무에서 AI를 사용한 날은 며칠인가요?'],
  motivation:['이번 교육에 참여하시게 된 계기가 무엇인가요?','이번 교육에 참여하게 된 계기가 있나요?']
};
export function exportRows(cards:ReportCard[]) {
  return cards.flatMap(c=>{
    const common=[c.alias,c.version,c.submittedAt,c.valid?'유효 제출':'기존 빈 제출 · 집계 제외',c.fixture?'합성':'일반',c.questionVersion];
    const rows=c.answers.map(a=>[...common,a.id,a.title,a.revision||'',a.answerRevision??'',a.confirmedRevision??'',
      a.previousMeaning?'이전 의미 확인 필요':'',stateLabels[a.state],a.text,JSON.stringify(a.selections),'업무 탐색']);
    const profile=c.profile;
    const profileRow=(id:keyof typeof profileTitles,revision:1|2,text:string,choices:string[],prior=false)=>{
      rows.push([...common,id,profileTitles[id][revision-1],revision,'','','',
        text||choices.length?'응답 있음':'미응답',text,JSON.stringify(choices),prior?'보존된 이전 프로필':'프로필']);
    };
    const weekly=profile.frequencyVersion==='weekly-days-v2';
    if(weekly)profileRow('frequency',2,'',profile.frequency?[profile.frequency]:[]);
    if(!weekly || profile.legacyFrequency){
      const old=profile.legacyFrequency??profile.frequency;
      profileRow('frequency',1,'',old?[old]:[],weekly);
    }
    if(profile.profileVersion===2 || profile.motivationText!==undefined)profileRow('motivation',2,profile.motivationText??'',[]);
    if(profile.profileVersion!==2 || profile.motivations.length)profileRow('motivation',1,'',profile.motivations,profile.profileVersion===2);
    return rows;
  });
}
function csvCell(value:string|number) {
  const cell=String(value);
  const safe=/^[\p{White_Space}\p{Cc}\p{Cf}]*[=+@\-＝＋－＠]/u.test(cell)||/^[\t\r\n]/.test(cell)?"'"+cell:cell;
  return '"'+safe.replaceAll('"','""')+'"';
}
export function csv(cards:ReportCard[]){
  const data=[columns.map(c=>c[0]),...exportRows(cards)];
  return '\uFEFF'+data.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
export async function xlsx(cards:ReportCard[]) {
  return writeWorkbook([{sheet:'제출 원자료',data:[columns.map(c=>c[0]),...exportRows(cards)]},
    {sheet:'열 정의',data:[['열 이름','설명'],...columns,['행 단위','한 행은 한 참가자 제출판의 한 문항입니다. 이전 빈도와 새 사용일수는 각각의 문항 버전으로 구분합니다.']]}]).toBuffer();
}
