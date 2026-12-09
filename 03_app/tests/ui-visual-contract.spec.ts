import { expect, test, type Page } from '@playwright/test';
import type { AdminDetail } from '../src/shared/contracts';

async function loadedSuit(page: Page) {
  const font = await page.evaluate(async () => {
    await document.fonts.ready;
    return { loaded: [...document.fonts].some(f => f.family.includes('SUIT') && f.status === 'loaded'), family: getComputedStyle(document.body).fontFamily };
  });
  expect(font.loaded).toBe(true);
  expect(font.family).toContain('SUIT');
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const {root} = await cdp.send('DOM.getDocument');
    const {nodeId} = await cdp.send('DOM.querySelector', {nodeId: root.nodeId, selector: 'h1,h2'});
    const {fonts} = await cdp.send('CSS.getPlatformFontsForNode', {nodeId});
    expect(fonts.some(f => f.isCustomFont && /SUIT/i.test(f.familyName) && f.glyphCount > 0)).toBe(true);
  } finally { await cdp.detach(); }
}

async function fitsDocument(page: Page) {
  const dimensions = await page.evaluate(() => ({client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth}));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
}

test('실제 관리자 DOM의 중첩 메뉴는 기본 브라우저 버튼으로 회귀하지 않고 모든 주요 화면이 폭 안에 놓인다', async ({page}) => {
  await page.request.post('/api/auth/admin', {data: {code: process.env.ADMIN_ACCESS_CODE}});
  await page.goto('/admin?trainingId=demo-daon-b2b-automation-2026');
  await expect(page.locator('.admin-menu-group')).toHaveCount(2);
  await loadedSuit(page);
  for (const width of [1280, 1440]) {
    await page.setViewportSize({width, height: 1000});
    const styles = await page.locator('.admin-sidebar nav button').evaluateAll(nodes => nodes.map(node => {
      const s = getComputedStyle(node);
      return {appearance: s.appearance, border: s.borderStyle, radius: parseFloat(s.borderRadius), size: parseFloat(s.fontSize)};
    }));
    expect(styles.length).toBeGreaterThanOrEqual(11);
    for (const style of styles) {
      expect(style.appearance).toBe('none');
      expect(style.border).not.toBe('outset');
      expect(style.radius).toBeGreaterThan(0);
      expect(style.size).toBeGreaterThanOrEqual(14);
    }
    for (const name of ['교육 상세', '커리큘럼', '교육 설정', '참가자 안내 문구', '대상자 · 코드', '질문지', '제출 현황', 'AI 보고서']) {
      await page.getByRole('button', {name, exact: true}).click();
      await expect(page.locator('.admin-sidebar nav button[aria-current="page"]').last()).toHaveText(name);
      await fitsDocument(page);
    }
  }
  await page.getByRole('button', {name: '새 교육 등록', exact: true}).click();
  await expect(page.locator('.admin-create-panel')).toBeVisible();
  await expect(page.getByRole('region', {name: '교육 엑셀 일괄 등록'})).toBeVisible();
  await fitsDocument(page);
  const first = page.locator('.admin-sidebar nav button').first();
  await first.focus();
  await page.keyboard.press('Tab');
  const focus = await page.evaluate(() => ({visible: document.activeElement?.matches(':focus-visible'), width: parseFloat(getComputedStyle(document.activeElement!).outlineWidth)}));
  expect(focus.visible).toBe(true);
  expect(focus.width).toBeGreaterThanOrEqual(2);
});

test('같은 초기 합성 참가자로 실제 로그인하고 720px 재배치에서도 질문과 mock 대화를 사용할 수 있다', async ({page}) => {
  await page.request.post('/api/auth/admin', {data: {code: process.env.ADMIN_ACCESS_CODE}});
  const id = 'demo-daon-b2b-automation-2026';
  const detail: AdminDetail = await (await page.request.get(`/api/admin/trainings/${id}`)).json();
  const person = detail.roster.find(p => p.employeeId === 'DB-104')!;
  const issued = await page.request.post(`/api/admin/trainings/${id}/participants/${person.id}/code`, {data: {phoneLast4: '0123'}});
  expect(issued.ok()).toBe(true);
  const {code} = await issued.json();
  await page.request.post('/api/auth/logout');
  await page.goto('/');
  await loadedSuit(page);
  await page.getByLabel('참가자 코드').fill(code);
  await page.getByLabel('이름', {exact: true}).fill(person.name);
  await page.getByLabel('휴대전화번호 뒤 4자리').fill('0123');
  await page.getByRole('button', {name: '계속하기', exact: true}).click();
  await page.getByRole('button', {name: '제 정보가 맞습니다 · 계속하기'}).click();
  await page.getByRole('button', {name: '탐색 시작하기', exact: true}).click();
  await page.getByRole('button', {name: '1~2일', exact: true}).click();
  await page.getByRole('button', {name: '다음', exact: true}).click();
  await page.getByRole('button', {name: '다음', exact: true}).click();
  await page.getByRole('button', {name: '업무 살펴보기', exact: true}).click();
  // This checks reflow only; it does not claim browser UI zoom verification.
  await page.setViewportSize({width: 720, height: 500});
  await expect(page.locator('#answer')).toBeVisible();
  await page.locator('#answer').fill('합성 문의 목록에서 누락 항목을 확인합니다.');
  await page.getByRole('button', {name: '질문을 쉽게 설명해 주세요', exact: true}).click();
  await expect(page.locator('.bot-bubble').last()).toContainText('로컬 모의 코치');
  const unread = page.getByRole('button', {name: '새 응답 1개', exact: true});
  if (await unread.isVisible()) await unread.click();
  await expect(page.locator('.bot-bubble').last()).toBeInViewport();
  await fitsDocument(page);
  await page.getByRole('button', {name: '다음', exact: true}).click();
  await expect(page.locator('#answer')).toBeVisible();
  await page.setViewportSize({width: 1280, height: 1000});
  await expect(page.locator('.chat-panel')).toBeVisible();
  await fitsDocument(page);
  await page.setViewportSize({width: 1440, height: 1000});
  const previousZoom = await page.evaluate(() => {
    const previous = document.documentElement.style.zoom;
    document.documentElement.style.zoom = '2';
    return previous;
  });
  try {
    await expect(page.locator('#answer')).toBeVisible();
    await page.locator('#answer').fill('CSS 두 배 확대 상태에서도 합성 업무 순서를 입력합니다.');
    await fitsDocument(page);
    await page.getByRole('button', {name: '다음', exact: true}).click();
    await expect(page.locator('#answer')).toBeVisible();
  } finally {
    await page.evaluate(zoom => { document.documentElement.style.zoom = zoom; }, previousZoom);
  }
});
