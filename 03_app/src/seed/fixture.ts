import type { Answer, DemoFixture, FixtureParticipant, Qid, Question } from '../shared/contracts.js';

const company = '여울 시설서비스'; // 가상 회사. 실존 기업의 자료나 계정은 사용하지 않는다.
const trainingId = 'demo-yeoul-handoff-2027';

const questions: Question[] = [
  { id: 'work', title: '최근에 했던 일 하나를 떠올려 볼까요?', hint: '점검·요청·인계 중 실제로 기억나는 한 장면을 적어 주세요. 한 업무 안에서 여러 일을 함께 했어도 괜찮습니다.', revision: 1, semanticRevision: 1 },
  { id: 'flow', title: '그 일은 지금 어떻게 하고 계세요?', hint: '동료에게 설명하듯 평소 자료와 도구, 확인받는 사람, 마무리 방법을 한 번에 이어서 적어 주세요.', revision: 1, semanticRevision: 1 },
  { id: 'friction', title: '어느 순간이 가장 번거로웠나요?', hint: '다시 확인하거나 기다리는 지점, 오류가 날까 조심하는 부분을 적어 주세요. 지금 방식에서 지키고 싶은 점도 좋습니다.', revision: 1, semanticRevision: 1 },
  { id: 'goal', title: '그 일이 어떻게 달라지면 좋을까요?', hint: '도구나 자동화 방법을 먼저 정하지 않아도 됩니다. 일이 끝났을 때 본인과 동료에게 보일 변화를 직접 적어 주세요.', revision: 1, semanticRevision: 1 },
  { id: 'readiness', title: '시도하기 전에 확인할 것이 있나요?', hint: '예시 자료의 가명 처리, 공유 권한, 시트 편집·스크립트 실행 권한, 검토 담당자처럼 가까운 준비 조건을 떠올려 보세요. 미정이어도 됩니다.', revision: 1, semanticRevision: 1 },
];

const answered = (text: string, selections?: string[]): Answer => ({ text, mode: 'answered', questionRevision: 1, ...(selections ? { selections } : {}) });
const unknown = (): Answer => ({ text: '', mode: 'unknown', questionRevision: 1 });
const skipped = (): Answer => ({ text: '', mode: 'skipped', questionRevision: 1 });
const answers = (work: Answer, flow: Answer, friction: Answer, goal: Answer, readiness: Answer): Record<Qid, Answer> => ({ work, flow, friction, goal, readiness });

const person = (
  employeeId: string, name: string, team: string, position: string, roleContext: string,
  frequency: string, motivations: string[], scenario: string,
  extra: Pick<FixtureParticipant, 'draft' | 'submissions'> = {},
): FixtureParticipant => ({ employeeId, name, company, team, position, roleContext, frequency, motivations, scenario, fixture: true, ...extra });

