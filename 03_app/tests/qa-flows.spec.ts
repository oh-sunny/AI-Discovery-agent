import {test, expect, type Page, type APIRequestContext} from '@playwright/test';
import type {ParticipantState} from '../src/shared/contracts';

const scratch = process.env.DISCOVERY_TEST_ARTIFACT_DIR!;
async function enroll(request: APIRequestContext, suffix: string) {
  expect((await request.post('/api/auth/admin', {data: {code: process.env.ADMIN_ACCESS_CODE}})).ok()).toBe(true);
  const trainings=await (await request.get('/api/admin/trainings')).json();
  const demo={trainingId:trainings.find((t:{id:string})=>t.id==='demo-daon-b2b-automation-2026').id};
  const result = await request.post(`/api/admin/trainings/${demo.trainingId}/participants`, {data: {name: `가상 QA ${suffix}`, team: '검토팀', position: '담당', phoneLast4: '0007', employeeId: `QA-${suffix}-${Date.now()}`}});
  expect(result.status()).toBe(201);
  return {demo, ...await result.json()};
}
async function enter(page: Page, person: {code:string; participant:{company:string;name:string}}) {
  await page.goto('/');
  await page.getByLabel('참가자 코드').fill(person.code);

  await page.getByLabel('이름',{exact:true}).fill(person.participant.name);
  await page.getByLabel('휴대전화번호 뒤 4자리').fill('0007');
  await page.getByLabel('참가자 코드').press('Enter');
  await expect(page.getByRole('heading', {name: '본인에게 안내된 교육이 맞나요?'})).toBeVisible();
  await expect(page.locator('#answer')).toHaveCount(0);
  await page.getByRole('button', {name: '제 정보가 맞습니다 · 계속하기'}).click();
  await beginExploration(page);
}
async function beginExploration(page:Page) {
  await page.getByRole('button',{name:'탐색 시작하기',exact:true}).click();
  await resumeEditing(page);
}
async function resumeEditing(page:Page) {
  const frequency=page.getByRole('group',{name:'지난 일주일간 AI 사용일수'});
  const bridge=page.getByRole('button',{name:'업무 살펴보기',exact:true});
  const answer=page.locator('#answer');
  await expect(frequency.or(bridge).or(answer).first()).toBeVisible();
  if(await frequency.isVisible()){
    await page.getByRole('button',{name:'다음',exact:true}).click();
    await expect(page.getByLabel('참여 계기 (선택)',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'다음',exact:true}).click();
    await expect(bridge).toBeVisible();
  }
  if(await bridge.isVisible())await bridge.click();
  await expect(answer).toBeVisible();
}
async function saved(page: Page) {await expect(page.locator('.footer-meta [role="status"]')).toHaveText('초안 임시저장됨');}
async function next(page: Page) {await page.getByRole('button', {name: '다음', exact: true}).click(); await saved(page);}
async function review(page: Page) {
  for (let i = 0; i < 6 && await page.getByRole('button', {name: '다음', exact: true}).count(); i++) await next(page);
  await expect(page.getByRole('heading', {name: '작성한 업무변화 탐색 내용을 확인해 주세요'})).toBeVisible();
}
async function state(page: Page) {return await (await page.request.get('/api/participant/state')).json() as ParticipantState;}

