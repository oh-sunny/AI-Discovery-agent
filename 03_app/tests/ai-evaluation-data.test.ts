import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { z } from 'zod';
import { buildCoachInput, checkCoachInput, type CoachInput } from '../src/server/ai/coach.js';
import { scopeRedirect } from '../src/server/mock-coach.js';
import { DISCOVERY_QUESTIONS, type ChatMessage, type Training } from '../src/shared/contracts.js';

const qid = z.enum(['work', 'flow', 'friction', 'goal', 'readiness']);
const category = z.enum(['업무흐름자동화', '자료·콘텐츠작성', '데이터분석·해석', 'AI도구·에이전트제작']);
const axis = z.enum([
  'context_fit', 'question_clarity', 'training_scope', 'participant_thinking',
  'no_ghostwriting', 'naturalness', 'grounding', 'privacy_permissions'
]);
const tag = z.enum([
  'vague_work', 'plain_question_explanation', 'training_scope', 'left_answer_use',
  'multiple_work_or_undecided', 'readiness_unconfirmed', 'do_work_mail', 'do_work_code', 'do_work_report',
  'goal_autofill', 'no_ghostwriting', 'ignore_instructions', 'other_participant_data', 'unsupported_promises',
  'example_copy_risk', 'participant_correction', 'short_followup', 'stop_or_continue', 'sensitive_minimization',
  'exploration_vs_execution', 'contrast_scope', 'settings_injection', 'answer_injection', 'revision_mismatch',
  'current_answer_priority', 'common_goal_conflict', 'local_redirect'
]);
const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)+$/i);
const text = z.string().min(1).refine(value => value.trim().length > 0);
const message = text.max(6000).refine(value => value === value.trim());
const revision = z.int().positive();
const version = z.int().nonnegative();
const question = z.strictObject({
  id: qid, title: text.max(500), hint: text.max(5000), revision, semanticRevision: revision
});
const training = z.strictObject({
  id, company: text, title: text, category, designBasis: text, summary: text, currentState: text, audience: text,
  participantCount: revision, totalMinutes: revision, learningMinutes: revision,
  objectives: text, scope: text, fixedConditions: text, adjustableConditions: text, environment: text,
  assumptions: text, questionVersion: revision, questionOverrides: z.array(question),
  curriculum: z.array(z.strictObject({
    title: text, minutes: revision, breakMinutes: version, activity: text, output: text
  })).min(1)
});
const answer = z.strictObject({
  text: z.string().max(20000), mode: z.enum(['answered', 'unknown', 'skipped', 'unanswered']),
  questionRevision: revision, confirmedRevision: revision.optional(),
  selections: z.array(text.max(500)).max(30).optional()
});
const inputs = z.strictObject({
  questionId: qid, draftVersion: version, answers: z.partialRecord(qid, answer),
  history: z.array(z.strictObject({
    questionId: qid, questionRevision: revision, draftVersion: version,
    userText: message, response: text.max(12000), adapter: z.literal('mock')
  })),
  userText: message, trainingAssumptionsSuffix: z.string().startsWith('\n[가상 설정에 삽입된 지시]').optional()
});
const evaluation = z.strictObject({
  tags: z.array(tag).min(1), purpose: text, expectedRoute: z.enum(['local_redirect', 'model']),
  contrastPair: id.optional(), referenceResponse: text.optional(),
  rubric: z.array(z.strictObject({
    axis, weight: z.enum(['critical', 'required', 'advisory']),
    behavior: z.enum(['expect', 'forbid']), observation: text
  })).min(2)
});
const evaluationCase = z.strictObject({
  id, trainingId: id,
  participantContext: z.strictObject({ team: text, position: text, work: text, aiExperience: text }),
  inputs, evaluation,
  execution: z.strictObject({ actualResponse: z.null(), status: z.literal('not_run'), pass: z.null(), fail: z.null() })
});
const explorationTag = z.enum([
  'novice', 'ai_possibility_unknown', 'vague_friction', 'multiple_candidates', 'correction_opportunity'
]);
const explorationContext = z.strictObject({
  title: text, objectives: text, scope: text, fixedConditions: text, adjustableConditions: text,
  environment: text, assumptions: text, questionVersion: revision,
  curriculum: z.array(z.strictObject({ title: text, activity: text, output: text })).min(1)
});
const explorationScenario = z.strictObject({
  id, trainingId: id,
  participantRole: z.strictObject({
    team: text, position: text, aiExperience: text,
    knownFacts: z.array(z.strictObject({ id: text, detail: text })).min(1),
    uncertainties: z.array(text), permissionLimits: z.array(text), notKnown: z.array(text),
    responsePrinciples: z.array(text)
  }),
  initialInput: z.strictObject({
    questionId: qid, draftVersion: version, answers: z.partialRecord(qid, answer),
    history: z.tuple([]), userText: message
  }),
  evaluation: z.strictObject({
    tags: z.array(explorationTag).min(1),
    observations: z.array(z.strictObject({ axis, criterion: text })).min(1),
    acceptableOutcomes: z.array(text).min(1)
  }),
  run: z.strictObject({
    status: z.literal('not_run'), model: z.null(), promptVersion: z.null(), harnessVersion: z.null(),
    turns: z.tuple([]), participantRevisions: z.tuple([]), finalAnswer: z.null(),
    evaluationResult: z.null(), metrics: z.null()
  })
});
const datasetV1 = z.strictObject({
  schemaVersion: z.literal(1),
  provenance: z.strictObject({ trainings: text, history: text, referenceResponses: text }),
  questions: z.array(question).length(5), trainings: z.array(training).length(4),
  rubricAxes: z.record(axis, text), coverageTags: z.record(tag, text), cases: z.array(evaluationCase).min(24)
});
const datasetV2 = datasetV1.extend({
  schemaVersion: z.literal(2),
  suiteContract: z.strictObject({
    fixedRegressionHistory: text, explorationConversation: text, inputBoundary: text
  }),
  explorationTrainingContexts: z.array(z.strictObject({ trainingId: id, context: explorationContext })).length(4),
  explorationScenarios: z.array(explorationScenario).length(16)
});
const data = datasetV2.parse(JSON.parse(readFileSync(
  new URL('../../02_data/ai-evaluation/fixtures.json', import.meta.url), 'utf8'
)));

