import { expect, test, type Page } from '@playwright/test';
import { DISCOVERY_QUESTIONS, type ChatMessage, type Draft, type Submission } from '../src/shared/contracts';

const questions = Object.entries(DISCOVERY_QUESTIONS).map(([id, copy]) => ({ id, ...copy, revision: 1, semanticRevision: 1 }));
const legacyProfile = { frequency: '4~11회', motivations: ['합성 기존 계기'] };

async function participantApi(page: Page, options: { signedIn?: boolean; profile?: boolean; messages?: ChatMessage[]; adapter?: ChatMessage['adapter']; draft?: Draft; submissions?: Submission[] } = {}) {
  let signedIn = options.signedIn ?? true;
  let draft: Draft = options.draft ?? {
    version: 0, answers: {}, step: 'work', chatDraft: '', updatedAt: '2026-12-01T00:00:00Z',
  };
  const submissions: Submission[] = options.submissions ?? [];
  const training = {
    id: 'synthetic', title: '합성 교육', company: '합성 회사', schedule: '2027년 1월 5일 10시',
    collectProfile: Boolean(options.profile), objectives: '관리자용 목표 원문', summary: '합성 교육 소개',
    scope: '합성 교육 범위', curriculum: [], sources: [], questions,
    participantCopy: { intro: '교육 전에 경험을 들려주세요.', transition: '평소 자주 하는 일을 떠올려 주세요.', completion: '교육 준비에 참고하겠습니다.' },
  };
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({ json: { role: signedIn ? 'participant' : null } });
    if (path === '/api/auth/participant') {
      expect(route.request().postDataJSON()).toEqual({ code: '001234', name: '합성 참가자', phoneLast4: '0042' });
      signedIn = true;
      return route.fulfill({ json: { role: 'participant' } });
    }
    if (path === '/api/participant/state') return route.fulfill({ json: {
      participant: { name: '합성 참가자', company: training.company, team: '합성 팀', ...legacyProfile },
      training, draft, submissions, messages: options.messages ?? [], pendingChanges: [], readOnly: false,
      chatAdapter: options.adapter ?? 'mock',
    } });
    if (path === '/api/participant/draft') {
      const { expectedVersion, ...contents } = route.request().postDataJSON();
      expect(expectedVersion).toBe(draft.version);
      draft = { ...draft, ...contents, version: draft.version + 1 };
      return route.fulfill({ json: draft });
    }
    if (path === '/api/participant/submit') {
      const submission = {
        id: 'synthetic-submission', version: 1, submittedAt: draft.updatedAt, answers: draft.answers,
        questions: questions as Submission['questions'], questionVersion: 1, profile: draft.profile ?? legacyProfile, fixture: true,
      };
      submissions.push(submission);
      return route.fulfill({ json: submission });
    }
    if (path === '/api/participant/events') return route.fulfill({ json: { ok: true } });
    return route.fulfill({ status: 404, json: { error: '합성 API에 없는 경로', code: 'NOT_FOUND' } });
  });
  return { get draft() { return draft; }, submissions };
}

async function start(page: Page) {
  await page.getByRole('button', { name: '제 정보가 맞습니다 · 계속하기' }).click();
  await page.getByRole('button', { name: '탐색 시작하기' }).click();
}

const next = (page: Page) => page.getByRole('button', { name: '다음', exact: true }).click();

function delayedResponse() {
  let release = () => {};
  let markReceived = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const received = new Promise<void>(resolve => { markReceived = resolve; });
  return { release, markReceived, gate, received };
}

test('leading zeros are kept and participant login sends three fields', async ({ page }) => {
  await participantApi(page, { signedIn: false });
  await page.goto('/');
  await expect(page.getByLabel('회사명')).toHaveCount(0);
  await page.getByLabel('참가자 코드', { exact: true }).fill('001234');
  await page.getByLabel('이름', { exact: true }).fill('합성 참가자');
  await page.getByLabel('휴대전화번호 뒤 4자리').fill('0042');
  await page.getByRole('button', { name: '계속하기', exact: true }).click();
  await expect(page.getByRole('heading', { name: '본인에게 안내된 교육이 맞나요?' })).toBeVisible();
});

