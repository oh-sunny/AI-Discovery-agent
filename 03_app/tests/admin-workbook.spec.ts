import { expect, test, type Locator, type Page } from '@playwright/test';
import readWorkbook from 'read-excel-file/node';
import writeWorkbook from 'write-excel-file/node';
import type { AdminDetail, Training } from '../src/shared/contracts';

async function downloadInputSheet(page:Page, panel:Locator, expected:string[]) {
  const downloading = page.waitForEvent('download');
  await panel.getByRole('link', {name:/양식 다운로드/}).click();
  const stream = await (await downloading).createReadStream();
  const chunks:Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const [input] = await readWorkbook(Buffer.concat(chunks));
  expect(input.data[0]).toEqual(expected);
  return input.sheet;
}

async function selectWorkbook(panel:Locator, sheet:string, data:string[][]) {
  const buffer = await writeWorkbook(data, {sheet}).toBuffer();
  await panel.getByLabel(/엑셀 파일 선택/).setInputFiles({
    name:'합성-등록.xlsx', mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer,
  });
}

test('관리자는 엑셀 행을 검사한 뒤 교육과 대상자를 등록하고 개인 코드를 한 번 확인한다', async ({page}) => {
  test.setTimeout(60_000);
  expect((await page.request.post('/api/auth/admin', {data:{code:process.env.ADMIN_ACCESS_CODE}})).ok()).toBe(true);
  await page.goto('/admin');
  await page.getByRole('button', {name:'새 교육 등록'}).click();
  const trainings = page.getByRole('region', {name:'교육 엑셀 일괄 등록'});
  const trainingFields = ['title','company','schedule','summary'];
  const sheet = await downloadInputSheet(page, trainings, trainingFields);
  const title = `합성 교육 ${Date.now()}`;
  const company = '합성 교육 회사';
  const schedule = '3월 12일 오전 10시~오후 1시';
  const trainingRow = [title, company, schedule, ''];
  await selectWorkbook(trainings, sheet, [['title','company'], [title,company]]);
  await expect(trainings.getByRole('button', {name:/건 등록/})).toBeDisabled();
  await expect(trainings.locator('.error').first()).toBeVisible();
  await selectWorkbook(trainings, sheet, [trainingFields, trainingRow]);
  const register = trainings.getByRole('button', {name:'교육 1건 등록'});
  await expect(register).toBeEnabled();
  const list = async () => (await (await page.request.get('/api/admin/trainings')).json()) as Training[];
  expect((await list()).some(t => t.title === title)).toBe(false);
  await register.click();
  await expect(trainings.getByRole('status')).toHaveText('교육 1건을 등록했습니다.');
  const training = (await list()).find(t=>t.title === title)!;
  expect(training.schedule).toBe(schedule);
  await selectWorkbook(trainings, sheet, [trainingFields, trainingRow]);
  await expect(register).toBeDisabled();
  expect((await list()).filter(t=>t.title === title)).toHaveLength(1);

  const conflict = `${title} 동시 등록`;
  const fresh = `${title} 미등록 행`;
  await selectWorkbook(trainings, sheet, [trainingFields, [fresh,company,schedule,''], [conflict,company,schedule,'']]);
  const pair = trainings.getByRole('button', {name:'교육 2건 등록'});
  await expect(pair).toBeEnabled();
  expect((await page.request.post('/api/admin/trainings', {data:{title:conflict,company,schedule}})).ok()).toBe(true);
  await pair.click();
  await expect(trainings.getByRole('alert')).toContainText('다시 선택');
  expect((await list()).some(t=>t.title === fresh)).toBe(false);

  await page.getByRole('button', {name:'목록으로'}).click();
  await page.getByRole('row').filter({has:page.getByText(title,{exact:true})}).getByRole('button', {name:/교육 열기/}).click();
  await expect(page.getByText(schedule, {exact:true})).toBeVisible();
  await page.getByRole('button', {name:'대상자 · 코드'}).click();
  const people = page.getByRole('region', {name:'대상자 엑셀 일괄 등록'});
  const fields = ['trainingId','company','employeeId','name','phoneLast4','team','position'];
  const peopleSheet = await downloadInputSheet(page, people, fields);
  const first = [training.id,company,'A-01','합성 참여자 갑','0012','합성팀','팀원'];
  const second = [training.id,company,'A-02','합성 참여자 을','0023','합성팀','팀장'];
  const roster = async () => (await (await page.request.get(`/api/admin/trainings/${training.id}`)).json() as AdminDetail).roster;
  await selectWorkbook(people, peopleSheet, [fields, first, first]);
  const enroll = people.getByRole('button', {name:'대상자 2건 등록'});
  await expect(enroll).toBeDisabled();
  await expect(people.getByRole('row').filter({hasText:'A-01'}).last().locator('.error')).toBeVisible();
  expect(await roster()).toHaveLength(0);
  await selectWorkbook(people, peopleSheet, [fields, first, second]);
  await expect(enroll).toBeEnabled();
  await enroll.click();
  await expect(people.getByRole('status')).toHaveText('대상자 2건을 등록했습니다.');
  const codes = people.locator('.code-box code');
  await expect(codes).toHaveCount(2);
  for (const code of await codes.allTextContents()) expect(code).toMatch(/^[0-9]{6}$/);
  expect((await roster()).map(p=>p.identityReady)).toEqual([true,true]);
  await page.getByRole('button', {name:'제출 현황',exact:true}).click();
  await page.getByRole('button', {name:'대상자 · 코드'}).click();
  await expect(page.locator('.code-box')).toHaveCount(0);
  await selectWorkbook(people, peopleSheet, [fields, first, second]);
  await expect(enroll).toBeDisabled();
  expect(await roster()).toHaveLength(2);
});

