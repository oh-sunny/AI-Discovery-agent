import type { Answer, Draft, ParticipantProfile, Qid, Question, Submission } from '../shared/contracts';

export const QIDS: Qid[] = ['work','flow','friction','goal','readiness'];
export type Step = Qid | 'review';
export const LABELS: Record<Qid,string> = {work:'살펴볼 반복 업무',flow:'지금 하는 방식',friction:'바꾸고 싶은 지점',goal:'바라는 변화',readiness:'시도 전 확인'};
export const WEEKLY_DAYS = ['0일', '1~2일', '3~4일', '5~7일'] as const;

export { hasCoreResponse } from '../shared/contracts';

export function routeFor(answers: Partial<Record<Qid,Answer>>, pending: Qid[], currentStep?: Step): Step[] {
  const readiness = Boolean(answers.goal?.text.trim() && answers.goal.mode === 'answered') || Boolean(answers.readiness) || pending.includes('readiness') || currentStep === 'readiness';
  return readiness ? [...QIDS, 'review'] : ['work','flow','friction','goal','review'];
}

export function needsConfirmation(answer: Answer | undefined, question: Question): boolean {
  return Boolean(answer && answer.mode !== 'unanswered' && Math.max(answer.questionRevision, answer.confirmedRevision ?? 0) < question.semanticRevision);
}

export function updateAnswer(previous: Answer | undefined, text: string, revision: number): Answer {
  return {text, mode: text.trim() || previous?.selections?.length ? 'answered' : 'unanswered', questionRevision: revision, ...(previous?.selections ? {selections:previous.selections} : {}), ...(previous?.confirmedRevision === undefined ? {} : {confirmedRevision:previous.confirmedRevision})};
}

export function toggleSelection(previous: Answer | undefined, value: string, revision: number): Answer {
  const selected = previous?.selections ?? [];
  const selections = selected.includes(value) ? selected.filter(item => item !== value) : [...selected, value];
  const text = previous?.text ?? '';
  return {...previous, text, selections, mode: text.trim() || selections.length ? 'answered' : 'unanswered', questionRevision: revision};
}

function sorted(values: string[] = []) { return [...values].sort(); }

export function legacyFrequency(profile: ParticipantProfile): string {
  return (profile.frequencyVersion === 'weekly-days-v2' ? profile.legacyFrequency : profile.frequency) ?? '';
}

export function updateWeeklyDays(profile: ParticipantProfile, frequency: string): ParticipantProfile {
  const previous = legacyFrequency(profile);
  return {
    ...profile, frequency, frequencyVersion: 'weekly-days-v2', profileVersion: 2,
    ...(previous ? {legacyFrequency: previous} : {}),
  };
}

// Only the submitted contents count. Navigation, unsent help and save timestamps stay in the draft.
export function hasSubmissionEdits(draft: Draft, profile: Submission['profile'], submission: Submission): boolean {
  const answerValues = (answers: Draft['answers']) => QIDS.map(id => {
    const a = answers[id];
    return a ? [a.text, a.mode, a.questionRevision, a.confirmedRevision ?? null, sorted(a.selections)] : null;
  });
  return JSON.stringify(answerValues(draft.answers)) !== JSON.stringify(answerValues(submission.answers))
    || profile.frequency !== submission.profile.frequency
    || profile.profileVersion !== submission.profile.profileVersion
    || profile.frequencyVersion !== submission.profile.frequencyVersion
    || legacyFrequency(profile) !== legacyFrequency(submission.profile)
    || (profile.motivationText ?? '') !== (submission.profile.motivationText ?? '')
    || JSON.stringify(sorted(profile.motivations)) !== JSON.stringify(sorted(submission.profile.motivations));
}

export function displayAnswer(answer: Answer | undefined): string {
  if (!answer || answer.mode === 'unanswered') return '아직 적지 않음';
  if (answer.mode === 'unknown') return '아직 정하지 못해 유보했어요';
  if (answer.mode === 'skipped') return '건너뛰었어요';
  return [answer.text.trim(), answer.selections?.join(' · ')].filter(Boolean).join('\n') || '아직 적지 않음';
}