test('participant copy and new profile are used while earlier values and multiple work choices are retained', async ({ page }) => {
  const api = await participantApi(page, { profile: true });
  await page.goto('/');
  await page.getByRole('button', { name: '제 정보가 맞습니다 · 계속하기' }).click();
  await expect(page.locator('.training-intro')).toContainText('교육 전에 경험을 들려주세요.');
  await expect(page.locator('.training-intro')).not.toContainText('관리자용 목표 원문');
  await page.getByRole('button', { name: '탐색 시작하기' }).click();
  await expect(page.getByRole('heading', { name: '지난 일주일간, 업무에서 AI를 사용한 날은 며칠인가요?' })).toBeVisible();
  await expect(page.getByText(/기존 응답.*4~11회/)).toBeVisible();
  const options = page.getByRole('group', { name: '지난 일주일간 AI 사용일수' });
  await expect(options.getByRole('button')).toHaveText(['0일', '1~2일', '3~4일', '5~7일']);
  await expect(options.locator('[aria-pressed="true"]')).toHaveCount(0);
  await next(page);
  expect(api.draft.profile).toBeUndefined();
  expect(api.draft.version).toBe(0);
  await expect(page.getByText(/기존 응답.*합성 기존 계기/)).toBeVisible();
  const motivation = page.getByLabel('참여 계기 (선택)');
  await expect(motivation).toHaveValue('');
  await motivation.fill('새 문항의 합성 응답');
  await page.getByRole('button', { name: '이전', exact: true }).click();
  await options.getByRole('button', { name: '3~4일', exact: true }).click();
  await next(page);
  await expect(motivation).toHaveValue('새 문항의 합성 응답');
  await page.reload();
  await start(page);
  await expect(page.getByRole('heading', { name: '지난 일주일간, 업무에서 AI를 사용한 날은 며칠인가요?' })).toBeVisible();
  await next(page);
  await expect(motivation).toHaveValue('새 문항의 합성 응답');
  await next(page);
  await expect(page.getByText('평소 자주 하는 일을 떠올려 주세요.')).toBeVisible();
  await page.getByRole('button', { name: '업무 살펴보기', exact: true }).click();
  await expect(page.getByText(/떠올리는 데 참고.*여러 항목에 걸쳐도/)).toBeVisible();
  const choices = page.getByRole('group', { name: '반복 업무 선택' }).getByRole('button');
  await choices.nth(0).click();
  await choices.nth(2).click();
  for (let step = 0; step < 4; step++) await next(page);
  await page.getByRole('button', { name: '최종 제출하기', exact: true }).click();
  await expect(page.getByRole('heading', { name: '제출되었습니다!' })).toBeVisible();
  await expect(page.locator('.completion')).toContainText('교육 준비에 참고하겠습니다.');
  await expect(page.locator('.completion')).toContainText('2027년 1월 5일 10시');
  await expect(page.locator('.completion')).not.toContainText('관리자용 목표 원문');
  await expect(page.locator('.completion-heading')).toHaveCSS('text-align', 'center');
  await expect(page.locator('.completion-training')).toHaveCSS('text-align', 'start');
  await page.getByText('제출한 결과 카드 v1 보기').click();
  await expect(page.locator('.submitted-details')).toContainText('4~11회');
  await expect(page.locator('.submitted-details')).toContainText('합성 기존 계기');
  expect(api.submissions[0].answers.work?.selections).toEqual(['정보를 모아 정리하는 일', '내용을 작성·전달하는 일']);
  expect(api.submissions[0].profile).toEqual({
    frequency: '3~4일', frequencyVersion: 'weekly-days-v2', legacyFrequency: '4~11회',
    motivations: ['합성 기존 계기'], motivationText: '새 문항의 합성 응답', profileVersion: 2,
  });
});