test('기존 대상자는 재발급 전에 누락된 뒤 4자리를 등록한다', async ({page, request}) => {
  expect((await page.request.post('/api/auth/admin', {data:{code:process.env.ADMIN_ACCESS_CODE}})).ok()).toBe(true);
  const detail:AdminDetail = await (await page.request.get('/api/admin/trainings/demo-yeoul-handoff-2027')).json();
  const legacy = detail.roster.find(p=>!p.identityReady)!;
  expect(legacy).toBeTruthy();
  await page.goto(`/admin?trainingId=${detail.training.id}`);
  await page.getByRole('button', {name:'대상자 · 코드'}).click();
  const row = page.getByRole('row').filter({has:page.getByRole('cell', {name:legacy.employeeId, exact:true})});
  await row.getByRole('button', {name:'코드 재발급'}).click();
  const form = page.getByRole('form', {name:'개인 코드 재발급'});
  const digits = form.getByLabel('휴대전화번호 뒤 4자리');
  await expect(digits).toHaveValue('');
  await digits.fill('012');
  await form.getByRole('button', {name:'새 코드 발급'}).click();
  await expect(digits).toBeFocused();
  await expect(page.locator('.code-box')).toHaveCount(0);
  await digits.fill('0123');
  await form.getByRole('button', {name:'새 코드 발급'}).click();
  const code = page.locator('.code-box code');
  await expect(code).toHaveText(/^[0-9]{6}$/);
  expect((await request.post('/api/auth/participant', {
    data:{code:await code.innerText(), name:legacy.name, phoneLast4:'0123'},
  })).ok()).toBe(true);
  await page.getByRole('button', {name:'코드 확인 완료'}).click();
  await expect(code).toHaveCount(0);
  await row.getByRole('button', {name:'코드 재발급'}).click();
  await expect(form.getByLabel('휴대전화번호 뒤 4자리')).toHaveCount(0);
});

test('교육 일정을 수정하고 한 참가자의 복수 업무 원문과 항목별 인원을 확인한다', async ({page,request})=>{
  const admin = page.request;
  expect((await admin.post('/api/auth/admin', {data:{code:process.env.ADMIN_ACCESS_CODE}})).ok()).toBe(true);
  const company = '합성 교육 회사';
  const name = '합성 참여자';
  const phoneLast4 = '0034';
  const t:Training = await (await admin.post('/api/admin/trainings', {data:{title:'업무 원문 검증', company}})).json();
  const base = `/api/admin/trainings/${t.id}`;
  expect((await admin.post(`${base}/publish`, {data:{changes:{}}})).ok()).toBe(true);
  const {code} = await (await admin.post(`${base}/participants`, {data:{name, phoneLast4, company, team:'가상팀', position:'담당', employeeId:'A-01'}})).json();
  expect((await request.post('/api/auth/participant', {data:{code,name,phoneLast4}})).ok()).toBe(true);
  const choices = ['문서 취합','일정 정리'];
  const text = '매주 여러 팀의 일정을 한 표로 정리합니다.';
  const saved = await request.put('/api/participant/draft', {data:{
    expectedVersion:0, answers:{work:{mode:'answered', text, selections:choices, questionRevision:1}}, step:'review', chatDraft:'',
  }});
  expect(saved.ok()).toBe(true);
  expect((await request.post('/api/participant/submit', {data:{
    expectedVersion:(await saved.json()).version, idempotencyKey:'multiple-work-choices',
  }})).ok()).toBe(true);
  await page.goto(`/admin?trainingId=${t.id}`);
  await page.getByRole('button', {name:'교육 설정',exact:true}).click();
  await page.getByLabel('교육 일정',{exact:true}).fill('4월 7일 13시');
  await page.getByRole('button', {name:'설정 저장'}).click();
  await expect(page.getByRole('status')).toHaveText('교육 설정을 저장했습니다.');
  expect((await (await admin.get(base)).json()).training.schedule).toBe('4월 7일 13시');
  await page.getByRole('button', {name:'제출 현황',exact:true}).click();
  await page.getByRole('button', {name,exact:true}).click();
  const source = page.locator('.submission-card').first();
  for (const choice of choices) await expect(source.getByText(choice, {exact:true})).toBeVisible();
  await expect(source.getByText(text, {exact:true})).toBeVisible();
  await page.getByRole('button', {name:'AI 보고서',exact:true}).click();
  const distribution = page.locator('.distribution').filter({has:page.getByRole('heading', {name:'바꾸고 싶은 업무'})});
  await expect(distribution).toContainText('분모 1명');
  for (const choice of choices) await expect(distribution.getByRole('listitem').filter({hasText:choice})).toContainText('1명');
  await page.getByRole('button', {name:'업무와 병목'}).click();
  await page.locator('.report-source-list summary').click();
  await expect(page.locator('.report-source-list').getByText(text, {exact:true})).toBeVisible();
});