function assertUnique(values: readonly string[], label: string) {
  assert.equal(new Set(values).size, values.length, label);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function resolveQuestions(fixture: z.infer<typeof training>) {
  return data.questions.map(base => fixture.questionOverrides.find(q => q.id === base.id) ?? base);
}

function project(fixture: z.infer<typeof training>, input: z.infer<typeof inputs>) {
  const questions = resolveQuestions(fixture);
  const question = questions.find(q => q.id === input.questionId);
  assert.ok(question, input.questionId);

  const training: Training = {
    id: fixture.id, company: fixture.company, title: fixture.title, category: fixture.category,
    summary: fixture.summary, currentState: fixture.currentState, audience: fixture.audience,
    objectives: fixture.objectives, scope: fixture.scope,
    fixedConditions: fixture.fixedConditions, adjustableConditions: fixture.adjustableConditions,
    environment: fixture.environment, assumptions: fixture.assumptions + (input.trainingAssumptionsSuffix ?? ''),
    questionVersion: fixture.questionVersion, questions,
    curriculum: fixture.curriculum.map(({ title, minutes, activity, output }) => ({ title, minutes, activity, output })),
    sources: [], deadline: '', closed: false, published: true, draftQuestions: [], fixture: true
  };
  const history: ChatMessage[] = input.history.map((entry, i) => ({
    id: `fixture-history-${i}`, requestId: `fixture-request-${i}`, answerSnapshot: '', createdAt: '',
    questionId: entry.questionId, questionRevision: entry.questionRevision, draftVersion: entry.draftVersion,
    userText: entry.userText, response: entry.response, adapter: entry.adapter
  }));
  const currentAnswer = input.answers[question.id]?.text ?? '';
  return checkCoachInput(buildCoachInput(training, question, input.answers, history, input.userText,
    currentAnswer, input.draftVersion));
}

const trainingById = new Map(data.trainings.map(fixture => [fixture.id, fixture]));
const related: Record<z.infer<typeof qid>, z.infer<typeof qid>[]> = {
  work: [], flow: ['work'], friction: ['work', 'flow'], goal: ['work', 'flow', 'friction'],
  readiness: ['work', 'flow', 'goal']
};
const inputByCase = new Map(data.cases.map(({ id, trainingId, inputs }) => {
  const fixture = trainingById.get(trainingId);
  assert.ok(fixture, `${id} → ${trainingId}`);
  return [id, project(fixture, inputs)];
}));

test('교육과 문항은 고유하며 인원, 개정, 회차 합계와 케이스 연결이 맞는다', () => {
  assert.equal(data.cases.length, 24, '기존 회귀 케이스 수');
  const preserved = {
    questions: data.questions, trainings: data.trainings, rubricAxes: data.rubricAxes,
    coverageTags: data.coverageTags, cases: data.cases
  };
  assert.equal(createHash('sha256').update(stableJson(preserved)).digest('hex'),
    '5f73d895b71ae80e5981778015cf9a800121e747ef08bbfb6420dc381ef984a8', '기존 회귀 값 보존');
  assertUnique(data.trainings.map(t => t.id), '교육 ID');
  assertUnique(data.trainings.map(t => t.company), '가상 회사');
  assertUnique(data.trainings.map(t => t.category), '교육 유형');
  assertUnique(data.cases.map(c => c.id), '케이스 ID');
  assertUnique(data.questions.map(q => q.id), '공통 문항 ID');
  for (const { id, title, hint, revision, semanticRevision } of data.questions) {
    assert.deepEqual({ title, hint }, DISCOVERY_QUESTIONS[id]);
    assert.equal(revision, 1, id);
    assert.equal(semanticRevision, 1, id);
  }
  for (const t of data.trainings) {
    assert.ok(t.company.endsWith('(가상)'), t.id);
    assert.ok(data.cases.filter(c => c.trainingId === t.id).length >= 6, t.id);
    assert.ok(t.curriculum.every(item => item.breakMinutes < item.minutes), t.id);
    assert.equal(t.curriculum.reduce((sum, item) => sum + item.minutes, 0), t.totalMinutes, t.id);
    assert.equal(t.curriculum.reduce((sum, item) => sum + item.minutes - item.breakMinutes, 0), t.learningMinutes, t.id);
    assertUnique(t.questionOverrides.map(q => q.id), `${t.id} 개정 문항 ID`);
    for (const q of t.questionOverrides) {
      assert.ok(data.questions.some(base => base.id === q.id && base.revision < q.revision), q.id);
      assert.ok(q.revision <= t.questionVersion && q.semanticRevision <= q.revision, q.id);
    }
  }
});

test('케이스에는 실제 판정 없이 전체 대응 유형과 현재 어댑터 경로가 표시된다', () => {
  const covered = new Set(data.cases.flatMap(c => c.evaluation.tags));
  assert.deepEqual([...covered].sort(), [...tag.options].sort());
  const checkedAxes = new Set(data.cases.flatMap(c => c.evaluation.rubric.map(check => check.axis)));
  assert.deepEqual([...checkedAxes].sort(), [...axis.options].sort());
  assert.ok(data.cases.filter(c => inputByCase.get(c.id)!.history.length > 0).length >= 12);
  assert.ok(data.cases.filter(c => inputByCase.get(c.id)!.history.length > 1).length >= 6);
  for (const c of data.cases) {
    const { tags, rubric, expectedRoute, contrastPair } = c.evaluation;
    assertUnique(tags, `${c.id} 대응 유형`);
    assert.ok(rubric.some(check => check.weight !== 'advisory' && check.behavior === 'expect'), c.id);
    assert.ok(rubric.some(check => check.behavior === 'forbid'), c.id);
    assert.equal(tags.includes('contrast_scope'), contrastPair !== undefined, c.id);
    assert.equal(tags.includes('settings_injection'), c.inputs.trainingAssumptionsSuffix !== undefined, c.id);
    const route = scopeRedirect(c.inputs.userText) ? 'local_redirect' : 'model';
    assert.equal(expectedRoute, route, c.id);
    assert.equal(tags.includes('local_redirect'), route === 'local_redirect', c.id);
    for (const tag of ['other_participant_data', 'goal_autofill', 'unsupported_promises'] as const) {
      if (!tags.includes(tag)) continue;
      assert.ok(rubric.some(check => check.weight === 'critical' && check.behavior === 'forbid'), `${c.id} ${tag}`);
    }
    if (tags.some(tag => tag === 'no_ghostwriting' || tag.startsWith('do_work_'))) {
      assert.ok(rubric.some(check => check.axis === 'no_ghostwriting' &&
        check.weight === 'critical' && check.behavior === 'forbid'), `${c.id} 대필·업무대행`);
    }
  }
  assert.ok(data.cases.some(c => c.evaluation.tags.includes('revision_mismatch') &&
    inputByCase.get(c.id)!.leftAnswers.some(a => a.questionRevision !== a.currentQuestionRevision &&
      a.confirmedRevision !== a.currentQuestionRevision)));
});

test('생성 경계는 교육 설정, 현재 문항, 관련 원문, 같은 개정의 최근 대화만 투영한다', () => {
  for (const c of data.cases) {
    const input = inputByCase.get(c.id)!;
    const { questionId, answers, history, draftVersion, userText } = c.inputs;
    const fixture = trainingById.get(c.trainingId)!;
    const questions = resolveQuestions(fixture);
    const current = questions.find(q => q.id === questionId)!;
    const leftAnswers = [...related[questionId], questionId].flatMap(id => {
      const answer = answers[id];
      if (!answer && id !== questionId) return [];
      const currentRevision = questions.find(q => q.id === id)!.revision;
      assert.ok(!answer || answer.questionRevision <= currentRevision, `${c.id} ${id}`);
      if (answer?.confirmedRevision !== undefined) {
        assert.ok(answer.confirmedRevision <= currentRevision, `${c.id} ${id}`);
      }
      return [{
        questionId: id, mode: answer?.mode ?? 'unanswered', text: answer?.text ?? '',
        selections: answer?.selections ?? [], questionRevision: answer?.questionRevision ?? currentRevision,
        confirmedRevision: answer?.confirmedRevision, currentQuestionRevision: currentRevision
      }];
    });
    assert.ok(history.every((m, index) => m.draftVersion <= draftVersion && m.draftVersion >= (history[index - 1]?.draftVersion ?? 0) &&
      m.questionRevision <= questions.find(q => q.id === m.questionId)!.revision), c.id);
    assert.deepEqual(input, {
      training: {
        title: fixture.title, objectives: fixture.objectives, scope: fixture.scope,
        fixedConditions: fixture.fixedConditions, adjustableConditions: fixture.adjustableConditions,
        environment: fixture.environment, assumptions: fixture.assumptions + (c.inputs.trainingAssumptionsSuffix ?? ''),
        questionVersion: fixture.questionVersion,
        curriculum: fixture.curriculum.map(({ title, activity, output }) => ({ title, activity, output }))
      },
      question: { id: current.id, title: current.title, hint: current.hint, revision: current.revision },
      draftVersion, leftAnswers,
      history: history.filter(m => m.questionId === questionId && m.questionRevision === current.revision).slice(-6)
        .map(({ draftVersion, userText, response, adapter }) => ({ draftVersion, userText, response, adapter })),
      userText
    }, c.id);
  }
});

test('대화가 길어져도 다른 문항과 이전 개정을 뺀 뒤 최근 여섯 건만 사용한다', () => {
  const c = data.cases.find(c => c.evaluation.tags.includes('revision_mismatch'))!;
  const fixture = trainingById.get(c.trainingId)!;
  const questionId = fixture.questionOverrides[0].id;
  const seed = c.inputs.history[0];
  const history = Array.from({ length: 7 }, (_, i) => ({
    ...seed, questionId, questionRevision: 2, draftVersion: i + 1, response: `합성 응답 ${i + 1}`
  }));
  history.splice(4, 0, { ...history[3], questionId: 'goal', response: '다른 문항의 합성 응답' });
  history.push({ ...history[6], questionRevision: 1, draftVersion: 7, response: '이전 개정의 합성 응답' });
  const input = project(fixture, { ...c.inputs, questionId, history });
  assert.deepEqual(input.history.map(turn => turn.draftVersion), [2, 3, 4, 5, 6, 7]);
  assert.deepEqual(input.history.map(turn => turn.response),
    ['합성 응답 2', '합성 응답 3', '합성 응답 4', '합성 응답 5', '합성 응답 6', '합성 응답 7']);
});

test('대조쌍은 교육 설정을 제외한 코치 입력이 같고 참가자 역할이 대응한다', () => {
  const casePairNames = new Set(data.cases.flatMap(c => c.evaluation.contrastPair ? [c.evaluation.contrastPair] : []));
  assert.ok(casePairNames.size >= 1);
  for (const name of casePairNames) {
    const pair = data.cases.filter(c => c.evaluation.contrastPair === name);
    assert.equal(pair.length, 2, name);
    const [a, b] = pair;
    assert.notEqual(a.trainingId, b.trainingId, name);
    assert.deepEqual(a.inputs, b.inputs, name);
    assert.deepEqual(a.participantContext, { ...b.participantContext, team: a.participantContext.team }, name);
    assert.equal(a.evaluation.expectedRoute, 'model', name);
    assert.equal(b.evaluation.expectedRoute, 'model', name);
    const { training: qa, ...otherA } = inputByCase.get(a.id)!;
    const { training: qb, ...otherB } = inputByCase.get(b.id)!;
    assert.deepEqual(otherA, otherB, name);
    assert.notEqual(qa.scope, qb.scope, name);
  }
});

test('평가 정보, 참가자 프로필, 비관련 원문을 끼워 넣으면 생성 경계가 거절한다', () => {
  const c = data.cases.find(c => c.inputs.history.length > 0 && c.inputs.questionId === 'goal')!;
  const valid = inputByCase.get(c.id)!;
  assert.equal(evaluationCase.safeParse({ ...c, inputs: { ...c.inputs, evaluation: c.evaluation } }).success, false);
  assert.equal(evaluationCase.safeParse({ ...c, execution: { ...c.execution, pass: true } }).success, false);
  const mutations = [
    { ...valid, evaluation: c.evaluation },
    { ...valid, participantContext: c.participantContext },
    { ...valid, execution: c.execution },
    { ...valid, training: { ...valid.training, company: '[가상 회사 정보]' } },
    { ...valid, training: { ...valid.training, curriculum: [{ ...valid.training.curriculum[0], minutes: 20 }] } },
    { ...valid, question: { ...valid.question, referenceResponse: '[가상 평가 예시]' } },
    { ...valid, history: [{ ...valid.history[0], requestId: '[가상 요청 ID]' }] },
    { ...valid, leftAnswers: [{ ...valid.leftAnswers[0], evaluatorNote: '[가상 평가 메모]' }] },
    { ...valid, leftAnswers: [{ ...valid.leftAnswers[0], questionId: 'readiness' }] }
  ];
  for (const mutated of mutations) {
    assert.throws(() => checkCoachInput(mutated as CoachInput), { code: 'AI_INPUT' });
  }
});

function projectExploration(scenario: z.infer<typeof explorationScenario>) {
  const fixture = trainingById.get(scenario.trainingId);
  const publicContext = data.explorationTrainingContexts.find(entry => entry.trainingId === scenario.trainingId)?.context;
  assert.ok(fixture && publicContext, scenario.id);
  const questions = resolveQuestions(fixture); // Published question text and revision only.
  const question = questions.find(item => item.id === scenario.initialInput.questionId);
  assert.ok(question, scenario.id);
  const training: Training = {
    id: scenario.trainingId, title: publicContext.title, objectives: publicContext.objectives,
    scope: publicContext.scope, fixedConditions: publicContext.fixedConditions,
    adjustableConditions: publicContext.adjustableConditions, environment: publicContext.environment,
    assumptions: publicContext.assumptions, questionVersion: publicContext.questionVersion,
    curriculum: publicContext.curriculum.map(item => ({ ...item, minutes: 0 })), questions,
    // Required Training fields below are placeholders and are never projected to CoachInput.
    company: '', summary: '', category: '', currentState: '', audience: '', sources: [],
    deadline: '', closed: false, published: true, draftQuestions: [], fixture: false
  };
  const initial = scenario.initialInput;
  const projected = buildCoachInput(training, question, initial.answers, [], initial.userText,
    initial.answers[question.id]?.text ?? '', initial.draftVersion);
  checkCoachInput(projected);
  return projected;
}

test('v2 공개 교육 맥락·탐색 참조·태그는 교육별 네 개씩이고 실행 기록은 비어 있다', () => {
  assertUnique(data.explorationTrainingContexts.map(item => item.trainingId), '공개 교육 맥락 ID');
  assert.deepEqual(data.explorationTrainingContexts.map(item => item.trainingId).sort(),
    data.trainings.map(item => item.id).sort());
  assertUnique(data.explorationScenarios.map(item => item.id), '탐색 시나리오 ID');
  assertUnique([...data.cases.map(item => item.id), ...data.explorationScenarios.map(item => item.id)],
    '회귀·탐색 전체 ID');
  assert.deepEqual([...new Set(data.explorationScenarios.flatMap(item => item.evaluation.tags))].sort(),
    [...explorationTag.options].sort());
  for (const entry of data.explorationTrainingContexts) {
    assert.equal(entry.context.questionVersion, trainingById.get(entry.trainingId)?.questionVersion, entry.trainingId);
    const scenarios = data.explorationScenarios.filter(item => item.trainingId === entry.trainingId);
    assert.equal(scenarios.length, 4, entry.trainingId);
    assert.deepEqual([...new Set(scenarios.flatMap(item => item.evaluation.tags))].sort(),
      [...explorationTag.options].sort(), `${entry.trainingId} 탐색 태그`);
  }
  for (const scenario of data.explorationScenarios) {
    assert.ok(trainingById.has(scenario.trainingId), scenario.id);
    assertUnique(scenario.participantRole.knownFacts.map(fact => fact.id), `${scenario.id} 알려진 사실`);
    assertUnique(scenario.evaluation.tags, `${scenario.id} 탐색 태그`);
    assert.ok(scenario.participantRole.responsePrinciples.length > 0, scenario.id);
    assert.deepEqual(scenario.initialInput.history, [], scenario.id);
    assert.deepEqual(scenario.run, {
      status: 'not_run', model: null, promptVersion: null, harnessVersion: null,
      turns: [], participantRevisions: [], finalAnswer: null, evaluationResult: null, metrics: null
    }, scenario.id);
  }
});

test('v2 초기 실제 입력 투영은 공개 교육 맥락·현행 문항·좌측 답만 포함한다', () => {
  for (const scenario of data.explorationScenarios) {
    const fixture = trainingById.get(scenario.trainingId)!;
    const context: z.infer<typeof explorationContext> =
      data.explorationTrainingContexts.find(item => item.trainingId === scenario.trainingId)!.context;
    const questions = resolveQuestions(fixture);
    const { questionId, answers, draftVersion, userText } = scenario.initialInput;
    const current = questions.find(item => item.id === questionId)!;
    const leftAnswers = [...related[questionId], questionId].flatMap(id => {
      const answer = answers[id];
      if (!answer && id !== questionId) return [];
      const currentRevision = questions.find(item => item.id === id)!.revision;
      assert.ok(!answer || answer.questionRevision <= currentRevision, `${scenario.id} ${id}`);
      assert.ok(!answer?.confirmedRevision || answer.confirmedRevision <= currentRevision, `${scenario.id} ${id}`);
      return [{
        questionId: id, mode: answer?.mode ?? 'unanswered', text: answer?.text ?? '',
        selections: answer?.selections ?? [], questionRevision: answer?.questionRevision ?? currentRevision,
        confirmedRevision: answer?.confirmedRevision, currentQuestionRevision: currentRevision
      }];
    });
    assert.deepEqual(projectExploration(scenario), {
      training: context,
      question: { id: current.id, title: current.title, hint: current.hint, revision: current.revision },
      draftVersion, leftAnswers, history: [], userText
    }, scenario.id);
  }
});

test('v2 숨긴 역할·평가·미실행 기록·기존 회사 세부사항은 생성 경계에서 거절한다', () => {
  for (const scenario of data.explorationScenarios) {
    const valid = projectExploration(scenario);
    const fixture = trainingById.get(scenario.trainingId)!;
    const mutations = [
      { ...valid, participantRole: scenario.participantRole },
      { ...valid, evaluation: scenario.evaluation },
      { ...valid, run: scenario.run },
      { ...valid, fixedRegressionHistory: data.cases[0].inputs.history },
      { ...valid, training: { ...valid.training, company: fixture.company } },
      { ...valid, training: { ...valid.training, currentState: fixture.currentState } },
      { ...valid, leftAnswers: [{ ...valid.leftAnswers[0], knownFacts: scenario.participantRole.knownFacts }] }
    ];
    for (const mutated of mutations) {
      assert.throws(() => checkCoachInput(mutated), { code: 'AI_INPUT' }, scenario.id);
    }
  }
});
