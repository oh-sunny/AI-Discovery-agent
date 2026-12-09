// 새 교육의 재사용 가능한 합성 시연 자료. 기존 시설 교육 fixture는 별도로 보존합니다.
// 모든 인물·응답·제출 이력은 합성 fixture이며 실제 교육 성과나 개인 목표의 확정이 아닙니다.
import type { Answer, CurriculumItem, DemoFixture, FixtureParticipant, Qid, Question } from '../shared/contracts.js';

const company = '다온비품 유통(가상)';
const trainingId = 'demo-daon-b2b-automation-2026';

const questions: Question[] = [
  { id: 'work', title: '최근 업무에서 기억나는 요청 하나를 떠올려 볼까요?', hint: '견적 문의, 공급사 회신, 출고 변경, 반품 접수 등 직접 처리한 한 장면을 적어 주세요. 고객 실명이나 실제 거래조건은 적지 않습니다.', revision: 1, semanticRevision: 1 },
  { id: 'flow', title: '그 요청은 지금 어떤 순서로 처리하세요?', hint: '어디서 받고, 어떤 자료를 확인하고, 누구에게 물으며, 어떤 상태로 다음 담당자에게 넘기는지 이어서 적어 주세요.', revision: 1, semanticRevision: 1 },
  { id: 'friction', title: '어느 지점에서 다시 확인하거나 기다리나요?', hint: '빠진 정보, 변경된 조건, 중복 입력, 판단이 필요한 순간을 적어 주세요. 지금 방식에서 지켜야 할 점도 좋습니다.', revision: 1, semanticRevision: 1 },
  { id: 'goal', title: '그 일이 어떻게 달라지면 좋을까요?', hint: '자동화 방법을 먼저 정하지 않아도 됩니다. 본인과 다음 담당자가 확인할 수 있는 변화를 적어 주세요. 아직 모르겠다면 미정으로 남겨도 됩니다.', revision: 1, semanticRevision: 1 },
  { id: 'readiness', title: '교육에서 시험하기 전에 확인할 조건이 있나요?', hint: '합성 자료로 표현할 수 있는지, 시트 공유·Make 연결 권한이 있는지, 누가 검토·승인하는지 등 가까운 조건을 적어 주세요. 미정·보류도 괜찮습니다.', revision: 1, semanticRevision: 1 },
];

const item = (title: string, minutes: number, activity: string, output: string): CurriculumItem => ({ title, minutes, activity, output });
const answered = (text: string, selections?: string[]): Answer => ({ text, mode: 'answered', questionRevision: 1, ...(selections ? { selections } : {}) });
const unknown = (): Answer => ({ text: '', mode: 'unknown', questionRevision: 1 });
const skipped = (): Answer => ({ text: '', mode: 'skipped', questionRevision: 1 });
const all = (work: Answer, flow: Answer, friction: Answer, goal: Answer, readiness: Answer): Record<Qid, Answer> => ({ work, flow, friction, goal, readiness });
const person = (
  employeeId: string, name: string, team: string, position: string, roleContext: string,
  frequency: string, motivations: string[], scenario: string,
  extra: Pick<FixtureParticipant, 'draft' | 'submissions'> = {},
): FixtureParticipant => ({ employeeId, name, company, team, position, roleContext, frequency, motivations, scenario, fixture: true, ...extra });

