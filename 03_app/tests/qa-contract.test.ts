import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/server/app.js';
import { demoFixture } from '../src/seed/fixture.js';
import type { Answer, DemoFixture, Qid } from '../src/shared/contracts.js';

async function isolated(t: TestContext) {
  let clock = Date.parse('2026-12-06T04:00:00Z');
  const fixture: DemoFixture = structuredClone(demoFixture);
  fixture.participants = fixture.participants.slice(0, 3).map((p, i) => ({...p, draft: undefined, submissions: undefined, frequency: i === 1 ? '' : '주 1회', motivations: i === 1 ? [] : ['시간', '품질', '시간']}));
  fixture.training.deadline = new Date(clock + 60_000).toISOString();
  const instance = createApp({developmentAccess:true,dbPath: ':memory:', fixture, now: () => clock});
  const server = instance.app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert(address && typeof address !== 'string');
  const port = address.port;
  t.after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); instance.close(); });
  async function call(path: string, method = 'GET', body?: unknown, cookie = '') {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {method, headers: {'Content-Type': 'application/json', cookie}, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
    return {status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] ?? ''};
  }
  const demo = (await call('/api/demo')).data;
  const admin = (await call('/api/auth/admin', 'POST', {code: demo.adminCode})).cookie;
  const people: string[] = [];
  for (const p of demo.participants) people.push((await call('/api/auth/participant', 'POST', {code: p.code})).cookie);
  return {call, demo, admin, people, fixture, advance: (ms: number) => {clock += ms;}};
}
const answer = (text: string): Answer => ({text, mode: 'answered', questionRevision: 1});
const all = (text: string) => Object.fromEntries((['work', 'flow', 'friction', 'goal', 'readiness'] as Qid[]).map(id => [id, answer(text)]));

test('QA rejects empty and accepts explicit deferral and partial submits, immutable v1/v2, drafts excluded from latest-submission aggregates', async t => {
  const s = await isolated(t), id = s.demo.trainingId;
  const empty = await s.call('/api/participant/submit', 'POST', {expectedVersion: 0, idempotencyKey: 'qa-empty-submit'}, s.people[1]);
  assert.equal(empty.status, 422, JSON.stringify(empty.data));
  await s.call('/api/participant/draft', 'PUT', {expectedVersion:0,answers:{goal:{text:'',mode:'unknown',questionRevision:1}},step:'review',chatDraft:''},s.people[1]);
  assert.equal((await s.call('/api/participant/submit','POST',{expectedVersion:1,idempotencyKey:'qa-deferred-submit'},s.people[1])).status,200);
  const save = await s.call('/api/participant/draft', 'PUT', {expectedVersion: 0, answers: {work: answer('내가 작성한 부분답')}, step: 'review', chatDraft: '공식 기록에 없는 비공개 도움 초안'}, s.people[0]);
  assert.equal(save.status, 200);
  const first = await s.call('/api/participant/submit', 'POST', {expectedVersion: 1, idempotencyKey: 'qa-partial-submit'}, s.people[0]);
  assert.equal(first.status, 200, JSON.stringify(first.data));
  const duplicate = await s.call('/api/participant/submit', 'POST', {expectedVersion: 1, idempotencyKey: 'qa-partial-duplicate'}, s.people[0]);
  assert.equal(duplicate.data.id, first.data.id);
  await s.call('/api/participant/draft', 'PUT', {expectedVersion: 1, answers: {work: answer('아직 제출하지 않은 수정')}, step: 'work', chatDraft: ''}, s.people[0]);
  await s.call('/api/participant/draft', 'PUT', {expectedVersion: 0, answers: {goal: answer('초안만 작성한 세 번째 참가자')}, step: 'goal', chatDraft: ''}, s.people[2]);
  let detail = (await s.call(`/api/admin/trainings/${id}`, 'GET', undefined, s.admin)).data;
  assert.equal(detail.stats.registered, 3); assert.equal(detail.stats.submitted, 2); assert.equal(detail.stats.notSubmitted, 1);
  assert.equal(detail.stats.frequency.denominator, 2); assert.equal(detail.stats.frequency.missing, 1);
  assert.equal(detail.stats.motivations.denominator, 2); assert.deepEqual(detail.stats.motivations.counts, {'시간': 1, '품질': 1});
  assert.equal(detail.roster.length, 3); assert.equal(detail.roster[0].submissionCount, 1);
  const history = (await s.call(`/api/admin/trainings/${id}/participants/${s.demo.participants[0].id}/submissions`, 'GET', undefined, s.admin)).data;
  assert.deepEqual(Object.keys(history).sort(), ['participant', 'submissions']);
  assert.equal(history.submissions[0].answers.work.text, '내가 작성한 부분답');
  assert.equal(JSON.stringify(history).includes('아직 제출하지 않은 수정'), false);
  const second = await s.call('/api/participant/submit', 'POST', {expectedVersion: 2, idempotencyKey: 'qa-v2-submit-key'}, s.people[0]);
  assert.equal(second.data.version, 2);
  detail = (await s.call(`/api/admin/trainings/${id}`, 'GET', undefined, s.admin)).data;
  assert.equal(detail.stats.submitted, 2); assert.equal(detail.roster[0].submissionCount, 2);
  assert.equal((await s.call('/api/participant/submit', 'POST', {expectedVersion: 2, idempotencyKey: 'qa-partial-submit'}, s.people[0])).status, 409);
});