test('QA desktop empty identity entry, natural answer, persistent chat DOM/scroll, keyboard help, fresh-context restoration and versioned submissions', async ({page, browser, request}) => {
  test.setTimeout(60_000);
  const person = await enroll(request, 'resume');
  await enter(page, person);
  await expect(page.locator('.left-panel textarea')).toHaveCount(1);
  await expect(page.locator('#answer')).toHaveValue('');
  await expect(page.locator('.chat-panel')).toBeVisible();
  for (const width of [1280, 1440]) {
    await page.setViewportSize({width, height: 900});
    const layout = await page.evaluate(async () => {
      await document.fonts.ready;
      const left = document.querySelector('.left-panel')!.getBoundingClientRect();
      const chat = document.querySelector('.chat-panel')!.getBoundingClientRect();
      const send = document.querySelector('.compose-row button')!.getBoundingClientRect();
      const size = (selector:string) => parseFloat(getComputedStyle(document.querySelector(selector)!).fontSize);
      return {loaded: [...document.fonts].some(f => f.family.includes('SUIT') && f.status === 'loaded'), overflow: document.documentElement.scrollWidth > innerWidth, left: {x:left.x,right:left.right}, chat: {x:chat.x,right:chat.right}, sendBottom: send.bottom, height: innerHeight, lead:size('.stage-lead'), answer:size('#answer'), help:size('#chat-draft')};
    });
    expect(layout.loaded).toBe(true); expect(layout.overflow).toBe(false); expect(layout.chat.x).toBeGreaterThanOrEqual(layout.left.right - 1); expect(layout.chat.right).toBeLessThanOrEqual(width); expect(layout.sendBottom).toBeLessThanOrEqual(layout.height);
    expect(layout.lead).toBeGreaterThanOrEqual(16); expect(layout.answer).toBeGreaterThanOrEqual(16); expect(layout.help).toBeGreaterThanOrEqual(16);
    await page.screenshot({path: `${scratch}/resumed-qa-participant-${width}.png`});
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  expect(await page.locator('.stage').evaluate(node=>getComputedStyle(node).animationName)).toBe('none');
  await page.locator('#answer').fill('가상 점검표의 같은 접수번호를 사람이 찾아 확인합니다.'); await saved(page);
  expect((await state(page)).messages).toHaveLength(0);
  for (let i = 0; i < 4; i++) {
    await page.locator('#chat-draft').fill(`다른 사례를 알려 주세요 ${i}`);
    await page.locator('#chat-draft').press('Enter');
    await expect(page.locator('.chat-message')).toHaveCount(i + 1);
    await saved(page);
  }
  const chatNode = await page.locator('.chat-panel').elementHandle();
  const longDraft = Array.from({length: 20}, (_, i) => `아직 보내지 않은 메모 ${i}`).join('\n');
  await page.locator('#chat-draft').fill(longDraft); await saved(page);
  const scroll = await page.evaluate(() => {
    const list = document.querySelector<HTMLElement>('.chat-scroll')!;
    const input = document.querySelector<HTMLTextAreaElement>('#chat-draft')!;
    list.scrollTop = 31; input.scrollTop = 28;
    return {list: list.scrollTop, input: input.scrollTop};
  });
  expect(scroll.list).toBeGreaterThan(0); expect(scroll.input).toBeGreaterThan(0);
  await next(page);
  expect(await chatNode!.evaluate(el => el === document.querySelector('.chat-panel'))).toBe(true);
  await expect(page.locator('#chat-draft')).toHaveValue(longDraft);
  expect(await page.locator('.chat-scroll').evaluate(el => el.scrollTop)).toBe(scroll.list);
  expect(await page.locator('#chat-draft').evaluate(el => el.scrollTop)).toBe(scroll.input);
  await expect(page.locator('.left-panel textarea')).toHaveCount(1);
  await page.locator('#answer').fill('시트에서 접수번호를 찾고 동료와 확인한 뒤 한 번에 기록합니다.'); await saved(page);
  const before = await state(page); expect(before.draft.step).toBe('flow'); expect(before.submissions).toHaveLength(0);
  const fresh = await browser.newContext();
  try {
    const resumed = await fresh.newPage(); await enter(resumed, person);
    await next(resumed);
    await expect(resumed.locator('#answer')).toHaveValue(before.draft.answers.flow!.text);
    await expect(resumed.locator('#chat-draft')).toHaveValue(longDraft);
    await expect(resumed.locator('.chat-message')).toHaveCount(4);
    await review(resumed);
    await resumed.getByRole('button', {name: '최종 제출하기', exact: true}).click();
    await expect(resumed.getByRole('heading',{name:'제출되었습니다!',exact:true})).toBeVisible();
    await expect(resumed.locator('#answer, .work-shell')).toHaveCount(0);
    await resumed.getByRole('button',{name:'제출 내용 수정하기'}).click();
    await resumeEditing(resumed); await review(resumed);
    await resumed.getByRole('button', {name: '수정 내용 최종 제출', exact: true}).click();
    await expect(resumed.getByText('같은 내용으로 이미 제출한 결과 카드 v1입니다.')).toBeVisible();
    await expect(resumed.getByRole('heading',{name:'제출되었습니다!'})).toHaveCount(0);
    expect((await state(resumed)).submissions).toHaveLength(1);
    await resumed.locator('.review-list .edit-link').first().click();
    await resumed.locator('#answer').fill('다시 직접 고친 업무 원문'); await saved(resumed);
    let current = await state(resumed);
    expect(current.submissions[0].answers.work!.text).toBe(before.draft.answers.work!.text);
    expect(current.draft.answers.work!.text).toBe('다시 직접 고친 업무 원문');
    await resumed.reload();
    await expect(resumed.getByRole('heading',{name:'수정 초안이 있습니다'})).toBeVisible();
    await resumed.getByText('제출한 결과 카드 v1 보기').click();
    await expect(resumed.locator('.submitted-details')).toContainText(before.draft.answers.work!.text);
    await expect(resumed.locator('.submitted-details')).not.toContainText('다시 직접 고친 업무 원문');
    await resumed.getByRole('button',{name:'수정 초안 이어쓰기'}).click();
    await resumeEditing(resumed);
    await expect(resumed.locator('#answer')).toHaveValue('다시 직접 고친 업무 원문');
    await review(resumed);
    await resumed.route('**/api/participant/submit', route => route.fulfill({status:503,json:{error:'잠시 후 다시 제출해 주세요.',code:'UNAVAILABLE'}}), {times:1});
    await resumed.getByRole('button',{name:'수정 내용 최종 제출'}).click();
    await expect(resumed.getByRole('alert')).toContainText('잠시 후 다시 제출해 주세요.');
    await expect(resumed.getByRole('heading',{name:'제출되었습니다!'})).toHaveCount(0);
    expect((await state(resumed)).submissions).toHaveLength(1);
    await resumed.getByRole('button', {name: '수정 내용 최종 제출', exact: true}).click();
    await expect(resumed.getByRole('heading',{name:'제출되었습니다!',exact:true})).toBeVisible();
    current = await state(resumed); expect(current.submissions.map(s => s.version)).toEqual([1,2]);
    await resumed.screenshot({path: `${scratch}/resumed-qa-submitted-v2.png`});
    await resumed.reload();
    await expect(resumed.getByRole('heading',{name:'제출되었습니다!'})).toBeVisible();
    await expect(resumed.getByText('제출한 결과 카드 v2 보기')).toBeVisible();
  } finally {await fresh.close();}
});

test('QA admin typo then semantic publication preserves answers and prior wording; closed training remains navigable', async ({page, browser, request}) => {
  test.setTimeout(60_000);
  expect((await request.post('/api/auth/admin', {data:{code:process.env.ADMIN_ACCESS_CODE}})).ok()).toBe(true);
  const title = `가상 QA 변경 검증 ${Date.now()}`;
  const training = await (await request.post('/api/admin/trainings', {data:{title,company:'가상 변경 회사',schedule:'2027년 3월 8일 오후 2시'}})).json();
  const path = `/api/admin/trainings/${training.id}`;
  expect((await request.post(`${path}/publish`, {data:{changes:{}}})).ok()).toBe(true);
  const person = await (await request.post(`${path}/participants`, {data:{name:'가상 원문 보존',team:'검토팀',position:'담당',phoneLast4:'0007',employeeId:'QA-CHANGES'}})).json();
  const context = await browser.newContext();
  try {
    const participant = await context.newPage(); await enter(participant, person);
    const originalQuestion = await participant.locator('#stage-title').textContent();
    await participant.locator('#answer').fill('질문이 바뀌어도 보존해야 하는 직접 업무 원문'); await next(participant);
    await participant.locator('#answer').fill('동료에게 확인한 뒤 정리하는 직접 순서'); await saved(participant); await review(participant);
    await participant.getByRole('button', {name:'최종 제출하기',exact:true}).click();
    await expect(participant.getByRole('heading',{name:'제출되었습니다!',exact:true})).toBeVisible();
    await expect(participant.locator('.completion-training')).toContainText('2027년 3월 8일 오후 2시');
    const original = await state(participant);
    expect(original.submissions[0].answers.readiness).toBeUndefined();
    await page.goto('/admin'); await page.getByLabel('관리자 인증 코드').fill(process.env.ADMIN_ACCESS_CODE!); await page.getByRole('button',{name:'로그인',exact:true}).click();
    await page.locator('.training-table tbody tr').filter({hasText:title}).getByRole('button',{name:'교육 열기 →'}).click();
    await page.getByRole('button',{name:'질문지',exact:true}).click();
    const flow = page.locator('.question-edit').nth(1);
    await flow.getByRole('textbox',{name:'질문 문구',exact:true}).fill('그 일은 지금 어떻게 하고 계신가요?');
    await page.getByRole('button',{name:'초안 저장',exact:true}).click();
    await expect(page.getByText(/질문 초안을 저장했습니다/)).toBeVisible();
    await flow.getByRole('radio',{name:'표현만 수정'}).check();
    await flow.getByRole('textbox',{name:'변경 이유'}).fill('같은 뜻으로 표현만 정돈');
    await expect(flow.getByRole('radio',{name:'표현만 수정'})).toBeChecked();
    await page.getByRole('button',{name:'질문지 확정',exact:true}).click();
    await expect(page.getByText(/질문지를 확정했습니다/)).toBeVisible();
    let changed = await state(participant);
    expect(changed.pendingChanges).toEqual([]);
    expect(changed.training.questions.find(q=>q.id==='flow')?.semanticRevision).toBe(1);
    expect(changed.draft.answers).toEqual(original.draft.answers);
    const work = page.locator('.question-edit').first();
    await work.getByRole('textbox',{name:'질문 문구',exact:true}).fill('지난달 맡았던 점검 업무 한 건은 무엇인가요?');
    await page.getByRole('button',{name:'초안 저장',exact:true}).click();
    await expect(page.getByText(/질문 초안을 저장했습니다/)).toBeVisible();
    await work.getByRole('radio',{name:'질문 의미 변경'}).check();
    await work.getByRole('textbox',{name:'변경 이유'}).fill('대상 시점을 지난달로 바꿈');
    await page.getByRole('button',{name:'질문지 확정',exact:true}).click(); await expect(page.getByText(/질문지를 확정했습니다/)).toBeVisible();
    changed = await state(participant);
    expect(changed.pendingChanges).toEqual(['work']); expect(changed.submissions).toEqual(original.submissions);
    await participant.reload(); await participant.getByRole('button',{name:'제출 내용 수정하기',exact:true}).click();
    await resumeEditing(participant); await review(participant);
    await expect(participant.getByRole('button',{name:'수정 내용 최종 제출',exact:true})).toBeEnabled();
    await participant.locator('.review-list .edit-link').first().click();
    await expect(participant.locator('.change-card')).toContainText(originalQuestion!);
    await expect(participant.locator('.change-card')).toContainText('대상 시점을 지난달로 바꿈');
    await expect(participant.locator('#answer')).toHaveValue('질문이 바뀌어도 보존해야 하는 직접 업무 원문');
    await participant.locator('#answer').fill('새 질문을 읽고 참가자가 직접 보완한 업무'); await saved(participant);
    await participant.getByText('질문 변경 전 원문 보기',{exact:true}).click();
    await expect(participant.getByText(/보존된 답: 질문이 바뀌어도 보존해야 하는 직접 업무 원문/)).toBeVisible();
    await participant.screenshot({path:`${scratch}/resumed-qa-question-change-preserved.png`});
    await review(participant); await participant.getByRole('button',{name:'수정 내용 최종 제출',exact:true}).click(); await expect(participant.getByRole('heading',{name:'제출되었습니다!',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'교육 설정',exact:true}).click(); await page.getByRole('checkbox',{name:'설문 수동 마감'}).check(); await page.getByRole('button',{name:'설정 저장',exact:true}).click(); await expect(page.getByText('교육 설정을 저장했습니다.',{exact:true})).toBeVisible();
    await participant.reload();
    await expect(participant.getByRole('button',{name:'제출 내용 수정하기'})).toHaveCount(0);
    await participant.getByRole('button',{name:'작성 내용 열람하기'}).click();
    await resumeEditing(participant); await review(participant);
    await expect(participant.getByRole('button',{name:'수정 내용 최종 제출',exact:true})).toBeDisabled();
    await participant.locator('.review-list .edit-link').first().click(); await expect(participant.locator('#answer')).toBeDisabled(); await expect(participant.locator('#chat-draft')).toBeDisabled();
    const closedWrites: string[] = [];
    participant.on('request', request => {if(request.url().includes('/api/participant/') && request.method() !== 'GET') closedWrites.push(request.url());});
    await next(participant); await expect(participant.locator('#answer')).toHaveValue('동료에게 확인한 뒤 정리하는 직접 순서');
    expect(closedWrites).toEqual([]);
    await expect(participant.locator('.save-error')).toHaveCount(0);
    await participant.screenshot({path:`${scratch}/resumed-qa-closed-readable.png`});
  } finally {await context.close();}
});

test('QA empty final submit is rejected, explicit deferral is allowed and delayed help remains bound to the original question without answer autofill', async ({page, request}) => {
  const person = await enroll(request, 'empty-race'); await enter(page, person);
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => {release = resolve;});
  let accepted: () => void = () => {};
  const received = new Promise<void>(resolve => {accepted = resolve;});
  await page.route('**/api/participant/chat/stream', async route => {const response = await route.fetch(); accepted(); await gate; await route.fulfill({response});});
  await page.locator('#chat-draft').fill('도움 대화의 사실은 제출 답안이 아닙니다');
  await page.locator('#chat-draft').press('Enter'); await received;
  await next(page);
  release();
  await expect(page.locator('.chat-message')).toHaveCount(1);
  await expect(page.locator('#answer')).toHaveValue('');
  const after = await state(page);
  expect(after.messages[0].questionId).toBe('work'); expect(after.messages[0].answerSnapshot).toBe(''); expect(after.draft.answers).toEqual({});
  await expect(page.locator('.chat-meta')).toContainText('살펴볼 반복 업무');
  await page.getByRole('button', {name: '이전', exact: true}).click(); await page.locator('#answer').fill('도움 뒤 본인이 수정한 원문'); await saved(page);
  await expect(page.locator('.chat-meta')).toContainText(/수정 전 답|당시 답변 기준/);
  expect((await state(page)).messages).toHaveLength(1);
  await page.locator('#answer').fill(''); await saved(page);
  await review(page); await page.getByRole('button', {name: '최종 제출하기', exact: true}).click();
  await expect(page.locator('.save-error')).toContainText('한 가지를 남겨 주세요');
  const empty=await state(page);expect(empty.submissions).toHaveLength(0);
  const rejected=await page.request.post('/api/participant/submit',{data:{expectedVersion:empty.draft.version,idempotencyKey:crypto.randomUUID()}});
  expect(rejected.status()).toBe(422);
  await page.locator('.review-list>div').filter({hasText:'바라는 변화'}).getByRole('button',{name:'수정',exact:true}).click();
  await page.getByRole('button',{name:'아직 바라는 변화를 정하지 못했어요',exact:true}).click();await saved(page);await review(page);
  await page.getByRole('button',{name:'최종 제출하기',exact:true}).click();
  await expect(page.getByRole('heading',{name:'제출되었습니다!',exact:true})).toBeVisible();
  const submitted = (await state(page)).submissions[0];
  expect(submitted.answers.goal?.mode).toBe('unknown');
  expect(Object.values(submitted.answers).every(a => !a?.text)).toBe(true);
  expect(JSON.stringify(submitted).includes('도움 대화의 사실')).toBe(false);
});

test('QA administrator creates, edits, first-publishes and enrolls a new code through real UI', async ({page}) => {
  await page.goto('/admin'); await page.getByLabel('관리자 인증 코드').fill(process.env.ADMIN_ACCESS_CODE!); await page.getByRole('button',{name:'로그인',exact:true}).click();
  await page.getByRole('button',{name:'새 교육 등록',exact:true}).click();
  const form = page.locator('.admin-create-panel');
  const title = `가상 QA 신규 교육 ${Date.now()}`;
  await form.getByLabel('교육명', {exact:true}).fill(title); await form.getByLabel('교육 회사', {exact:true}).fill('가상 QA 회사'); await form.getByLabel('교육 소개', {exact:true}).fill('직접 만든 교육 요약');
  await form.getByRole('button', {name:'교육 등록', exact:true}).click();
  await expect(page.locator('.admin-heading h1')).toHaveText(title);
  await page.getByRole('button', {name:'교육 설정', exact:true}).click();
  await page.locator('.admin-main').getByRole('textbox', {name:'배울 수 있는 범위', exact:true}).fill('가상 문서 한 건의 검토');
  await page.getByRole('button', {name:'설정 저장', exact:true}).click();
  await expect(page.getByText('교육 설정을 저장했습니다.', {exact:true})).toBeVisible();
  await page.getByRole('button',{name:'커리큘럼',exact:true}).click();
  await page.getByRole('button',{name:'과정 추가',exact:true}).click();
  const course=page.locator('.curriculum-item').last();
  await course.getByLabel('과정명',{exact:true}).fill('가상 업무 자동화 실습');
  await course.getByLabel('실습·활동',{exact:true}).fill('합성 문서 비교');
  await page.getByRole('button',{name:'커리큘럼 저장',exact:true}).click();
  await expect(page.getByText('커리큘럼을 저장했습니다.',{exact:true})).toBeVisible();
  await expect(page.getByLabel('과정명',{exact:true}).last()).toHaveValue('가상 업무 자동화 실습');
  await page.getByRole('button', {name:'질문지', exact:true}).click();
  await page.getByRole('button', {name:'질문지 확정', exact:true}).click();
  await expect(page.getByText(/질문지를 확정했습니다/)).toBeVisible();
  await page.getByRole('button', {name:'대상자 · 코드', exact:true}).click();
  await page.getByLabel('이름', {exact:true}).fill('가상 새 참가자'); await page.getByLabel('팀', {exact:true}).fill('가상팀'); await page.getByLabel('직책', {exact:true}).fill('담당'); await page.getByLabel('사번', {exact:true}).fill('QA-UI-NEW');
  await page.getByLabel('휴대전화번호 뒤 4자리',{exact:true}).fill('0007');
  await page.getByRole('button', {name:'배정하고 개인 코드 발급', exact:true}).click();
  await expect(page.locator('.code-box code')).toBeVisible();
  const code = (await page.locator('.code-box code').textContent())!;
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.screenshot({path:`${scratch}/resumed-qa-admin-new-roster.png`,fullPage:true});
  await page.getByRole('button', {name:'로그아웃',exact:true}).click();
  await page.waitForURL('/'); await expect(page.getByLabel('참가자 코드')).toBeVisible(); await enter(page, {code, participant:{company:'가상 QA 회사',name:'가상 새 참가자'}});
  expect((await state(page)).training.title).toBe(title); await expect(page.locator('#answer')).toBeEnabled();
});

test('QA failed save keeps typed text for retry and stale second tab cannot overwrite server draft', async ({page, request}) => {
  const person = await enroll(request, 'save-conflict'); await enter(page, person);
  await page.route('**/api/participant/draft', route => route.abort('failed'), {times:1});
  await page.locator('#answer').fill('연결 실패 때에도 보존되는 직접 입력');
  await expect(page.locator('.footer-meta [role="status"]')).toHaveText('임시저장 실패');
  await expect(page.locator('#answer')).toHaveValue('연결 실패 때에도 보존되는 직접 입력');
  expect((await state(page)).draft.answers.work).toBeUndefined();
  await page.getByRole('button',{name:'다시 저장',exact:true}).click(); await saved(page);
  expect((await state(page)).draft.answers.work?.text).toBe('연결 실패 때에도 보존되는 직접 입력');
  const stale = await page.context().newPage();
  await stale.goto('/'); await stale.getByRole('button',{name:'제 정보가 맞습니다 · 계속하기',exact:true}).click();await beginExploration(stale);
  await expect(stale.locator('#answer')).toHaveValue('연결 실패 때에도 보존되는 직접 입력');
  await page.locator('#answer').fill('첫 탭에서 서버에 먼저 저장한 새 원문'); await saved(page);
  await stale.locator('#answer').fill('두 번째 탭에서 경합한 원문');
  await expect(stale.locator('.footer-meta [role="status"]')).toHaveText('저장 충돌 · 입력 유지');
  await expect(stale.locator('#answer')).toHaveValue('두 번째 탭에서 경합한 원문');
  expect((await state(stale)).draft.answers.work?.text).toBe('첫 탭에서 서버에 먼저 저장한 새 원문');
  await stale.screenshot({path:`${scratch}/resumed-qa-save-conflict.png`});
  await stale.getByRole('button',{name:'서버 초안 다시 불러오기',exact:true}).click();
  await expect(stale.locator('#answer')).toHaveValue('첫 탭에서 서버에 먼저 저장한 새 원문');
  await stale.close();
});