export const demoFixture: DemoFixture = {
  training: {
    id: trainingId,
    title: '시설 점검 요청을 한 장의 인계 목록으로 정리하기',
    company,
    summary: '가상의 시설관리 회사에서 점검 요청 기록을 다음 담당자가 확인할 수 있는 목록으로 옮기는 3시간 실습입니다. 참가자는 자기 업무 장면과 필요한 변화를 직접 적습니다.',
    category: '업무 흐름 자동화',
    objectives: '가상 점검 요청 15건을 같은 항목으로 정리하고, 누락·중복·담당자 미정 행을 사람이 검토한 뒤 인계 목록을 갱신하는 작은 흐름을 체험한다. 결과물은 원본 시트, Apps Script로 만든 인계 목록, 예외 확인표다. AI가 판단하거나 배정하는 자동 시스템 완성은 목표가 아니다.',
    currentState: '가상 회사의 시설 점검반은 층별 점검표를 Google Sheets에 적고, 접수팀은 메신저로 온 추가 설명을 붙여 담당자에게 전달한다. 월말에는 운영지원팀이 열린 요청을 다시 찾아 인계한다. 실제 회사 현황을 조사한 결과가 아니라 교육을 위한 가정이다.',
    audience: '가상 회사의 점검·접수·운영지원·현장조정·품질관리 직원 12명. 시트의 행과 열을 편집할 수 있고 Apps Script 경험은 없어도 된다. 개발자 교육이 아니라 현업 흐름 검토 실습이다.',
    scope: '주 교육 분류는 업무 흐름 자동화 1개. 가상 요청 시트의 접수번호·접수일·건물/층·설명·상태·담당·다음 확인일을 읽어, 메뉴를 눌렀을 때 열린 건만 별도 인계 탭에 재작성한다. 누락값·중복 접수번호는 별도 확인표로 빼고, 원본 행은 고치지 않는다. ChatGPT Business 채팅은 가상 자료의 열 설계와 스크립트 초안 검토에만 수동 사용한다. ChatGPT와 Sheets의 API 연결, 자동 담당 배정, 실제 알림 발송은 범위에 없다.',
    fixedConditions: '실습에는 가명·합성된 요청 15건만 사용한다. 안전·긴급 판단과 담당 확정은 사람이 한다. 원본 점검표는 보존하고, 인계 탭은 재실행해도 중복 행이 쌓이지 않게 한다. 외부 전송·실제 고객 정보 입력·새 유료 계정 가입은 하지 않는다.',
    adjustableConditions: '현장팀별 열 이름, 열린 상태의 표시값, 인계 목록의 정렬 순서, 누락값을 검토하는 담당과 검토 시점은 교육 담당자와 협의해 바꿀 수 있다. 자동 실행 여부는 권한과 운영 책임이 정해진 뒤에만 후속 검토한다.',
    environment: '가상 준비 환경: 교육 담당자가 Google Workspace 편집 권한이 있는 교육용 Sheets 사본 1개와 합성 요청 15건, 해당 파일에 묶인 Apps Script 예제 코드를 미리 준비한다. 참가자는 자기 사본의 편집자이며 메뉴 실행에 필요한 Google 권한 동의를 본인 계정에서 확인한다. onOpen은 사용자 메뉴만 만들고, 참가자가 메뉴의 「인계 목록 갱신」을 눌러 스크립트를 실행한다. 실행 결과는 같은 파일의 「인계 목록」과 「확인 필요」 탭에 남는다. ChatGPT Business는 조직이 이미 마련한 워크스페이스에 참가자 접근이 있는 경우에만 가상 행·열 구조를 붙여 넣어 스크립트 초안과 검토 질문을 얻는다. Business는 구독 플랜이고 모델 이름이 아니다. 모델·좌석·사용 가능 기능은 실제 워크스페이스 설정에 따르며 이 앱은 연결하거나 호출하지 않는다.',
    assumptions: '회사·직원·점검 기록·교육 계정은 모두 데모 가정이다. 실제 Google/ChatGPT 계정·파일·권한·유료 좌석은 만들거나 확인하지 않았다. 조직의 데이터 반출 기준에 따라 실자료 사용 허가 여부를 별도로 결정해야 한다. Apps Script 첫 실행의 권한 승인과 메뉴 표시 여부는 실제 운영 환경에서 검증해야 한다.',
    curriculum: [
      { title: '업무 장면과 예외 확인', minutes: 10, activity: '가상 점검 요청의 접수부터 인계까지 읽고 사람이 결정하는 지점을 표시한다.', output: '업무 흐름과 사람 검토 지점 메모' },
      { title: '시트 입력 구조 살피기', minutes: 20, activity: '합성 15건의 필수 열, 열린 상태, 중복 접수번호와 빈 담당 칸을 확인한다.', output: '입력 열·예외 조건 체크표' },
      { title: 'AI로 초안 비교하기', minutes: 30, activity: '가상 열 설명만 ChatGPT Business 채팅에 넣어 인계 목록 열과 스크립트 초안의 누락 위험을 질문하고 사람 기준과 비교한다.', output: '채택·수정·보류 이유가 적힌 초안 메모' },
      { title: 'Apps Script 메뉴 연결', minutes: 40, activity: '준비된 파일 묶음 스크립트에서 onOpen 메뉴와 수동 실행 함수를 살피고, 열린 건을 인계 탭으로 쓰는 코드를 수정한다.', output: '메뉴로 실행되는 인계 목록 초안' },
      { title: '휴식', minutes: 10, activity: '실습을 잠시 중단한다.', output: '다음 실습을 위한 확인 사항' },
      { title: '재실행과 예외 검증', minutes: 40, activity: '메뉴를 두 번 실행해 중복이 쌓이지 않는지 보고, 누락·중복 행이 확인 필요 탭에 남는지 대조한다.', output: '인계 목록과 예외 확인표' },
      { title: '인계 검토 연습', minutes: 20, activity: '점검 담당과 접수 담당 역할로 결과를 읽고, 자동으로 결정하면 안 되는 행을 표시한다.', output: '담당 확인이 필요한 행과 검토 책임 기록' },
      { title: '현업 적용 조건 정리', minutes: 10, activity: '각자 자기 업무에 적용할 조건과 아직 승인받지 않은 조건을 구분한다.', output: '작은 시험 범위와 후속 확인 항목' },
    ],
    sources: [
      { title: 'Google Apps Script: Custom Menus', url: 'https://developers.google.com/apps-script/guides/menus' },
      { title: 'Google Apps Script: Authorization for Google Services', url: 'https://developers.google.com/apps-script/guides/services/authorization' },
      { title: 'OpenAI: ChatGPT Business overview', url: 'https://help.openai.com/en/articles/8792828-chatgpt-business-overview' },
      { title: 'OpenAI: ChatGPT Business data and privacy', url: 'https://help.openai.com/en/articles/8798634-managing-data-sharing-and-privacy-in-chatgpt-business' },
    ],
    deadline: '2027-03-19T18:00:00+09:00',
    closed: false,
    published: true,
    questionVersion: 1,
    questions,
    draftQuestions: questions.map(q => ({ ...q })),
    fixture: true,
  },
  participants: [
    person('YS-101', '강지수', '점검1팀', '점검기사', '건물 설비 순회와 현장 메모', '거의 사용 안 함', ['점검 메모를 덜 옮겨 적고 싶음'], '첫 진입. 아직 질문을 읽기 전이라 답과 초안이 비어 있다.'),
    person('YS-102', '박도현', '운영지원팀', '팀장', '월말 미처리 요청 인계 검토', '주 1회 정도', ['인계 기준을 확인하고 싶음'], '첫 진입. 교육 목적은 읽었지만 입력은 시작하지 않았다.'),
    person('YS-103', '윤서진', '접수팀', '사원', '메신저 문의와 시트 접수번호 대조', '월 1~2회', ['중복 접수를 줄이고 싶음'], '초안 작성 중. 접수 장면과 지금 순서를 적고 잠시 멈췄다.', { draft: { version: 1, step: 'flow', chatDraft: '', updatedAt: '2027-03-10T10:24:00+09:00', answers: { work: answered('어제 3층 복도 누수 문의가 전화와 메신저로 따로 들어와 같은 건인지 확인했습니다.'), flow: answered('시트에서 날짜와 위치를 검색하고 접수번호가 같은지 본 뒤 현장팀에 메신저로 물어봅니다. 확인되면 한 행에 설명을 붙입니다.') } } }),
    person('YS-104', '정하람', '점검2팀', '선임', '점검표 작성과 현장 사진 확인', '거의 사용 안 함', ['현장 기록이 빠지지 않길 바람'], '초안 작성 중. 불편한 지점까지는 썼고 바라는 변화는 아직 정하지 못했다.', { draft: { version: 1, step: 'goal', chatDraft: '', updatedAt: '2027-03-10T14:05:00+09:00', answers: { work: answered('오전 순회 뒤 승강기 문 닫힘 소음 두 건을 점검표에 남겼습니다.'), flow: answered('층과 시간을 시트에 쓰고 사진 파일 이름을 메모한 다음, 교대자에게 구두로 급한 부분을 전합니다.'), friction: answered('사진 이름과 접수 행을 다시 맞추는 시간이 길어요. 교대자와 직접 확인하는 과정은 계속 필요합니다.') } } }),
    person('YS-105', '이민재', '현장조정팀', '대리', '접수 건의 담당 확인과 일정 조율', '주 2~3회', ['담당 확인 시간을 줄이고 싶음'], '첫 제출. 담당 확정은 사람이 하되 확인할 건을 모아 보고 싶다.', { submissions: [{ version: 1, answers: answers(answered('지난주 금요일에 담당자가 비어 있는 설비 요청을 모아 현장팀에 다시 물었습니다.'), answered('접수 시트에서 상태가 열린 행을 필터하고 건물별 담당표를 확인한 다음, 모호한 건은 팀장에게 물어봅니다.'), answered('필터를 바꾸다 보면 비어 있는 담당 칸을 놓칠 때가 있습니다. 팀장 확인 절차는 남겨야 합니다.'), answered('담당 미정 건이 인계 목록에서 바로 보이고, 확인한 사람과 날짜를 남길 수 있으면 좋겠습니다.'), answered('담당표 최신판을 누가 관리하는지 먼저 확인해야 합니다.', ['담당자 확인'])) }] }),
    person('YS-106', '최나경', '품질관리팀', '과장', '점검 기록 누락 확인', '주 1회 정도', ['검토 흔적을 남기고 싶음'], '첫 제출. 요청 내용이 애매한 행을 따로 검토하는 업무.', { submissions: [{ version: 1, answers: answers(answered('월간 점검 기록을 검토하다 위치만 적히고 증상이 빠진 요청 세 건을 찾았습니다.'), answered('원본 시트와 사진 폴더를 나란히 보고, 작성자에게 물어본 뒤 확인 날짜를 별도 메모에 남깁니다.'), answered('시트를 정리하면서 원래 표현이 사라지면 판단 경위를 알기 어렵습니다.'), answered('빈 설명이나 날짜가 있는 행은 원문을 둔 채 확인 목록에 표시되면 좋겠습니다.'), answered('확인 목록을 열람할 사람과 원본 수정 권한을 구분해야 합니다.', ['공유 권한'])) }] }),
    person('YS-107', '서유진', '점검1팀', '반장', '교대 인계와 긴급 건 직접 판단', '월 1~2회', ['교대 누락을 줄이고 싶음'], '첫 제출. 자동 목록은 유용하지만 긴급 판단은 직접 하려 한다.', { submissions: [{ version: 1, answers: answers(answered('야간 교대 때 지하 기계실 진동 건과 복도 조명 건을 한 번에 넘겼습니다.'), answered('시트의 열린 건을 보고 현장 사진을 대조한 다음, 급한 건을 전화로 먼저 말하고 나머지는 인계 메모를 씁니다.'), answered('전화 내용이 인계 메모와 달라지면 다음 사람이 다시 확인해야 합니다. 급한 건을 직접 말하는 방식은 유지하고 싶습니다.'), answered('목록에 다음 확인 시점이 보여서 전화 후 남은 일을 확인하기 쉬우면 좋겠습니다.'), answered('긴급 표시의 기준은 안전 담당과 먼저 정해야 합니다.', ['담당자 확인'])) }] }),
    person('YS-108', '오세린', '접수팀', '계약직 사원', '전화 접수 입력', '사용 경험 없음', ['접수 양식을 이해하고 싶음'], '부분 제출. 원하는 변화는 아직 모르겠다고 남겼다.', { submissions: [{ version: 1, answers: { work: answered('같은 층 냉방 문의가 오전과 오후에 다시 들어와 접수번호를 비교했습니다.'), flow: answered('전화 내용을 시트에 적고 기존 접수번호를 검색한 뒤 접수 담당자에게 중복 여부를 확인합니다.'), friction: answered('건물 이름을 줄여 쓰는 사람이 있어 검색에서 빠질 때가 있습니다.'), goal: unknown() } }] }),
    person('YS-109', '김태오', '운영지원팀', '사원', '주간 열린 건 목록 작성', '월 1~2회', ['정리 시간을 줄이고 싶음'], '부분 제출. 지금 방식은 적었지만 목표 질문은 건너뛰었다.', { submissions: [{ version: 1, answers: { work: answered('월요일 아침에 지난주부터 열려 있는 건을 찾아 회의 자료에 옮겼습니다.'), flow: answered('상태 열을 필터한 시트를 복사해 회의용 표에 붙이고 완료된 행이 섞였는지 다시 봅니다.'), friction: answered('회의 직전에 상태가 바뀌면 복사한 표를 다시 만들어야 합니다.'), goal: skipped() } }] }),
    person('YS-110', '한예린', '현장조정팀', '주임', '다음 점검일 확인', '주 1회 정도', ['일정 확인을 간단히 하고 싶음'], 'v1 제출 뒤 수정 초안. 검토자의 피드백을 받고 날짜 표현만 보완 중이다.', { submissions: [{ version: 1, answers: answers(answered('오래 열려 있는 요청의 다음 점검일을 팀별로 다시 확인했습니다.'), answered('인계 시트의 담당 칸을 보고 담당자에게 메시지를 보낸 뒤 답을 받은 날짜를 메모합니다.'), answered('답을 기다리는 건과 날짜가 확정된 건이 같은 표에 보여 헷갈립니다.'), answered('대기 중인 건을 먼저 볼 수 있으면 좋겠습니다.'), answered('담당자별 시트 공유 범위를 확인해야 합니다.', ['공유 권한'])) }], draft: { version: 2, step: 'review', chatDraft: '', updatedAt: '2027-03-11T09:10:00+09:00', answers: answers(answered('오래 열려 있는 요청의 다음 점검일을 팀별로 다시 확인했습니다.'), answered('인계 시트의 담당 칸을 보고 담당자에게 메시지를 보낸 뒤 답을 받은 날짜를 메모합니다.'), answered('답을 기다리는 건과 날짜가 확정된 건이 같은 표에 보여 헷갈립니다.'), answered('다음 점검일이 미정인 건과 확정된 건이 구분되어 인계되면 좋겠습니다.'), answered('담당자별 시트 공유 범위를 확인해야 합니다.', ['공유 권한'])) } }),
    person('YS-111', '백수현', '품질관리팀', '대리', '중복 요청번호 검토', '주 2~3회', ['검토 기준을 통일하고 싶음'], 'v2 재제출. 처음에는 목록 표시만 원했으나 원본 보존 조건을 추가했다.', { submissions: [{ version: 1, answers: answers(answered('점검표에서 같은 접수번호가 두 행에 있는 것을 발견했습니다.'), answered('두 행의 층과 시간을 비교하고 담당자에게 실제 한 건인지 묻습니다.'), answered('한 행을 지우면 나중에 어떤 기록이 있었는지 알기 어렵습니다.'), answered('중복으로 보이는 번호를 한눈에 보면 좋겠습니다.'), answered('중복 확인 담당을 정해야 합니다.', ['담당자 확인'])) }, { version: 2, answers: answers(answered('점검표에서 같은 접수번호가 두 행에 있는 것을 발견했습니다.'), answered('두 행의 층과 시간을 비교하고 담당자에게 실제 한 건인지 묻습니다.'), answered('한 행을 지우면 나중에 어떤 기록이 있었는지 알기 어렵습니다.'), answered('두 원본 행을 그대로 두고, 같은 번호의 건을 확인 필요 탭에서 비교할 수 있으면 좋겠습니다.'), answered('중복 확인 담당과 원본 수정 권한을 함께 정해야 합니다.', ['담당자 확인', '공유 권한'])) }] }),
    person('YS-112', '문재희', '점검2팀', '신입 사원', '실습 점검표 입력과 교대 메모', '사용 경험 없음', ['다음 사람이 읽기 쉬운 기록을 쓰고 싶음'], 'v2 재제출. 처음의 막연한 기대를 실제 교대 상황에 맞게 고쳤다.', { submissions: [{ version: 1, answers: answers(answered('실습 점검에서 지하 창고 조명 고장을 적었습니다.'), answered('점검표의 위치와 증상을 적고 사진 이름을 옆 칸에 씁니다.'), answered('다음 사람이 어느 사진인지 물었습니다.'), answered('인계가 쉬워지면 좋겠습니다.'), unknown()) }, { version: 2, answers: answers(answered('실습 점검에서 지하 창고 조명 고장을 적었습니다.'), answered('점검표의 위치와 증상을 적고 사진 이름을 옆 칸에 씁니다. 교대 전에 반장에게 사진과 행을 함께 보여 줍니다.'), answered('파일 이름만으로는 같은 위치 사진을 구분하기 어렵습니다.'), answered('교대자가 인계 목록에서 위치·증상·사진 이름을 함께 보고 다시 묻는 일을 줄이면 좋겠습니다.'), answered('사진 파일 이름을 가상 실습 시트에 적어도 되는지 확인해야 합니다.', ['자료 확인'])) }] }),
  ],
};