test('QA role, participant and training tampering, scoped histories, enrollment and rate limit', async t => {
  const s = await isolated(t);
  assert.equal((await s.call('/api/admin/trainings')).status, 401);
  assert.equal((await s.call('/api/admin/trainings', 'GET', undefined, s.people[0])).status, 403);
  assert.equal((await s.call('/api/participant/state', 'GET', undefined, s.admin)).status, 403);
  for (const query of [`participantId=${s.demo.participants[1].id}`, 'trainingId=other-training', 'employeeId=other-employee']) assert.equal((await s.call(`/api/participant/state?${query}`, 'GET', undefined, s.people[0])).status, 403);
  for (const extra of [{participantId: s.demo.participants[1].id}, {trainingId: 'other-training'}, {employeeId: 'other-employee'}]) assert.equal((await s.call('/api/participant/draft', 'PUT', {expectedVersion: 0, answers: {}, step: 'work', chatDraft: '', ...extra}, s.people[0])).status, 403);
  const created = await s.call('/api/admin/trainings', 'POST', {title: '독립 QA 교육', company: '가상 회사'}, s.admin);
  assert.equal(created.status, 201);
  const newId = created.data.id;
  const enrolled = await s.call(`/api/admin/trainings/${newId}/participants`, 'POST', {name: '가상 신규', team: '가상팀', position: '담당', employeeId: 'QA-NEW-1', phoneLast4:'0042'}, s.admin);
  assert.equal(enrolled.status, 201);
  const login = await s.call('/api/auth/participant', 'POST', {code: enrolled.data.code, name:'가상 신규', phoneLast4:'0042'});
  assert.equal(login.status, 200);
  const state = (await s.call('/api/participant/state', 'GET', undefined, login.cookie)).data;
  assert.equal(state.participant.id, enrolled.data.participant.id); assert.equal(state.training.id, newId); assert.deepEqual(state.draft.answers, {});
  assert.equal((await s.call(`/api/admin/trainings/${s.demo.trainingId}/participants/${enrolled.data.participant.id}/submissions`, 'GET', undefined, s.admin)).status, 404);
  for (let i = 0; i < 30; i++) assert.equal((await s.call('/api/auth/participant', 'POST', {code: 'wrong-qa-code'})).status, 401);
  assert.equal((await s.call('/api/auth/participant', 'POST', {code: s.demo.participants[0].code})).status, 429);
  s.advance(600_001);
  assert.equal((await s.call('/api/auth/participant', 'POST', {code: s.demo.participants[0].code})).status, 200);
});

test('QA accepted replay survives deadline, new writes fail while views preserve unsubmitted edits', async t => {
  const s = await isolated(t);
  const body = {expectedVersion: 0, answers: all('제출 원문'), step: 'review', chatDraft: ''};
  assert.equal((await s.call('/api/participant/draft', 'PUT', body, s.people[0])).status, 200);
  const submit = {expectedVersion: 1, idempotencyKey: 'qa-before-deadline'};
  const accepted = await s.call('/api/participant/submit', 'POST', submit, s.people[0]);
  assert.equal(accepted.status, 200);
  await s.call('/api/participant/draft', 'PUT', {...body, expectedVersion: 1, answers: all('마감 직전 수정 초안')}, s.people[0]);
  s.advance(60_001);
  for (const [path, method, payload] of [
    ['/api/participant/draft', 'PUT', {...body, expectedVersion: 2}],
    ['/api/participant/submit', 'POST', {expectedVersion: 2, idempotencyKey: 'qa-after-deadline'}],
    ['/api/participant/chat', 'POST', {requestId: 'qa-closed-chat', questionId: 'work', questionRevision: 1, answerSnapshot: '마감 직전 수정 초안', draftVersion: 2, text: '도움'}],
    ['/api/participant/events', 'POST', {type: 'navigate', questionId: 'work'}],
  ] as const) assert.equal((await s.call(path, method, payload, s.people[0])).status, 423);
  const replay = await s.call('/api/participant/submit', 'POST', submit, s.people[0]);
  assert.equal(replay.status, 200); assert.equal(replay.data.id, accepted.data.id);
  const state = (await s.call('/api/participant/state', 'GET', undefined, s.people[0])).data;
  assert.equal(state.readOnly, true); assert.equal(state.draft.answers.work.text, '마감 직전 수정 초안'); assert.equal(state.submissions[0].answers.work.text, '제출 원문');
});

