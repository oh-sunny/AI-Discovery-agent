import { test, expect } from '@playwright/test';
import type { AdminDetail, Training } from '../src/shared/contracts';
const shots=process.env.DISCOVERY_TEST_ARTIFACT_DIR!;

test('public entry asks for all three credentials, demo API is blocked, admin URL still requires authentication and SUIT loads',async({page,request})=>{
  for(const path of ['/api/demo','/api/demo/trainings'])expect((await request.get(path)).status()).toBe(404);
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'참가자 정보를 확인해 주세요'})).toBeVisible();
  await expect(page.locator('a')).toHaveCount(0);
  await expect(page.locator('input')).toHaveCount(3);
  await expect(page.locator('select')).toHaveCount(0);
  const font=await page.evaluate(async()=>{await document.fonts.ready;return{loaded:[...document.fonts].some(f=>f.family.includes('SUIT')&&f.status==='loaded'),family:getComputedStyle(document.body).fontFamily};});
  expect(font.loaded).toBe(true);expect(font.family).toContain('SUIT');
  await page.screenshot({path:shots+'/resumed-feedback-entry-1440.png',fullPage:true});
  const submitted:unknown[]=[];
  await page.route('**/api/auth/participant',route=>{
    submitted.push(route.request().postDataJSON());
    return route.fulfill({status:401,json:{code:'UNAUTHORIZED',error:'입력한 정보를 확인해 주세요.'}});
  });
  await page.getByLabel('참가자 코드').fill('001234');

  await page.getByLabel('이름',{exact:true}).fill('가상 테스트 이름');
  await page.getByRole('button',{name:'계속하기'}).click();
  expect(submitted).toHaveLength(0);
  await page.getByLabel('휴대전화번호 뒤 4자리').fill('0001');
  await page.getByRole('button',{name:'계속하기'}).click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(submitted).toEqual([{code:'001234',name:'가상 테스트 이름',phoneLast4:'0001'}]);
  await expect(page.locator('.training-menu, .identity-list')).toHaveCount(0);
  await page.goto('/demo');await expect(page.getByRole('heading',{name:'참가자 정보를 확인해 주세요'})).toBeVisible();
  await page.goto('/admin?trainingId=demo-daon-b2b-automation-2026');
  await expect(page.getByRole('heading',{name:'관리자 로그인'})).toBeVisible();
  await expect(page.locator('input')).toHaveCount(1);
  expect((await request.get('/api/admin/trainings')).status()).toBe(401);
});

