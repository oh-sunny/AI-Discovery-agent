import assert from 'node:assert/strict';
import test from 'node:test';
import { demoFixture } from '../src/seed/fixture.js';

test('one coherent training and twelve distinct fictional participants', () => {
  const { training, participants } = demoFixture;
  assert.equal(participants.length, 12);
  assert.equal(new Set(participants.map(p => p.employeeId)).size, 12);
  assert.equal(new Set(participants.map(p => p.name)).size, 12);
  assert.ok(participants.every(p => p.fixture && p.company === training.company));
  assert.equal(training.fixture, true);
  assert.equal(training.curriculum.reduce((sum, item) => sum + item.minutes, 0), 180);
  assert.ok(training.curriculum.every(item => item.minutes > 0 && item.activity && item.output));
  assert.equal(training.questions.map(q => q.id).join(','), 'work,flow,friction,goal,readiness');
  assert.ok(training.questions.every(q => q.revision === 1 && q.semanticRevision === 1));
  assert.equal(training.published, true);
  assert.equal(training.closed, false);
});

test('seed states cover entry, draft, submission, partial answers, edit and resubmission', () => {
  const people = demoFixture.participants;
  assert.equal(people.filter(p => !p.draft && !p.submissions).length, 2);
  assert.equal(people.filter(p => p.draft && !p.submissions).length, 2);
  assert.equal(people.filter(p => !p.draft && p.submissions?.length === 1 && Object.keys(p.submissions[0].answers).length === 5).length, 3);
  assert.equal(people.filter(p => !p.draft && p.submissions?.length === 1 && Object.keys(p.submissions[0].answers).length < 5).length, 2);
  assert.equal(people.filter(p => p.draft && p.submissions?.length === 1).length, 1);
  assert.equal(people.filter(p => p.submissions?.length === 2).length, 2);
  assert.ok(people.every(p => (p.submissions ?? []).every((s, i) => s.version === i + 1)));
  assert.ok(people.every(p => Object.values(p.draft?.answers ?? {}).every(a => a?.questionRevision === 1)));
  assert.ok(people.every(p => (p.submissions ?? []).every(s => Object.values(s.answers).every(a => a?.questionRevision === 1))));
  assert.ok(people.every(p => !('code' in p)));
});

test('version examples retain separate answer snapshots', () => {
  const revised = demoFixture.participants.filter(p => p.submissions?.length === 2);
  for (const p of revised) {
    const [first, second] = p.submissions!;
    assert.notStrictEqual(first.answers, second.answers);
    assert.notDeepEqual(first.answers, second.answers);
  }
  const editing = demoFixture.participants.find(p => p.draft && p.submissions?.length === 1)!;
  assert.notStrictEqual(editing.draft!.answers, editing.submissions![0].answers);
  assert.notDeepEqual(editing.draft!.answers, editing.submissions![0].answers);
});