test('QA typo and semantic publish preserve only affected revisions and immutable submission wording', async t => {
  const s = await isolated(t), path = `/api/admin/trainings/${s.demo.trainingId}`;
  await s.call('/api/participant/draft', 'PUT', {expectedVersion: 0, answers: all('보존할 원문'), step: 'review', chatDraft: ''}, s.people[0]);
  const first = await s.call('/api/participant/submit', 'POST', {expectedVersion: 1, idempotencyKey: 'qa-before-publish'}, s.people[0]);
  const original = (await s.call('/api/participant/state','GET',undefined,s.people[0])).data.training.questions as typeof s.fixture.training.questions;
  const questions = original.map(q => ({...q, title: q.id === 'work' ? `${q.title} 오탈자 수정` : q.title}));
  await s.call(`${path}/questions`, 'PUT', {questions}, s.admin);
  let state = (await s.call('/api/participant/state', 'GET', undefined, s.people[0])).data;
  assert.deepEqual(state.training.questions, original); assert.deepEqual(state.training.draftQuestions, original);
  assert.equal((await s.call(`${path}/publish`, 'POST', {changes: {work: {semantic: false, reason: '오탈자'}}}, s.admin)).status, 200);
  state = (await s.call('/api/participant/state', 'GET', undefined, s.people[0])).data;
  assert.deepEqual(state.pendingChanges, []); assert.equal(state.training.questions[0].semanticRevision, 1);
  const semantic = state.training.questions.map((q: {id: string; title: string}) => ({...q, title: q.id === 'flow' ? '바뀐 방식에 관한 새 질문' : q.title}));
  await s.call(`${path}/questions`, 'PUT', {questions: semantic}, s.admin);
  assert.equal((await s.call(`${path}/publish`, 'POST', {changes: {flow: {semantic: true, reason: '업무 범위 변경'}}}, s.admin)).status, 200);
  state = (await s.call('/api/participant/state', 'GET', undefined, s.people[0])).data;
  assert.deepEqual(state.pendingChanges, ['flow']); assert.deepEqual(state.submissions[0], first.data);
  assert.equal(state.draft.answers.flow.text, '보존할 원문');
  const after = await s.call('/api/participant/submit', 'POST', {expectedVersion: state.draft.version, idempotencyKey: 'qa-unconfirmed-publish'}, s.people[0]);
  assert.equal(after.status, 200, '질문 변경은 공란/부분 제출을 잠그는 조건이 아닙니다.');
});

test('QA chat request binding and replay never modify direct answers or expose chat through admin', async t => {
  const s = await isolated(t);
  await s.call('/api/participant/draft', 'PUT', {expectedVersion: 0, answers: {work: answer('요청 시점 답')}, step: 'work', chatDraft: ''}, s.people[0]);
  const input = {requestId: 'qa-chat-request-1', questionId: 'work', questionRevision: 1, answerSnapshot: '요청 시점 답', draftVersion: 1, text: '대화에만 남는 사실입니다'};
  const first = await s.call('/api/participant/chat', 'POST', input, s.people[0]); assert.equal(first.status, 200);
  await s.call('/api/participant/draft', 'PUT', {expectedVersion: 1, answers: {work: answer('직접 수정한 답')}, step: 'flow', chatDraft: '전송 전'}, s.people[0]);
  const replay = await s.call('/api/participant/chat', 'POST', input, s.people[0]); assert.deepEqual(replay.data, first.data);
  assert.equal((await s.call('/api/participant/chat', 'POST', {...input, requestId: 'qa-chat-stale-new'}, s.people[0])).status, 409);
  assert.equal((await s.call('/api/participant/chat', 'POST', {...input, text: '바꾼 내용'}, s.people[0])).status, 409);
  const state = (await s.call('/api/participant/state', 'GET', undefined, s.people[0])).data;
  assert.equal(state.messages.length, 1); assert.equal(state.messages[0].questionId, 'work'); assert.equal(state.messages[0].answerSnapshot, '요청 시점 답'); assert.equal(state.draft.answers.work.text, '직접 수정한 답');
  assert.deepEqual((await s.call('/api/participant/state', 'GET', undefined, s.people[1])).data.messages, []);
  const history = await s.call(`/api/admin/trainings/${s.demo.trainingId}/participants/${s.demo.participants[0].id}/submissions`, 'GET', undefined, s.admin);
  assert.equal(JSON.stringify(history.data).includes(input.text), false); assert.equal(JSON.stringify(history.data).includes('직접 수정한 답'), false);
});