test('separate authenticated sessions see only own education and preserve a single narrative with persistent help',async({page,browser,request})=>{
  await request.post('/api/auth/admin',{data:{code:process.env.ADMIN_ACCESS_CODE}});
  const trainings=await (await request.get('/api/admin/trainings')).json() as Training[];
  const id=trainings.find(t=>t.collectProfile)!.id;
  const detail=await (await request.get(`/api/admin/trainings/${id}`)).json() as AdminDetail;
  const codes=await Promise.all([1,2].map(async i=>{const response=await request.post(`/api/admin/trainings/${id}/participants`,{data:{name:`가상 격리 ${i}`,employeeId:`ISOLATION-${Date.now()}-${i}`,team:'검토팀',position:'담당',phoneLast4:'0007'}});expect(response.status()).toBe(201);return (await response.json()).code as string;}));
  const other=await browser.newContext();
  try{
    await page.goto('/');await page.getByLabel('참가자 코드').fill(codes[0]);
    await page.getByLabel('이름',{exact:true}).fill('가상 격리 1');
    await page.getByLabel('휴대전화번호 뒤 4자리').fill('0008');
    await page.getByRole('button',{name:'계속하기',exact:true}).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('.identity-list, .training-menu, #answer')).toHaveCount(0);
    expect((await page.request.get('/api/participant/state')).status()).toBe(401);
    await page.getByLabel('휴대전화번호 뒤 4자리').fill('0007');
    await page.getByRole('button',{name:'계속하기',exact:true}).click();
    await expect(page.getByRole('heading',{name:'본인에게 안내된 교육이 맞나요?'})).toBeVisible();
    await expect(page.locator('.identity-list')).toContainText(detail.training.title);
    await page.getByRole('button',{name:'제 정보가 맞습니다 · 계속하기'}).click();
    await expect(page.getByRole('heading',{name:detail.training.title,exact:true})).toBeVisible();
    await page.screenshot({path:shots+'/resumed-feedback-intro-1440.png',fullPage:true});
    await page.getByRole('button',{name:'탐색 시작하기',exact:true}).click();
    await expect(page.locator('select')).toHaveCount(0);
    await page.getByRole('button',{name:'1~2일',exact:true}).click();await page.getByRole('button',{name:'다음',exact:true}).click();
    await expect(page.getByRole('heading',{name:'이번 교육에 참여하게 된 계기가 있나요?'})).toBeVisible();
    await page.getByRole('button',{name:'다음',exact:true}).click();
    await page.getByRole('button',{name:'업무 살펴보기',exact:true}).click();
    await page.locator('#answer').fill('매주 팀별 메모를 모아 보고서를 정리합니다.');
    await page.getByRole('button',{name:'다음',exact:true}).click();
    await expect(page.locator('#answer')).toHaveCount(1);
    await page.locator('#answer').fill('공유 폴더의 메모를 모아 항목별로 비교하고 보고서 초안을 팀에 전달합니다.');
    await expect(page.locator('.chat-panel')).toBeVisible();
    await page.screenshot({path:shots+'/resumed-feedback-workflow-1440.png',fullPage:true});
    const one=await (await page.request.get('/api/participant/state')).json();
    await other.request.post('/api/auth/participant',{data:{code:codes[1],name:'가상 격리 2',phoneLast4:'0007'}});
    const two=await (await other.request.get('/api/participant/state')).json();
    expect(one.participant.id).not.toBe(two.participant.id);
    expect((await page.request.get(`/api/participant/state?participantId=${two.participant.id}`)).status()).toBe(403);
    expect((await page.request.get('/api/admin/trainings')).status()).toBe(403);
    await page.goto('/admin');await expect(page.getByRole('heading',{name:'관리자 로그인'})).toBeVisible();
  }finally{await other.close();}
});

test('admin list, wide registration, curriculum and report remain separate clickable views',async({page})=>{
  await page.goto('/admin');await page.getByLabel('관리자 인증 코드').fill(process.env.ADMIN_ACCESS_CODE!);await page.getByRole('button',{name:'로그인',exact:true}).click();
  await expect(page.getByRole('heading',{name:'교육 관리',exact:true})).toBeVisible();
  const available = await (await page.request.get('/api/admin/trainings')).json() as Training[];
  const sample = available.find(training => training.id === 'demo-daon-b2b-automation-2026')!;
  await expect(page.locator('.training-table tbody tr')).toHaveCount(available.length);
  await page.screenshot({path:shots+'/resumed-feedback-admin-list-1440.png',fullPage:true});
  await page.getByRole('button',{name:'교육 등록',exact:true}).click();
  const form=await page.locator('.admin-create-panel').boundingBox();expect(form!.width).toBeGreaterThan(700);
  await expect(page.getByRole('heading',{name:'교육 등록',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'목록으로',exact:true}).click();
  await page.locator('.training-table tbody tr').filter({hasText:sample.title}).getByRole('button',{name:'교육 열기 →'}).click();
  await page.getByRole('button',{name:'커리큘럼',exact:true}).click();
  await expect(page.getByRole('heading',{name:'커리큘럼 조회·수정'})).toBeVisible();
  await page.getByRole('button',{name:'AI 보고서',exact:true}).click();
  await expect(page.getByText('AI 분석 미생성',{exact:true})).toBeVisible();
  await expect(page.getByText('생성되지 않음 · 마지막 성공 시각 없음',{exact:true})).toBeVisible();
  await expect(page.locator('.report-source-list details').first()).toBeVisible();
  await page.getByRole('button',{name:'AI 보고서 수동 갱신',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'분석을 실행하지 않았습니다'})).toBeVisible();
  await page.screenshot({path:shots+'/resumed-feedback-ai-report-1440.png',fullPage:true});
  await page.locator('.report-source-list summary').first().click();
  await expect(page.locator('.report-source-list .source-answer').first()).toBeVisible();
  await page.getByRole('button',{name:'전체 원문·제출 이력 확인 →'}).first().click();
  await expect(page.getByRole('heading',{name:'개별 제출 원문',exact:true})).toBeVisible();
});
