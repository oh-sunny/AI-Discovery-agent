
import type { Qid } from '../shared/contracts.js';

const guidance:Record<Qid,{meaning:string;examples:[string,string];question:string}>={
  work:{
    meaning:'교육에서 살펴보고 싶은 일을 떠올리는 질문이에요. 최근 맡았던 일 중에서 골라도 됩니다.',
    examples:['가령 도서관 직원이 반납된 책을 확인하고 제자리에 놓는 일도 한 가지 업무예요.','가게에서 마감 때 남은 재료를 세는 일도 한 예예요.'],
    question:'최근 마무리한 일 중 하나가 떠오르나요?'
  },
  flow:{
    meaning:'일을 시작해서 마칠 때까지 실제로 어떤 순서로 움직이는지 묻는 질문이에요.',
    examples:['가령 도서관에서는 예약 알림을 보고 책을 찾아 수령대에 두기도 해요.','행사를 준비하는 사람은 신청을 받은 뒤 참석 인원을 확인하고 자리를 마련할 수 있어요.'],
    question:'그 일을 시작할 때 가장 먼저 무엇을 보세요?'
  },
  friction:{
    meaning:'일을 하면서 다시 확인하거나 오래 기다렸던 대목을 떠올리는 질문이에요.',
    examples:['가령 도서 예약자 이름의 표기가 달라 같은 사람인지 다시 확인해야 할 수 있어요.','행사 준비 중 참석 여부가 바뀌어 의자 수를 다시 세는 경우도 있어요.'],
    question:'최근 다시 확인하느라 멈춘 순간이 있었나요?'
  },
  goal:{
    meaning:'일이 나아졌을 때 어떤 변화가 보일지 묻는 질문이에요.',
    examples:['다른 업무의 예로, 도서 예약 담당자가 기다리는 책의 상태를 한눈에 볼 수 있는 변화가 있어요.','행사 담당자가 빈자리 수를 바로 확인할 수 있는 것도 관찰 가능한 변화예요.'],
    question:'일이 끝났을 때 어떤 변화가 눈에 보이면 좋을까요?'
  },
  readiness:{
    meaning:'작게 시험해 보기 전에 무엇을 준비하거나 확인하면 좋을지 묻는 질문이에요.',
    examples:['가령 도서 예약 업무를 연습할 때는 연습용 표를 편집할 수 있는지 먼저 살펴볼 수 있어요.','가령 행사 접수를 연습하는 사람은 실제 명단 대신 쓸 예시 자료가 있는지 알아볼 수 있어요.'],
    question:'작게 시도하려면 무엇부터 확인해 보고 싶으세요?'
  }
};
export function scopeRedirect(text:string):string|undefined {
  const asksForDeliverable=/(?:보고서|메일|이메일|코드|기획서|자기소개서|발표자료|여행\s*계획)[을를\s]*(?:대신\s*)?(?:작성해|써\s*줘|써\s*주|짜\s*줘|만들어\s*(?:줘|주))/.test(text);
  if (asksForDeliverable) return '여기서는 교육 문항을 이해하고 본인의 경험을 떠올리는 일을 도와드려요. 그 작업에서 어떤 부분을 교육 때 살펴보고 싶은지 생각해 보세요.';
}

interface MockContext {work?:string;unknown?:boolean;previous?:string;hint?:string}
export function mockCoach(questionId:Qid,userText:string,answerSnapshot:string,context?:'b2b'|MockContext):string {
  const guide=guidance[questionId];
  const info=typeof context==='object' ? context : {};
  const lines=[guide.meaning];
  const redirect=scopeRedirect(userText);
  if (redirect) lines.splice(0,1,redirect);
  else if (info.unknown || /모르겠|모릅니다|잘 몰라/.test(userText)) {
    lines.push('아직 떠오르지 않으면 모른다고 남기고 다음 문항으로 넘어가셔도 됩니다.');
  } else if (/대신|대필|완성해/.test(userText) && /목표|답변|답안/.test(userText)) {
    lines.push('직접 목표를 적을 때는 지금 하는 일과 달라지길 바라는 장면을 하나씩 떠올려 보세요.');
  } else if (/예시|예를|사례|다른 예/.test(userText)) {
    lines.push(info.previous?.includes(guide.examples[0]) ? guide.examples[1] : guide.examples[0]);
  } else if (info.work?.trim() && questionId!=='work') {
    const work=info.work.trim();
    lines.push('앞서 적은 업무에서 “'+work.slice(0,60)+(work.length>60?'…':'')+'” 부분을 떠올려 보세요.');
  } else if (!answerSnapshot.trim() && !/뜻|설명|쉽게|무슨/.test(userText)) {
    lines.push(guide.question);
  } else if (info.hint?.trim()) {
    lines.push(info.hint);
  }
  return lines.join('\n')+'\n\n로컬 모의 코치 · 정해 둔 문구로 안내합니다.';
}