test('reentry starts at saved profile and first work card without changing the draft', async ({ page }) => {
  const saved: Draft = {
    version: 26, step: 'flow', profileStep: 'done', chatDraft: '저장된 대화 초안', updatedAt: '2026-12-01T00:00:00Z',
    profile: { frequency: '3~4일', frequencyVersion: 'weekly-days-v2', motivations: [], motivationText: '합성 참여 이유', profileVersion: 2 },
    answers: { work: { text: '합성 업무 원문', mode: 'answered', questionRevision: 1 } },
  };
  const api = await participantApi(page, { profile: true, draft: saved });
  await page.goto('/');
  await start(page);
  await expect(page.getByRole('heading', { name: '지난 일주일간, 업무에서 AI를 사용한 날은 며칠인가요?' })).toBeVisible();
  await expect(page.getByRole('group', { name: '지난 일주일간 AI 사용일수' }).getByRole('button', { name: '3~4일' })).toHaveAttribute('aria-pressed', 'true');
  await next(page);
  await expect(page.getByRole('heading', { name: '이번 교육에 참여하게 된 계기가 있나요?' })).toBeFocused();
  await expect(page.getByLabel('참여 계기 (선택)')).toHaveValue('합성 참여 이유');
  await next(page);
  await page.getByRole('button', { name: '업무 살펴보기' }).click();
  await expect(page.getByRole('heading', { name: '이번 교육에서 바꿔 보고 싶은 업무는 무엇인가요?' })).toBeFocused();
  await expect(page.getByLabel('살펴볼 반복 업무 답변')).toHaveValue('합성 업무 원문');
  expect(api.draft.version).toBe(26);
  expect(api.draft.step).toBe('flow');
  expect(api.draft.profile).toEqual(saved.profile);
});

test('submitted draft edit begins with prefilled profile and preserves submission', async ({ page }) => {
  const profile = { frequency: '1~2일', frequencyVersion: 'weekly-days-v2' as const, motivations: [], motivationText: '기존 계기', profileVersion: 2 as const };
  const answers: Draft['answers'] = { work: { text: '기존 업무', mode: 'answered', questionRevision: 1 } };
  const saved: Draft = { version: 26, step: 'review', profileStep: 'done', chatDraft: '', updatedAt: '2026-12-01T00:00:00Z', profile, answers };
  const submission: Submission = { id: 'existing', version: 1, submittedAt: '2026-12-01T00:00:00Z', answers, questions: questions as Submission['questions'], questionVersion: 1, profile, fixture: true };
  const api = await participantApi(page, { profile: true, draft: saved, submissions: [submission] });
  await page.goto('/');
  await page.getByRole('button', { name: '제출 내용 수정하기' }).click();
  await expect(page.getByRole('heading', { name: '지난 일주일간, 업무에서 AI를 사용한 날은 며칠인가요?' })).toBeVisible();
  await expect(page.getByRole('group', { name: '지난 일주일간 AI 사용일수' }).getByRole('button', { name: '1~2일' })).toHaveAttribute('aria-pressed', 'true');
  await next(page);
  await expect(page.getByLabel('참여 계기 (선택)')).toHaveValue('기존 계기');
  await next(page);
  await page.getByRole('button', { name: '업무 살펴보기' }).click();
  await expect(page.getByLabel('살펴볼 반복 업무 답변')).toHaveValue('기존 업무');
  expect(api.draft.version).toBe(26);
  expect(api.submissions).toEqual([submission]);
});

