import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Draft, Submission } from '../src/shared/contracts';
import { displayAnswer, hasCoreResponse, hasSubmissionEdits, routeFor, needsConfirmation, toggleSelection, updateAnswer } from '../src/client/model';

test('readiness appears only when a goal is present or its answer already exists', () => {
  assert.deepEqual(routeFor({}, []), ['work','flow','friction','goal','review']);
  assert.deepEqual(routeFor({goal:{text:'바라는 변화',mode:'answered',questionRevision:1}}, []), ['work','flow','friction','goal','readiness','review']);
  assert.deepEqual(routeFor({readiness:{text:'',mode:'skipped',questionRevision:1}}, []), ['work','flow','friction','goal','readiness','review']);
  assert.deepEqual(routeFor({}, [], 'readiness'), ['work','flow','friction','goal','readiness','review']);
});

test('semantic changes require confirmation while typo revisions do not', () => {
  const answer = {text:'기존 답',mode:'answered' as const,questionRevision:2};
  assert.equal(needsConfirmation(answer, {id:'work',title:'새 질문',hint:'',revision:3,semanticRevision:3}), true);
  assert.equal(needsConfirmation(answer, {id:'work',title:'오탈자 수정',hint:'',revision:3,semanticRevision:2}), false);
  assert.equal(needsConfirmation({text:'',mode:'unanswered',questionRevision:1}, {id:'work',title:'새 질문',hint:'',revision:3,semanticRevision:3}), false);
});

test('answer edit keeps confirmation and clears skip mode', () => {
  const answer = {text:'',mode:'skipped' as const,questionRevision:2,confirmedRevision:3};
  assert.deepEqual(updateAnswer(answer, '새 답', 3), {text:'새 답',mode:'answered',questionRevision:3,confirmedRevision:3});
});

test('an older single selection and narrative survive adding or removing another work choice', () => {
  const previous = {text:'내가 적은 업무', mode:'answered' as const, questionRevision:1, selections:['기존 항목']};
  const added = toggleSelection(previous, '새 항목', 2);
  assert.deepEqual(previous.selections, ['기존 항목']);
  assert.deepEqual(added.selections, ['기존 항목','새 항목']);
  assert.equal(displayAnswer(added), '내가 적은 업무\n기존 항목 · 새 항목');
  assert.deepEqual(toggleSelection(added, '새 항목', 2).selections, ['기존 항목']);
  const choiceOnly = updateAnswer(added, '', 2);
  assert.equal(hasCoreResponse({work:choiceOnly}), true);
  const empty = toggleSelection(toggleSelection(choiceOnly, '기존 항목', 2), '새 항목', 2);
  assert.equal(empty.mode, 'unanswered');
  assert.equal(hasCoreResponse({work:empty}), false);
  assert.equal(toggleSelection(updateAnswer(undefined, '이전 자유 응답', 1), '업무', 1).text, '이전 자유 응답');
});

test('a resumed draft differs from its receipt only when submitted answers or profile change', () => {
  const profile = {frequency:'1~3회',motivations:['직접 실습','동료 권유']};
  const answer = toggleSelection(toggleSelection(undefined, '자료 정리', 1), '전달', 1);
  const submission:Submission = {id:'test',version:1,submittedAt:'2026-12-06',answers:{work:answer},
    questions:[],questionVersion:3,profile,fixture:true};
  const draft:Draft = {version:17,step:'flow',chatDraft:'보내지 않은 대화',updatedAt:'2026-12-07',
    answers:{work:{...answer,selections:['전달','자료 정리']}}};
  assert.equal(hasSubmissionEdits(draft,{...profile,motivations:[...profile.motivations].reverse()},submission), false);
  assert.equal(hasSubmissionEdits(draft,{...profile,frequency:'12회 이상'},submission), true);
  assert.equal(hasSubmissionEdits({...draft,answers:{work:toggleSelection(answer,'다른 일',1)}},profile,submission), true);
  assert.equal(hasSubmissionEdits({...draft,answers:{work:updateAnswer(answer,'직접 고친 답',2)}},profile,submission), true);
});