export const b2bAutomationFixture: DemoFixture = {
  training: {
    id: trainingId,
    title: '영업·구매·물류·고객지원 실무자를 위한 AI 업무흐름 자동화',
    company,
    summary: '가상 B2B 사업장 소모품 유통사의 네 팀 12명이 3주간 주 1회, 회당 4시간씩 Google Sheets·Make·Make AI Toolkit으로 업무 흐름을 수정·시험하는 교육 제안입니다. 휴식 제외 학습은 11시간입니다. 개인 적용 목표는 참가자가 탐색합니다.',
    category: '업무흐름자동화',
    objectives: '반복 업무의 입력→AI 처리→조건 분기→사람 검토→후속 처리를 설명하고, 준비된 접수·분류형 및 검토·후속 처리형 템플릿을 업무 조건에 맞게 수정·시험한다. 처음 보는 합성 자료 10건 중 일반 처리 8건 이상 적합, 사람 검토 필요 사례의 무단 통과 0건을 제안 성취기준으로 삼고 피드백 후 재시험한다. 실제 성취 결과나 현업 성과를 주장하지 않는다.',
    currentState: '직원 180명의 가상 B2B 사업장 소모품 유통사다. 주문·재고 공식 기록은 기존 시스템에 있으나 견적 변경, 납기 문의, 부분 출고, 반품 예외는 메일과 협업 시트에서도 오간다. 일부 직원은 AI로 문장을 다듬지만 정보를 다시 옮기고 확인한다. 고객 요청 접수와 처리가 다른 팀에 있어 공통 전달 기준과 사람 검토 책임이 필요하다는 교육용 가정이다.',
    audience: '영업운영·구매·물류운영·고객지원 각 3명, 총 12명의 비개발 실무자. 영업운영은 사원·대리·과장, 구매는 사원 1명·대리 2명, 물류운영은 대리 2명·과장 1명, 고객지원은 사원·과장·팀장 각 1명이다. 시트 행·열 편집은 가능하다고 가정하되 자동화 구축 경험과 개인별 AI 역량은 확정하지 않는다.',
    scope: '주 분류는 업무흐름자동화다. 공통 실습 ① 접수 내용의 정보 추출·분류, 누락·종류별 검토 경로 ② 사람이 확인한 상태를 읽고 다음 담당자용 정보와 안내 초안을 교육용 시트에 갱신한다. 개인 적용은 합성 자료로 템플릿의 입력·AI 지시·분기·사람 개입·후속 처리를 수정해 시험한다. 문서 검색 챗봇, 사진 판독, 실제 업무 시스템 연결, 가격·납기·반품 자동 승인, 고객에게 자동 발송, 운영 배포는 범위 밖이다.',
    fixedConditions: '실제 고객명·연락처·거래조건을 넣지 않고 합성 요청만 사용한다. 접수 원문을 보존하고 AI 제안·검토 상태·결과를 별도 열에 둔다. 사람 검토가 필요한 사례는 승인 전에 후속 처리를 진행하지 않는다. 요청 ID와 처리 상태로 재실행·중복을 시험한다. 참가자는 코드를 처음부터 작성하거나 개인 API 키를 제공하지 않는다.',
    adjustableConditions: '디스커버리 결과에 따라 업무 예시의 종류, 입력 열과 상태 표시, 팀별 검토 기준, 설명 난이도, 개인 템플릿 수정 범위를 조정한다. 합성 자료로 표현할 수 없는 요구, 외부 앱 권한 미확보, 문서 검색·사진 판독·실시간 시스템 연동 요구는 별도로 표시하고 교육 범위를 재협의한다. 개인 목표는 응답만으로 확정하지 않는다.',
    environment: '가상 교육환경: Google Workspace Business Standard 계정으로 참가자별 Google Sheets 사본의 접수 원문·처리 작업·후속 처리 탭을 편집한다. Make Teams의 교육 조직 1개와 2인조별 팀 6개를 가정하고 참가자는 Team Member, 강사는 관리 역할이다. 교육용 Google 계정을 Make Google Sheets 연결에 인증하며 요청 권한과 조직 외부 앱 허용을 고객 IT가 확인한다. Make AI Toolkit의 Make 제공 AI 연결을 정보 추출·분류·짧은 안내 초안에 쓴다. 처음에는 Run once, 이후 정기 실행을 시험한다. 모델 종류·한국어 품질·사용량은 강사가 리허설 후 결정한다. 실제 계정·좌석·계약·연결은 이 앱과 fixture가 생성하지 않는다.',
    assumptions: '회사·직원·업무 예시·교육 일정·계정·제출 이력은 모두 가상이다. 실제 수업, 교육 성취, 생산성 개선은 검증되지 않았다. 2027-03-19 18:00 KST는 로컬 데모를 열린 상태로 유지하기 위한 가상 기한이다. Make에 합성 자료가 전달되고 실행 기록이 남을 수 있으므로 실제 고객 환경에서는 IT 정책·권한·계약과 사용량을 확인해야 한다. 공식 고객사례 3건은 모두 교육사 엘리스의 공급자 자료이며 독립 효과 검증이 아니다. 12명·12시간은 이번 가상 설계의 판단이고 플랜 가격·실제 제공 조건은 미확정이다. 현재 앱은 디스커버리 응답 저장·제출 시연이며 Make나 Google 계정과 연동하거나 실제 AI 맞춤 대화를 제공하지 않는다.',
    curriculum: [
      item('1회차 · 공통 흐름과 사람 판단', 25, '견적·납기·출고·반품이 팀 사이를 지나는 과정을 보고 규칙·AI·사람 판단 지점을 나눈다.', '공통 흐름 표시'),
      item('1회차 · 입력 항목·상태·원문 보존', 35, '합성 요청의 필수 항목과 상태 열을 만들고 원문과 AI 제안을 분리한다.', '입력·상태 구조'),
      item('1회차 · 휴식 1', 10, '실습 중단', '휴식'),
      item('1회차 · 시트 읽기·결과 쓰기', 45, 'Make의 Google Sheets 연결로 대상 행을 읽고 처리 작업 탭에 결과를 쓴다.', '첫 연결 실행본'),
      item('1회차 · AI 정보 추출·분류', 45, 'Make AI Toolkit으로 필요한 정보를 추출·분류하고 원문과 대조한다.', 'AI 분류 결과와 대조 메모'),
      item('1회차 · 휴식 2', 10, '실습 중단', '휴식'),
      item('1회차 · 누락·애매한 요청 2인 비교', 45, '정보 누락·애매한 품목·변경 요청을 짝과 비교하고 검토 경로를 표시한다.', '보류·검토 사례 표시'),
      item('1회차 · 강사 피드백', 25, '입력·출력 열과 AI가 원문에 없는 정보를 만든 사례를 함께 확인한다.', '수정할 지점'),
      item('2회차 · 이전 오류 복기', 20, '첫 회차의 누락·오분류·연결 오류를 되짚는다.', '오류 유형 메모'),
      item('2회차 · 조건 분기·보류 경로', 45, '정상·누락·사람 검토 필요 건을 분리한다.', '분기·보류 흐름'),
      item('2회차 · 휴식 1', 10, '실습 중단', '휴식'),
      item('2회차 · 검토 후 후속 처리', 55, '사람이 확인한 상태를 조회해 다음 담당자용 정보와 안내 초안을 후속 처리 탭에 갱신한다.', '검토·후속 처리 흐름'),
      item('2회차 · 정기 실행·중복 위험', 40, '실행 일정을 시험하고 같은 요청 ID의 재실행·중복 기록을 점검한다.', '중복 점검 결과'),
      item('2회차 · 휴식 2', 10, '실습 중단', '휴식'),
      item('2회차 · 실패 기록·수정·재실행', 40, '연결 실패와 업무상 보류를 구별하고 오류를 수정한 뒤 다시 실행한다.', '실패·복구 기록'),
      item('2회차 · 강사 피드백', 20, '승인 전 후속 진행 여부와 재실행 결과를 검토한다.', '수정할 지점'),
      item('3회차 · 적용 후보·범위 점검', 20, '디스커버리에서 나온 후보를 교육 범위와 미확인 조건에 대조한다.', '개인 탐색 범위'),
      item('3회차 · 템플릿 수정·코칭', 65, '각자 업무의 입력·AI 지시·분기·사람 검토·후속 처리를 합성 자료로 수정한다.', '개인별 시험 흐름'),
      item('3회차 · 휴식 1', 10, '실습 중단', '휴식'),
      item('3회차 · 처음 보는 자료 10건 시험', 45, '미공개 합성 요청 10건으로 일반 처리와 검토 필요 건을 검증한다.', '실행 결과·오류 기록'),
      item('3회차 · 동료 교차 점검·수정', 40, '짝이 결과와 원문을 대조하고 잘못 통과한 건을 찾아 수정한다.', '교차 점검표와 수정본'),
      item('3회차 · 휴식 2', 10, '실습 중단', '휴식'),
      item('3회차 · 6조 실행 설명·피드백', 35, '각 조가 입력·판단·검토·후속 처리를 설명하고 피드백을 받는다.', '설명·피드백 기록'),
      item('3회차 · 성취 확인·후속 조건', 15, '제안 기준과 비교하고 담당자·자료·권한·운영 조건을 정리한다. 적용 보류도 이유를 남긴다.', '시험 결과와 후속 확인 항목'),
    ],
    sources: [
      { title: '엘리스 · KBS 일반 행정직 신입사원 교육', url: 'https://elice.io/ko/resources/case-study/kbs' },
      { title: '엘리스 · SPC그룹 SPC AI CAMP', url: 'https://elice.io/ko/resources/case-study/spc-ai-camp-elice' },
      { title: '엘리스 · LG전자 VS본부 직군별 AI 에이전트 교육', url: 'https://elice.io/ko/resources/case-study/lg-electronics-vs-ai-agent-training' },
      { title: 'Google Workspace · 플랜', url: 'https://workspace.google.com/pricing.html' },
      { title: 'Make · 팀과 권한', url: 'https://help.make.com/teams' },
      { title: 'Make · AI Toolkit', url: 'https://apps.make.com/ai-tools' },
      { title: 'Make · Google Sheets 연결', url: 'https://apps.make.com/google-sheets' },
      { title: 'Make · 실행 일정', url: 'https://help.make.com/schedule-a-scenario' },
      { title: 'Make · 크레딧 사용량', url: 'https://help.make.com/how-features-use-credits' },
    ],
    deadline: '2027-03-19T18:00:00+09:00',
    collectProfile: true,
    closed: false,
    published: true,
    questionVersion: 1,
    questions,
    draftQuestions: questions.map(q => ({ ...q })),
    fixture: true,
  },
  participants: [
    person('DB-101', '김서윤', '영업운영', '대리', '견적 문의의 품목·수량·희망일 확인과 영업 담당 전달', '', [], '미시작. 추천 진입 인물. 프로필 자기보고와 다섯 답변은 모두 비어 있어 실제 역량·개인 목표를 알 수 없다.'),
    person('DB-102', '정유나', '영업운영', '사원', '신규 문의의 품목명·코드 대조', '월 1~2회', ['반복 확인의 이유를 살펴보고 싶음'], '초안. 업무 장면과 현행 방식만 적었고 변화는 아직 탐색 중이다.', { draft: { version: 1, step: 'friction', chatDraft: '', updatedAt: '2026-12-06T00:24:00+09:00', answers: { work: answered('가상 고객의 포장재 문의에서 상품명은 적혀 있었지만 규격 코드가 없어 영업 담당에게 다시 물었습니다.'), flow: answered('메일의 품목 표현을 시트의 코드표와 대조한 뒤 맞지 않는 것은 영업 담당에게 묻고 회신을 기다립니다.') } } }),
    person('DB-103', '오준혁', '영업운영', '과장', '견적 조건 변경 접수와 영업 담당 지원', '주 2~3회', ['조건 변경의 전달 기준을 살펴보고 싶음'], '첫 제출. 변경된 조건과 아직 확정되지 않은 조건을 분리하려는 기대이며 가격 확정 자동화는 범위 밖이다.', { submissions: [{ version: 1, answers: all(answered('수량 변경 메일이 온 뒤 이전 견적과 새 요청의 항목을 비교했습니다.'), answered('원문 메일과 이전 견적 시트를 나란히 보고 변경된 수량을 표시합니다. 단가와 납기는 영업 담당의 확인을 기다립니다.'), answered('새 요청의 확정 여부가 불분명하면 예전 조건을 전달할까 걱정됩니다.'), answered('변경 항목과 미확정 항목이 구분되어 담당자가 검토하기 쉬우면 좋겠습니다.'), answered('견적 조건을 누가 확정하는지와 교육용 합성 견적의 범위를 먼저 확인해야 합니다.', ['검토 담당'])) }] }),
    person('DB-104', '박민호', '구매', '대리', '공급사 납기 회신 확인과 내부 전달', '', [], '미시작. 회신 형식·이전 약속과의 비교·예외 판단자는 아직 모른다. 프로필과 답변은 비어 있다.'),
    person('DB-105', '윤서진', '구매', '사원', '공급사 회신의 품목·수량 대조', '주 1회 정도', ['공급사 회신의 누락을 살펴보고 싶음'], '초안. 사람의 검토 전 자동 전달은 보류하고 목표 답은 아직 작성하지 않았다.', { draft: { version: 1, step: 'goal', chatDraft: '', updatedAt: '2026-12-06T00:35:00+09:00', answers: { work: answered('공급사가 품목 두 개의 출하 가능 수량을 메일로 보내서 발주 시트와 대조했습니다.'), flow: answered('메일에서 품목·수량을 읽고 시트에 옮긴 뒤, 다른 수량은 구매 담당자에게 확인받습니다.'), friction: answered('한 메일에 대체 품목이 섞이면 어느 수량을 옮겨야 하는지 다시 봐야 합니다. 확인 전 다른 팀에 전달하면 안 됩니다.') } } }),
    person('DB-106', '장도윤', '구매', '대리', '공급사 납기 변경 대기 건 추적', '월 1~2회', ['변경 대기 건을 구분하고 싶음'], '부분 제출. 목표는 미정이고 승인 조건은 건너뛰어, 자동 확정처럼 보이면 안 된다.', { submissions: [{ version: 1, answers: { work: answered('공급사가 납기 변경 가능성을 알려 왔지만 확정일은 보내지 않아 내부 문의를 받았습니다.'), flow: answered('발주 시트의 약속일과 메일을 대조하고, 미확정이라고 표시한 뒤 공급사 회신을 기다립니다.'), friction: answered('예전 약속일과 새 예상일을 같은 칸에 쓰면 확정된 날짜처럼 보일 수 있습니다.'), goal: unknown(), readiness: skipped() } }] }),
    person('DB-107', '이하린', '물류운영', '과장', '부분 출고·배송 지연 시 팀별 상태 전달', '주 2~3회', ['상태 전달의 반복을 살펴보고 싶음'], '첫 제출. 확인된 상태로 안내 초안을 만들되 확정 전 안내는 보류한다.', { submissions: [{ version: 1, answers: all(answered('부분 출고가 생겨 영업과 고객지원에 남은 수량의 상태를 각각 설명했습니다.'), answered('출고 시트에서 확정 수량을 보고 담당자에게 메시지를 보냅니다. 남은 수량의 날짜는 배차 담당 확인을 기다립니다.'), answered('확정 수량과 예상일이 같은 메시지에 섞이면 고객에게 확정된 일정으로 전달될 수 있습니다.'), answered('확정 정보와 기다리는 정보가 나뉜 팀별 안내 초안을 검토할 수 있으면 좋겠습니다.'), answered('상태가 언제 확정되는지와 고객 안내 승인자를 확인해야 합니다.', ['검토 담당'])) }] }),
    person('DB-108', '한지훈', '물류운영', '대리', '배송 지연 상태와 후속 안내 조율', '월 1~2회', ['지연 건의 후속 처리 기준을 살펴보고 싶음'], '첫 제출 뒤 수정 초안. 동료 의견으로 자동 안내 범위를 좁히고 승인 전 발송은 보류한다.', { submissions: [{ version: 1, answers: all(answered('출고 지연 건을 영업 담당에게 다시 알렸습니다.'), answered('배송 시트의 지연 표시를 보고 고객지원에 메시지를 보내며 배차 확인을 기다립니다.'), answered('지연 표시가 바뀌면 이전 메시지와 맞지 않을 수 있습니다.'), answered('지연 표시가 생기면 안내가 바로 나가면 좋겠습니다.'), answered('배차 담당의 확인 시점을 먼저 알아야 합니다.', ['검토 담당'])) }], draft: { version: 2, step: 'review', chatDraft: '', updatedAt: '2026-12-06T00:46:00+09:00', answers: all(answered('출고 지연 건을 영업 담당에게 다시 알렸습니다.'), answered('배송 시트의 지연 표시를 보고 고객지원에 메시지를 보내며 배차 확인을 기다립니다.'), answered('지연 표시가 바뀌면 이전 메시지와 맞지 않을 수 있습니다.'), answered('확인된 지연 상태만 다음 담당자용 초안에 표시하고, 고객에게 보내기 전 사람이 검토하면 좋겠습니다.'), answered('배차 상태의 확정 기준과 고객지원 검토자를 확인해야 합니다.', ['검토 담당'])) } }),
    person('DB-109', '서유진', '물류운영', '대리', '출고 변경 기록과 중복 처리 확인', '주 1회 정도', ['변경 기록의 추적을 살펴보고 싶음'], 'v2 재제출. 원문 보존과 요청 ID 기준을 추가해 실습 범위를 좁혔다.', { submissions: [{ version: 1, answers: all(answered('같은 출고 변경 요청을 두 사람이 시트에 입력했습니다.'), answered('기존 출고 행과 새 요청 메일을 대조해 중복인지 물어봅니다.'), answered('같은 건인지 확인하는 데 시간이 걸립니다.'), answered('중복 입력이 자동으로 없어지면 좋겠습니다.'), answered('기존 행을 수정해도 되는지 확인해야 합니다.', ['자료 확인'])) }, { version: 2, answers: all(answered('같은 출고 변경 요청을 두 사람이 시트에 입력했습니다.'), answered('기존 출고 행과 새 요청 메일을 대조해 중복인지 물어봅니다.'), answered('원문을 지우면 어떤 변경 요청이 먼저 왔는지 알기 어렵습니다.'), answered('원문은 남기고 요청 ID가 같은 건을 검토 대기에 모아 사람이 비교하면 좋겠습니다.'), answered('요청 ID 부여 기준과 원본 수정 권한을 확인해야 합니다.', ['자료 확인', '공유 권한'])) }] }),
    person('DB-110', '최지우', '고객지원', '사원', '반품 문의 접수와 주문 정보·증빙 확인', '월 1~2회', ['문의 답변에 필요한 정보를 살펴보고 싶음'], '부분 제출. 문의가 정보 누락인지 정책 해석인지 미정이며 답변 자동화는 아직 범위를 정하지 않았다.', { submissions: [{ version: 1, answers: { work: answered('반품 문의를 받고 주문번호와 사진이 있는지 다시 확인했습니다.'), flow: answered('문의 내용을 접수 시트에 적고 주문번호를 찾은 뒤 증빙이 빠지면 고객에게 추가 확인을 요청합니다.'), friction: answered('정보가 빠진 문의와 반품 가능 여부를 판단해야 하는 문의가 섞여 있습니다.'), goal: unknown() } }] }),
    person('DB-111', '백수현', '고객지원', '과장', '문의 이관 시 상태·검토자 기록', '주 1회 정도', ['이관 상태의 기준을 살펴보고 싶음'], '첫 제출. 고객 답변 자동 발송은 범위 밖으로 표시했다.', { submissions: [{ version: 1, answers: all(answered('납기 문의를 구매팀에 넘긴 뒤 고객이 다시 전화해 현재 상태를 확인했습니다.'), answered('접수 시트의 상태와 구매팀 메시지를 대조하고 고객에게 알릴 내용을 검토합니다.'), answered('구매 회신을 기다리는 건이 완료로 보이면 고객에게 잘못 안내할 수 있습니다.'), answered('대기·확인 완료 상태와 검토한 사람이 분명히 남으면 좋겠습니다.'), answered('고객에게 발송하는 단계는 이번 실습 밖에 두고, 내부 검토자를 확인해야 합니다.', ['검토 담당'])) }] }),
    person('DB-112', '문재희', '고객지원', '팀장', '고객지원 검토 기준과 팀 간 이관 관리', '주 1회 정도', ['사람 검토의 범위를 살펴보고 싶음'], 'v2 재제출. 막연한 AI 답변 기대를 사람 검토가 필요한 안내 초안으로 바꿨고 정책 판단 자동화는 보류했다.', { submissions: [{ version: 1, answers: all(answered('반품 문의가 늘어 담당자에게 답변 예시를 다시 전달했습니다.'), answered('문의 내용을 보고 기준 문서를 찾은 뒤 담당자가 답변을 씁니다.'), answered('담당자마다 표현이 다릅니다.'), answered('AI가 문의에 바로 답하면 좋겠습니다.'), unknown()) }, { version: 2, answers: all(answered('반품 문의가 늘어 담당자에게 답변 예시를 다시 전달했습니다.'), answered('접수 내용에서 주문번호·사유·증빙 유무를 확인하고, 정책 적용은 담당자가 판단합니다.'), answered('정보 누락과 정책 판단이 섞이면 AI 초안을 바로 고객에게 보낼 수 없습니다.'), answered('빠진 정보의 확인 초안만 만들고 팀원이 검토하는 범위를 먼저 시험하면 좋겠습니다.'), answered('정책 해석·반품 승인·고객 자동 발송은 보류하고, 검토 책임자를 정해야 합니다.', ['검토 담당', '범위 확인'])) }] }),
  ],
};