test('chat protects Korean composition, shows answer starts and preserves position across a late response', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await participantApi(page);
  await page.goto('/');
  await start(page);
  await page.getByRole('button', { name: '업무 살펴보기', exact: true }).click();
  await expect(page.getByText('모의 도움입니다. 실제 AI와 연결되어 있지 않습니다.')).toBeVisible();
  const composer = page.getByLabel('도움 요청 작성');
  const messages: ChatMessage[] = [];
  const delayed = [delayedResponse(), delayedResponse()];
  await page.route('**/api/participant/chat/stream', async route => {
    const input = route.request().postDataJSON();
    const message: ChatMessage = {
      id: `reply-${messages.length + 1}`, requestId: input.requestId, questionId: input.questionId,
      questionRevision: input.questionRevision, answerSnapshot: input.answerSnapshot, draftVersion: input.draftVersion,
      userText: input.text, response: `답변 시작 ${messages.length + 1}\n${'길게 이어지는 합성 답변입니다.\n'.repeat(45)}`,
      createdAt: '2026-12-01T00:00:00Z', adapter: 'mock',
    };
    messages.push(message);
    const delay = delayed[messages.length - 2];
    if (delay) { delay.markReceived(); await delay.gate; }
    await route.fulfill({ contentType: 'text/event-stream', body: `event: done\ndata: ${JSON.stringify(message)}\n\n` });
  });
  await composer.fill('첫째 줄');
  await composer.press('Shift+Enter');
  await composer.press('End');
  await page.keyboard.insertText('둘째 줄');
  await expect(composer).toHaveValue('첫째 줄\n둘째 줄');
  await composer.evaluate(node => {
    node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }));
    node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await expect(composer).toHaveValue('첫째 줄\n둘째 줄');
  await composer.press('Enter');
  await expect(page.locator('.bot-bubble')).toHaveCount(1);
  expect(messages).toHaveLength(1);
  expect(messages[0].userText).toBe('첫째 줄\n둘째 줄');
  const response = page.locator('.bot-bubble').first();
  const scroll = page.locator('.chat-scroll');
  const responseTop = () => response.evaluate(node => node.getBoundingClientRect().top - node.closest('.chat-scroll')!.getBoundingClientRect().top);
  await expect.poll(responseTop).toBeGreaterThanOrEqual(-1);
  expect(await responseTop()).toBeLessThan(32);

  await composer.fill('카드 이동 전 요청');
  await composer.press('Enter');
  await delayed[0].received;
  await composer.press('Enter');
  await next(page);
  const top = await scroll.evaluate(node => node.scrollTop);
  delayed[0].release();
  await expect(page.getByRole('button', { name: '새 응답 1개' })).toBeVisible();
  expect(await scroll.evaluate(node => node.scrollTop)).toBe(top);
  expect(messages).toHaveLength(2);
  expect(messages[1].questionId).toBe('work');
  await expect(page.locator('.chat-meta').last()).toContainText('이전 질문 카드');
  await expect(page.locator('#answer')).toHaveValue('');
  await page.getByRole('button', { name: '새 응답 1개' }).click();
  await expect(page.getByRole('button', { name: '새 응답 1개' })).toHaveCount(0);
  const lastTop = await page.locator('.bot-bubble').last().evaluate(node => node.getBoundingClientRect().top - node.closest('.chat-scroll')!.getBoundingClientRect().top);
  expect(lastTop).toBeLessThan(32);

  await scroll.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await composer.fill('같은 문항에서 보낸 요청');
  await composer.press('Enter');
  await delayed[1].received;
  await scroll.evaluate(node => { node.scrollTop = 120; });
  delayed[1].release();
  await expect(page.getByRole('button', { name: '새 응답 1개' })).toBeVisible();
  expect(await scroll.evaluate(node => node.scrollTop)).toBe(120);
  expect(messages[2].questionId).toBe('flow');
});

test('OpenRouter deltas are visible before completion and cancel keeps the unsent text', async ({ page }) => {
  await participantApi(page, { adapter: 'openrouter' });
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (input !== '/api/participant/chat/stream') return originalFetch(input, init);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const encode = new TextEncoder();
          controller.enqueue(encode.encode('event: delta\ndata: {"text":"확정 전 첫 증분"}\n\n'));
          init?.signal?.addEventListener('abort', () => {
            document.documentElement.dataset.streamCancelled = 'true';
            controller.error(new DOMException('취소됨', 'AbortError'));
          }, { once: true });
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    };
  });
  await page.goto('/');
  await start(page);
  await page.getByRole('button', { name: '업무 살펴보기', exact: true }).click();
  await expect(page.getByText('OpenRouter를 통해 AI가 답합니다.')).toBeVisible();
  const composer = page.getByLabel('도움 요청 작성');
  await composer.fill('다시 보낼 수 있는 합성 요청');
  await composer.press('Enter');
  await expect(page.locator('.bot-bubble')).toContainText('확정 전 첫 증분');
  await expect(page.locator('.bot-bubble')).toContainText('OpenRouter AI');
  await page.getByRole('button', { name: '요청 취소' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-stream-cancelled', 'true');
  await expect(page.getByText('도움 요청을 취소했습니다.')).toBeVisible();
  await expect(page.locator('.bot-bubble')).toHaveCount(0);
  await expect(composer).toHaveValue('다시 보낼 수 있는 합성 요청');
  await expect(page.getByRole('button', { name: '보내기', exact: true })).toBeEnabled();
});
