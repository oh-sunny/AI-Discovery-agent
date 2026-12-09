import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Answer, ChatMessage, Draft, ParticipantProfile, ParticipantState, Qid, Question, Submission, Training } from '../shared/contracts';
import { api, errorText, RequestError, streamChat } from './api';
import { DEFAULT_PARTICIPANT_COPY, DISCOVERY_QUESTIONS } from '../shared/contracts';
import { displayAnswer, hasCoreResponse, hasSubmissionEdits, legacyFrequency, toggleSelection, LABELS, needsConfirmation, QIDS, routeFor, type Step, updateAnswer, updateWeeklyDays, WEEKLY_DAYS } from './model';

type SaveStatus = 'saved' | 'saving' | 'failed' | 'conflict';
type ChatTurn = Omit<ChatMessage, 'id' | 'createdAt'>;
type ActiveChat = {
  controller: AbortController;
  cardVisit: number;
  startTop: number;
  startedAtEnd: boolean;
  moved: boolean;
  revealed: boolean;
};
const QUICK = [
  {label:'쉽게 설명',prompt:'질문을 쉽게 설명해 주세요'},
  {label:'다른 예시',prompt:'다른 상황의 예를 보여 주세요'},
  {label:'생각할 점',prompt:'생각할 점 하나를 알려 주세요'}
];

const WORK_EXAMPLES: Record<string,string> = {
  '정보를 모아 정리하는 일': '여러 팀의 주간 실적을 한 표에 모으기',
  '자료를 확인·대조하는 일': '접수한 수량과 주문서의 수량 맞춰 보기',
  '내용을 작성·전달하는 일': '회의에서 정한 일을 담당자에게 알려 주기',
  '상태를 확인하고 후속 처리하는 일': '회신을 기다리는 건을 찾아 다시 연락하기'
};

export default function ParticipantView({logout}:{logout:()=>void}) {
  const [state, setState] = useState<ParticipantState | null>(null);
  const [error, setError] = useState('');
  const [identityConfirmed, setIdentityConfirmed] = useState(false);
  const [introConfirmed, setIntroConfirmed] = useState(false);
  const [showReceipt, setShowReceipt] = useState(true);
  const [profileViewStep, setProfileViewStep] = useState<'frequency'|'motivation'|'done'>('done');
  const [viewStep, setViewStep] = useState<Step>('work');
  const submitting = useRef(false);
  const submitAttempt = useRef<{expectedVersion:number;idempotencyKey:string} | null>(null);
  const [workBridgeConfirmed, setWorkBridgeConfirmed] = useState(false);
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatStatus, setChatStatus] = useState('');
  const [chatPreview, setChatPreview] = useState<ChatTurn | null>(null);
  const [unreadReplies, setUnreadReplies] = useState<string[]>([]);
  const [revealReply, setRevealReply] = useState<string | null>(null);
  const activeChat = useRef<ActiveChat | null>(null);
  const cardVisit = useRef(0);
  const chatEditRevision = useRef(0);
  const composingChat = useRef(false);
  const chatCompositionEndedAt = useRef(0);
  const [notice, setNotice] = useState('');
  const draftRef = useRef<Draft | null>(null);
  const versionRef = useRef(0);
  const editRef = useRef(0);
  const persistedRef = useRef(0);
  const pendingRef = useRef<Promise<boolean> | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const conflictRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  function loadState(s:ParticipantState) {
    activeChat.current?.controller.abort();
    setChatStatus(''); setChatPreview(null); setUnreadReplies([]); setRevealReply(null);
    draftRef.current = s.draft;
    versionRef.current = s.draft.version;
    editRef.current = persistedRef.current = 0;
    conflictRef.current = false;
    submitAttempt.current = null;
    setProfileViewStep(s.training.collectProfile && !s.readOnly ? 'frequency' : 'done');
    setViewStep('work');
    setWorkBridgeConfirmed(false);
    setState(s); setMessages(s.messages); setStatus('saved'); setError('');
  }
  useEffect(() => {
    let active = true;
    api<ParticipantState>('/api/participant/state')
      .then(s => { if(active) loadState(s); })
      .catch(e => { if(active) setError(errorText(e)); });
    return () => {
      active = false;
      activeChat.current?.controller.abort();
      if(timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);
  useLayoutEffect(() => {
    if (revealReply) scrollToReply(scrollRef.current, revealReply);
  }, [revealReply]);
  useEffect(() => {
    if (state && identityConfirmed && introConfirmed) document.querySelector<HTMLElement>('#stage-title')?.focus();
  }, [state?.participant.id, identityConfirmed, introConfirmed, profileViewStep, viewStep, workBridgeConfirmed]);
  useEffect(() => { const warn=(event:BeforeUnloadEvent)=>{if(editRef.current>persistedRef.current){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[]);

  function edit(next: Draft) {
    draftRef.current=next;
    setState(s => s ? {...s,draft:next} : s);
    editRef.current++;
    if(conflictRef.current) return;
    setStatus('saving');
    if(timerRef.current) clearTimeout(timerRef.current);
    timerRef.current=setTimeout(() => { void drain(); }, 650);
  }
  async function drain(): Promise<boolean> {
    if(timerRef.current) { clearTimeout(timerRef.current); timerRef.current=null; }
    if(conflictRef.current) return false;
    if(pendingRef.current) { await pendingRef.current; return editRef.current === persistedRef.current && !conflictRef.current; }
    const operation = (async () => {
      while(editRef.current > persistedRef.current) {
        const target=editRef.current;
        const snapshot=draftRef.current!;
        setStatus('saving');
        try {
          const saved=await api<Draft>('/api/participant/draft','PUT',{expectedVersion:versionRef.current,answers:snapshot.answers,step:snapshot.step,chatDraft:snapshot.chatDraft,...(snapshot.profile?{profile:snapshot.profile}:{}),...(snapshot.profileStep?{profileStep:snapshot.profileStep}:{})});
          versionRef.current=saved.version;
          persistedRef.current=target;
          draftRef.current={...draftRef.current!,version:saved.version,updatedAt:saved.updatedAt};
          setState(s => s ? {...s,draft:{...s.draft,version:saved.version,updatedAt:saved.updatedAt}} : s);
        } catch(e) {
          if(e instanceof RequestError && e.status===409) {conflictRef.current=true;setStatus('conflict');setError('다른 화면에서 초안이 바뀌었습니다. 현재 입력은 이 화면에 남아 있습니다. 서버 내용을 다시 불러오려면 아래 버튼을 선택해 주세요.');}
          else {setStatus('failed');setError(`저장에 실패했습니다. ${errorText(e)}`);}
          return false;
        }
      }
      setStatus('saved');setError('');return true;
    })();
    pendingRef.current=operation;
    try { return await operation; } finally { pendingRef.current=null; }
  }
  async function reload() {
    try {
      const fresh=await api<ParticipantState>('/api/participant/state');
      loadState(fresh);
      setProfileViewStep(fresh.readOnly ? 'done' : profileViewStep);
      setViewStep(viewStep);
      setWorkBridgeConfirmed(workBridgeConfirmed);
      setNotice('서버에 저장된 초안을 다시 불러왔습니다.');
    } catch(e) { setError(errorText(e)); }
  }
  function changeAnswer(id:Qid, text:string) { if(!state || state.readOnly)return; const q=question(state.training,id); edit({...draftRef.current!,step:id,answers:{...draftRef.current!.answers,[id]:updateAnswer(draftRef.current!.answers[id],text,q.revision)}}); }
  function changeMode(id:Qid, mode:Answer['mode']) { if(!state || state.readOnly)return; const q=question(state.training,id);const current=draftRef.current!.answers[id];edit({...draftRef.current!,step:id,answers:{...draftRef.current!.answers,[id]:{text:mode==='answered'?(current?.text??''):'',mode,questionRevision:q.revision,...(current?.confirmedRevision===undefined?{}:{confirmedRevision:current.confirmedRevision})}}}); }
  function selectOption(id: 'work'|'readiness', value: string) {
    const draft = draftRef.current;
    if (!state || state.readOnly || !draft) return;
    const answer = toggleSelection(draft.answers[id], value, question(state.training,id).revision);
    edit({...draft, step:id, answers:{...draft.answers, [id]:answer}});
  }
  function confirmChange(id:Qid) { if(!state)return; const q=question(state.training,id); const current=draftRef.current!.answers[id]; if(!current)return; edit({...draftRef.current!,step:id,answers:{...draftRef.current!.answers,[id]:{...current,confirmedRevision:q.semanticRevision}}}); }
  function changeProfile(next: ParticipantProfile) {
    if (!state || state.readOnly) return;
    const current = draftRef.current!;
    edit({...current, profile: next});
  }
  function changeMotivation(profile: ParticipantProfile, value: string) {
    if (value.trim()) {
      changeProfile({...profile, profileVersion: 2, motivationText: value});
      return;
    }
    const next = {...profile};
    delete next.motivationText;
    if (!next.frequencyVersion) delete next.profileVersion;
    changeProfile(next);
  }
  async function profileNext(next:'frequency'|'motivation'|'done') {if(!state||busy)return;setBusy(true);if(await drain()){cardVisit.current++;setProfileViewStep(next);}setBusy(false);}
  async function go(next:Step) {if(!state || busy)return;setBusy(true);if(await drain()) {cardVisit.current++;setViewStep(next);if(!state.readOnly)void api('/api/participant/events','POST',{type:'navigate',questionId:next==='review'?undefined:next}).catch(()=>{});setNotice('');}setBusy(false);}
  async function leave() {setBusy(true);if(await drain()){void api('/api/participant/events','POST',{type:'pause'}).catch(()=>{});logout();}else{setError('입력 내용이 저장되지 않아 화면에 남아 있습니다. 저장을 다시 시도한 뒤 나가 주세요.');setBusy(false);}}
  function confirmIdentity() {
    setIdentityConfirmed(true);
    if (!state?.readOnly) void api('/api/participant/events','POST',{type:'resume'}).catch(()=>{});
  }
  async function openDraft() {
    if (!state || busy) return;
    setBusy(true); setError('');
    try {
      const fresh = await api<ParticipantState>('/api/participant/state');
      loadState(fresh);
      if (fresh.readOnly && !state.readOnly) return;
      setShowReceipt(false);
      setIdentityConfirmed(true);
      setIntroConfirmed(true);
      setWorkBridgeConfirmed(false);
      setNotice('');
    } catch(e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  async function submit() {
    if (!state || busy || submitting.current || state.readOnly) return;
    if (!hasCoreResponse(draftRef.current!.answers)) {
      setError('업무·진행 방식·바꾸고 싶은 지점·바라는 변화 중 한 가지를 남겨 주세요. 아직 목표를 정하지 못했다면 바라는 변화에서 유보를 선택할 수 있습니다.');
      return;
    }
    submitting.current = true;
    setBusy(true); setError(''); setNotice('');
    try {
      if (!await drain()) return;
      if (submitAttempt.current?.expectedVersion !== versionRef.current) {
        submitAttempt.current = {expectedVersion:versionRef.current, idempotencyKey:crypto.randomUUID()};
      }
      const result = await api<Submission>('/api/participant/submit','POST',submitAttempt.current);
      if (!result?.id || !Number.isInteger(result.version) || !result.answers || !result.profile || !result.submittedAt)
        throw new Error('제출 결과를 확인하지 못했습니다. 다시 시도해 주세요.');
      submitAttempt.current = null;
      if (state.submissions.some(item => item.id === result.id)) {
        setNotice(`같은 내용으로 이미 제출한 결과 카드 v${result.version}입니다.`);
        return;
      }
      setState(s => s ? {...s, submissions:[...s.submissions, result]} : s);
      setShowReceipt(true);
    } catch(e) {
      setError(errorText(e));
      if (e instanceof RequestError && e.code === 'VERSION_CONFLICT') {
        conflictRef.current = true;
        setStatus('conflict');
      }
      if (e instanceof RequestError && e.code === 'READ_ONLY') setState(s => s ? {...s,readOnly:true} : s);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  function trackChatScroll() {
    const attempt = activeChat.current;
    if (attempt && Math.abs((scrollRef.current?.scrollTop ?? 0) - attempt.startTop) > 1) attempt.moved = true;
  }
  function revealUnread() {
    const [first, ...remaining] = unreadReplies;
    if (!first) return;
    scrollToReply(scrollRef.current, first);
    setUnreadReplies(remaining);
  }
  function cancelChat() {
    activeChat.current?.controller.abort();
    setChatStatus('도움 요청을 취소했습니다.');
  }
  function handleChatKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (composingChat.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    // Chromium can deliver the Enter that finalizes Korean input just after compositionend.
    if (chatCompositionEndedAt.current && performance.now() - chatCompositionEndedAt.current < 50) {
      chatCompositionEndedAt.current = 0;
      return;
    }
    if (!event.repeat) void sendChat(event.currentTarget.value, true);
  }
  async function sendChat(text: string, fromComposer = false) {
    const draft = draftRef.current;
    if (!state || !draft || state.readOnly || activeChat.current || !text.trim() || step === 'review') return;
    if (fromComposer && draft.chatDraft !== text) return;
    const questionId = step;
    const questionRevision = question(state.training, questionId).revision;
    const adapter = state.chatAdapter ?? 'mock';
    const viewport = scrollRef.current;
    if (!viewport) return;
    const attempt: ActiveChat = {
      controller: new AbortController(), cardVisit: cardVisit.current, startTop: viewport.scrollTop,
      startedAtEnd: viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 32,
      moved: false, revealed: false,
    };
    const inputRevision = chatEditRevision.current;
    const {signal} = attempt.controller;
    activeChat.current = attempt;
    setChatBusy(true);
    setChatStatus('도움 응답을 기다리고 있습니다.');
    const canReveal = () => attempt.startedAtEnd && !attempt.moved && cardVisit.current === attempt.cardVisit
      && Math.abs(viewport.scrollTop - attempt.startTop) <= 1;
    try {
      if (!await drain()) {
        if (!signal.aborted) setChatStatus('초안을 저장한 뒤 도움을 다시 요청해 주세요.');
        return;
      }
      if (signal.aborted) return;
      const requestId = crypto.randomUUID();
      const context = {
        requestId, questionId, questionRevision, answerSnapshot: draftRef.current?.answers[questionId]?.text ?? '',
        draftVersion: versionRef.current,
      };
      const userText = text.trim();
      const message = await streamChat({...context, text: userText}, {
        signal,
        onDelta: delta => {
          if (signal.aborted || adapter === 'mock') return;
          setChatPreview(previous => ({...context, userText, adapter, response: (previous?.response ?? '') + delta}));
          setChatStatus('응답을 받고 있습니다.');
          if (!attempt.revealed && canReveal()) {
            attempt.revealed = true;
            setRevealReply(requestId);
          }
        },
      });
      if (signal.aborted) return;
      setMessages(previous => previous.some(item => item.id === message.id) ? previous : [...previous, message]);
      if (!attempt.revealed && canReveal()) {
        setRevealReply(message.requestId);
        attempt.revealed = true;
      }
      if (!attempt.revealed || cardVisit.current !== attempt.cardVisit) {
        setUnreadReplies(previous => [...previous, message.requestId]);
        setChatStatus('');
      } else {
        setChatStatus('도움 응답이 도착했습니다.');
      }
      if (fromComposer && inputRevision === chatEditRevision.current && draftRef.current?.chatDraft === text) {
        edit({...draftRef.current, chatDraft: ''});
      }
    } catch (e) {
      if (!signal.aborted) setChatStatus(`도움을 받지 못했습니다. ${errorText(e)}`);
    } finally {
      activeChat.current = null;
      setChatPreview(null);
      setChatBusy(false);
    }
  }
  if(error && !state) return <div className="center-screen error" role="alert">{error}</div>;
  if(!state) return <div className="center-screen">참가자 정보를 불러오는 중입니다…</div>;
  const {training,participant,draft,submissions,readOnly}=state;
  const route=routeFor(draft.answers,state.pendingChanges,viewStep);
  const step=route.includes(viewStep) ? viewStep : 'review';
  const stepIndex=route.indexOf(step);
  const latest=submissions.filter(item => hasCoreResponse(item.answers)).at(-1);
  const profileStep=training.collectProfile&&!readOnly?profileViewStep:'done';
  const profile=draft.profile??{frequency:participant.frequency,motivations:participant.motivations};
  const pending=QIDS.filter(id=>needsConfirmation(draft.answers[id],question(training,id)));
  const showBridge = profileStep === 'done' && !workBridgeConfirmed && step !== 'review';
  const currentQuestion = step === 'review' ? null : question(training,step);
  const copy = training.participantCopy ?? DEFAULT_PARTICIPANT_COPY;
  const previousFrequency = legacyFrequency(profile);
  const weeklyDays = profile.frequencyVersion === 'weekly-days-v2' ? profile.frequency : '';
  const chatUnavailable = readOnly || step === 'review' || profileStep !== 'done' || showBridge;
  const chatTurns = chatPreview ? [...messages, chatPreview] : messages;
  const progressTitle = showBridge ? '업무 탐색 안내' : profileStep !== 'done' ? '사전 경험 · 참여 계기' : step === 'review' ? '제출 전 확인' : `${stepIndex+1} / ${route.length-1} · 질문 카드`;
  return <div className="desktop-app">
    <div className="app-frame">
      <header className="topbar"><div className="brand"><span className="brand-dot"/><strong>교육 전 업무 탐색</strong></div><div className="top-links"><details className="training-menu"><summary>{training.title} · 교육 안내</summary><div className="training-pop"><TrainingInfo training={training}/></div></details><button className="text-btn" onClick={()=>void leave()} disabled={busy}>나가기</button></div></header>
      {showReceipt && latest ? <Completion training={training} copy={copy.completion} latest={latest} readOnly={readOnly}
        changed={hasSubmissionEdits(draft, profile, latest)} busy={busy} error={error} openDraft={openDraft}/> : !identityConfirmed ? <main className="identity-page">
        <span className="eyebrow">배정 정보 확인</span><h1>본인에게 안내된 교육이 맞나요?</h1>
        <p className="muted">등록 정보와 일치하는 교육을 찾았습니다.</p>
        <dl className="identity-list"><div><dt>이름</dt><dd>{participant.name}</dd></div><div><dt>소속</dt><dd>{participant.company} · {participant.team}</dd></div><div><dt>배정된 교육</dt><dd>{training.title}</dd></div></dl>
        <p className="fineprint">배정된 교육이나 소속이 다르면 교육 담당자에게 문의해 주세요.</p>
        <button className="primary" onClick={confirmIdentity}>제 정보가 맞습니다 · 계속하기</button>
      </main> : !introConfirmed ? <main className="identity-page training-intro">
        <span className="eyebrow">나의 교육</span><h1>{training.title}</h1>
        <p className="stage-lead participant-copy">{copy.intro}</p>
        <p className="fineprint">작성 중인 내용은 임시저장됩니다. 마지막에 직접 제출한 응답만 교육 준비에 사용되며, 도움 대화는 제출에 포함되지 않습니다.</p>
        <button className="primary" onClick={()=>setIntroConfirmed(true)}>탐색 시작하기</button>
      </main> : <div className="work-shell">
        <section className="left-panel"><div className="left-scroll">
          <div className="progress"><span>{progressTitle}</span><span>{profileStep !== 'done' || showBridge ? '시작하기' : `${Math.round((stepIndex+1)/route.length*100)}%`}</span></div><div className="progress-track"><span style={{width:profileStep !== 'done' || showBridge ? '8%' : `${(stepIndex+1)/route.length*100}%`}}/></div>
          {profileStep !== 'done' ? <section className="stage">
            <span className="eyebrow">{profileStep==='frequency'?'AI 사용 경험':'참여 계기'}</span>
            {profileStep === 'frequency' ? <>
              <h1 id="stage-title" tabIndex={-1}>지난 일주일간, 업무에서 AI를 사용한 날은 며칠인가요?</h1>
              <p className="stage-lead">하루에 여러 번 사용했어도 하루로 세어 주세요.</p>
              <div className="choice-grid" role="group" aria-label="지난 일주일간 AI 사용일수">
                {WEEKLY_DAYS.map(value => <button key={value} className="choice-card" aria-pressed={weeklyDays === value}
                  onClick={() => changeProfile(updateWeeklyDays(profile, weeklyDays === value ? '' : value))}>{value}</button>)}
              </div>
              {previousFrequency && <p className="notice">기존 응답 · 이전 AI 사용 빈도 {previousFrequency}</p>}
            </> : <>
              <h1 id="stage-title" tabIndex={-1}>이번 교육에 참여하게 된 계기가 있나요?</h1>
              <p className="stage-lead">떠오르는 계기가 있다면 짧게 적어 주세요. 빈칸으로 넘어갈 수 있습니다.</p>
              <label className="other-motivation">참여 계기 (선택)
                <input maxLength={300} value={profile.motivationText ?? ''} onChange={event => changeMotivation(profile, event.target.value)}/>
              </label>
              {profile.motivations.length > 0 && <p className="notice">기존 응답 · 이전 참여 계기 {profile.motivations.join(', ')}</p>}
            </>}
          </section> : showBridge ? <section className="stage">
            <h1 id="stage-title" tabIndex={-1}>이제 평소의 업무 흐름을 살펴볼게요</h1>
            <p className="stage-lead participant-copy">{copy.transition}</p>
          </section> : step==='review' ? <Review draft={draft} latest={latest} profile={profile} editProfile={training.collectProfile&&!readOnly?()=>void profileNext('frequency'):undefined} submissions={submissions} pending={pending} readOnly={readOnly} go={go}/> : <section className="stage">
            <span className="eyebrow">{LABELS[step]}</span><h1 id="stage-title" tabIndex={-1}>{currentQuestion!.title}</h1><p className="stage-lead">{currentQuestion!.hint}</p>
            {needsConfirmation(draft.answers[step],currentQuestion!) && <div className="change-card"><strong>질문이 바뀌었습니다</strong><p>이전 질문: {currentQuestion!.previousTitle || '이전 질문 문구를 확인할 수 없습니다.'}</p><p>새 질문: {currentQuestion!.title}</p><p>변경 이유: {currentQuestion!.changeReason || '이유가 제공되지 않았습니다.'}</p><p>현재 답변: {displayAnswer(draft.answers[step])}</p><button disabled={readOnly} onClick={()=>confirmChange(step)}>기존 답을 확인했습니다</button></div>}
            {draft.previousAnswers?.[step]?.length ? <details className="legacy"><summary>질문 변경 전 원문 보기</summary>{draft.previousAnswers[step]!.map((old,i)=><div key={i}><p>당시 질문: {old.questionTitle} (v{old.questionRevision})</p><p>보존된 답: {displayAnswer(old.answer)}</p></div>)}</details> : null}
            {step==='work' && <div className="work-candidates">
              <p className="answer-note" id="work-examples">업무를 떠올리는 데 참고해 주세요. 여러 항목에 걸쳐도 괜찮습니다. 목록에 없는 일은 아래에 적어 주세요.</p>
              <div className="choice-grid" role="group" aria-label="반복 업무 선택" aria-describedby="work-examples">
                {[...new Set([...Object.keys(WORK_EXAMPLES), ...(draft.answers.work?.selections ?? [])])].map(value =>
                  <button key={value} className="choice-card" aria-pressed={Boolean(draft.answers.work?.selections?.includes(value))}
                    disabled={readOnly} onClick={()=>selectOption('work', value)}>
                    <strong>{value}</strong><small>{Object.hasOwn(WORK_EXAMPLES, value) ? WORK_EXAMPLES[value] : '이전에 선택한 항목'}</small>
                  </button>)}
              </div>
            </div>}
            {step!=='work' && (draft.answers.work?.selections?.length ?? 0)>1 && <details className="work-context">
              <summary>앞에서 고른 업무 {draft.answers.work!.selections!.length}개</summary>
              <p>{draft.answers.work!.selections!.join(' · ')}</p><p>함께 이야기하고 싶은 업무의 내용을 아래 한 칸에 이어 적어 주세요.</p>
            </details>}
            <label htmlFor="answer" className="sr-only">{LABELS[step]} 답변</label><textarea id="answer" className="answer-input" value={draft.answers[step]?.text??''} onChange={e=>changeAnswer(step,e.target.value)} placeholder={step==='flow'?'동료에게 설명하듯 업무 흐름을 이어서 적어 주세요.':'본인의 업무와 생각을 적어 주세요.'} disabled={readOnly}/>
            {step==='readiness'&&training.collectProfile&&<fieldset className="readiness-options"><legend>필요한 준비·지원</legend>{['자료 확인','공유 권한','검토 담당','범위 확인','도구·계정'].map(value=><label key={value}><input type="checkbox" checked={Boolean(draft.answers.readiness?.selections?.includes(value))} onChange={()=>selectOption('readiness',value)} disabled={readOnly}/>{value}</label>)}</fieldset>}
            <div className="mode-row">{(step==='goal'||step==='readiness')&&<button className={draft.answers[step]?.mode==='unknown'?'selected':''} aria-pressed={draft.answers[step]?.mode==='unknown'} onClick={()=>changeMode(step,'unknown')} disabled={readOnly}>{step==='goal'?'아직 바라는 변화를 정하지 못했어요':'아직 확인하지 못한 조건이 있어요'}</button>}{['unknown','skipped'].includes(draft.answers[step]?.mode??'')&&<><span className="answer-note">{displayAnswer(draft.answers[step])}</span><button onClick={()=>changeMode(step,'unanswered')} disabled={readOnly}>다시 쓰기</button></>}</div>
            {readOnly && <p className="notice warn">서버 기준 마감되어 조회만 할 수 있습니다.</p>}
          </section>}
        </div><footer className="left-footer">
          <div className="footer-meta"><span role="status">{status==='saving'?'초안 임시저장 중…':status==='failed'?'임시저장 실패':status==='conflict'?'저장 충돌 · 입력 유지':'초안 임시저장됨'}</span><span>{readOnly?'마감됨':`마지막 제출 ${latest?`v${latest.version}`:'없음'}`}</span></div>
          {error && <div role="alert" className="error save-error">{error}{status==='failed'&&<button onClick={()=>void drain()}>다시 저장</button>}{status==='conflict'&&<button onClick={()=>void reload()}>서버 초안 다시 불러오기</button>}</div>}{notice&&<p role="status" className="notice-text">{notice}</p>}
          <div className="foot-actions">{profileStep!=='done'?<><button disabled={busy||profileStep==='frequency'} onClick={()=>void profileNext('frequency')}>이전</button><button className="primary" disabled={busy} onClick={()=>void profileNext(profileStep==='frequency'?'motivation':'done')}>다음</button></>:showBridge?<><button onClick={()=>setIntroConfirmed(false)}>교육 안내</button><button className="primary" onClick={()=>setWorkBridgeConfirmed(true)}>업무 살펴보기</button></>:<><button onClick={()=>go(route[Math.max(0,stepIndex-1)])} disabled={stepIndex===0||busy}>이전</button>{stepIndex<route.length-1?<button className="primary" onClick={()=>go(route[stepIndex+1])} disabled={busy}>다음</button>:<button className="primary" onClick={submit} disabled={busy||readOnly}>{latest?'수정 내용 최종 제출':'최종 제출하기'}</button>}</>}</div>
          {step==='review' && latest && <button className="receipt-link" disabled={busy} onClick={async()=>{if(await drain())setShowReceipt(true);}}>마지막 제출본 보기</button>}
          {pending.length>0&&step==='review'&&<p className="fineprint">변경된 질문의 기존 답을 확인해 주세요. 미확인 상태에서도 제출할 수 있습니다.</p>}
        </footer></section>
        <aside className="chat-panel">
          <div className="chat-head">
            <span className="chat-symbol" aria-hidden="true">✦</span><h2>생각을 돕는 대화</h2>
            <p>{state.chatAdapter === 'gemini' ? 'Google Gemini API를 통해 AI가 답합니다.' : state.chatAdapter === 'openrouter' ? 'OpenRouter를 통해 AI가 답합니다.' : '모의 도움입니다. 실제 AI와 연결되어 있지 않습니다.'}</p>
          </div>
          <div className="chat-target"><span>지금 살펴보는 질문</span><strong>{showBridge?'내 업무 살펴보기':profileStep!=='done'?'사전 경험과 참여 계기':step==='review'?'결과 카드 확인':currentQuestion!.title}</strong></div>
          <div className="chat-scroll" ref={scrollRef} onScroll={trackChatScroll}>
            {chatTurns.length === 0 && <div className="chat-empty"><span className="empty-line"/><p>막히는 부분이 있다면 질문을 남겨 주세요. 다른 상황의 예시나 생각할 점을 보여드립니다.</p></div>}
            {chatTurns.map(message => <div className="chat-message" key={message.requestId}>
              <span className="chat-meta">{LABELS[message.questionId]} · 질문 v{message.questionRevision}
                {message.answerSnapshot !== (draft.answers[message.questionId]?.text ?? '') && <em> · 수정 전 답 기준</em>}
                {message.questionId !== step && <em> · 이전 질문 카드</em>}
              </span>
              <div className="user-bubble">{message.userText}</div>
              <div className="bot-bubble" data-chat-response={message.requestId}>
                <span className="chat-adapter">{message.adapter === 'gemini' ? 'Google Gemini AI' : message.adapter === 'openrouter' ? 'OpenRouter AI' : '모의 도움'}</span>
                {message.response}
              </div>
              <details><summary>요청 당시 답변 보기</summary><p>{message.answerSnapshot || '(빈 답변)'}</p></details>
            </div>)}
          </div>
          <div className="chat-bottom">
            {unreadReplies.length > 0 && <button className="chat-unread" onClick={revealUnread}>새 응답 {unreadReplies.length}개</button>}
            <p className="sr-only" role="status">{unreadReplies.length ? `새 응답 ${unreadReplies.length}개가 도착했습니다.` : ''}</p>
            {chatStatus && <p className="chat-status" role="status">{chatStatus}</p>}
            <div className="quick-actions">{QUICK.map(({label,prompt}) => <button key={prompt} aria-label={prompt} onClick={() => void sendChat(prompt)} disabled={chatUnavailable || chatBusy}>{label}</button>)}</div>
            <label htmlFor="chat-draft" className="sr-only">도움 요청 작성</label>
            <textarea id="chat-draft" value={draft.chatDraft} disabled={chatUnavailable}
              placeholder={profileStep !== 'done' || showBridge ? '업무 질문부터 도움을 요청할 수 있습니다.' : '무엇이 막히나요?'}
              onChange={event => {
                chatEditRevision.current++;
                edit({...draftRef.current!, chatDraft: event.target.value});
              }}
              onCompositionStart={() => { composingChat.current = true; }}
              onCompositionEnd={() => { composingChat.current = false; chatCompositionEndedAt.current = performance.now(); }}
              onKeyDown={handleChatKey}
              onKeyUp={event => { if (event.key === 'Enter' && !composingChat.current) chatCompositionEndedAt.current = 0; }}
            />
            <div className="compose-row">
              <small>Enter로 전송 · Shift+Enter로 줄바꿈<br/>도움 대화는 제출에 포함되지 않습니다.</small>
              {chatBusy ? <button onClick={cancelChat}>요청 취소</button>
                : <button onClick={() => void sendChat(draft.chatDraft, true)} disabled={chatUnavailable || !draft.chatDraft.trim()}>보내기</button>}
            </div>
          </div>
        </aside>
      </div>}
    </div>
  </div>;
}

function scrollToReply(viewport: HTMLDivElement | null, requestId: string) {
  const reply = viewport?.querySelector(`[data-chat-response="${CSS.escape(requestId)}"]`);
  if (!viewport || !reply) return;
  const view = viewport.getBoundingClientRect();
  const bounds = reply.getBoundingClientRect();
  if (bounds.top < view.top || bounds.bottom > view.bottom) viewport.scrollTop += bounds.top - view.top - 8;
}

function Completion({training, copy, latest, readOnly, changed, busy, error, openDraft}:{
  training:Training; copy:string; latest:Submission; readOnly:boolean; changed:boolean; busy:boolean; error:string; openDraft:()=>void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <main className="identity-page completion">
    <div className="completion-heading">
      <span className="completion-mark" aria-hidden="true">✓</span>
      <h1 ref={heading} tabIndex={-1}>{changed ? '수정 초안이 있습니다' : '제출되었습니다!'}</h1>
      {!changed && <p>응답해 주셔서 감사합니다.</p>}
    </div>
    <p className="stage-lead participant-copy">{changed
      ? `교육 담당자에게 전달된 내용은 결과 카드 v${latest.version}입니다. 이후에 고친 내용은 초안에 저장되어 있습니다.`
      : copy}</p>
    <section className="completion-training" aria-label="예정된 교육">
      <h2>{training.title}</h2>
      <dl className="intro-list">
        <div><dt>교육 일정</dt><dd>{training.schedule?.trim() || '아직 등록된 교육 일정이 없습니다. 교육 담당자에게 확인해 주세요.'}</dd></div>
      </dl>
    </section>
    <details className="submitted-details">
      <summary>제출한 결과 카드 v{latest.version} 보기</summary>
      <p>제출 시각 {new Date(latest.submittedAt).toLocaleString('ko-KR')}</p>
      <dl className="review-list">{latest.questions.map(q => <div key={q.id}>
        <dt>{q.title}</dt><dd>{displayAnswer(latest.answers[q.id])}</dd>
      </div>)}</dl>
      <ProfileAnswers profile={latest.profile}/>
    </details>
    <p className="fineprint">{readOnly ? '교육 응답이 마감되었습니다. 제출한 내용을 위에서 확인할 수 있습니다.' : '고칠 내용이 있으면 마감 전에 수정한 뒤 다시 제출해 주세요.'}</p>
    {error && <p role="alert" className="error">{error}</p>}
    <button onClick={openDraft} disabled={busy}>{readOnly ? '작성 내용 열람하기' : changed ? '수정 초안 이어쓰기' : '제출 내용 수정하기'}</button>
  </main>;
}

function question(training:Training,id:Qid):Question { return training.questions.find(q=>q.id===id) ?? {id,...DISCOVERY_QUESTIONS[id],revision:1,semanticRevision:1}; }

function ProfileAnswers({profile}: {profile: ParticipantProfile}) {
  const previousFrequency = legacyFrequency(profile);
  return <dl className="profile-answers">
    {profile.frequencyVersion === 'weekly-days-v2' && <div><dt>지난 일주일간 AI 사용일수</dt><dd>{profile.frequency || '응답 없음'}</dd></div>}
    {profile.motivationText && <div><dt>참여 계기</dt><dd>{profile.motivationText}</dd></div>}
    {previousFrequency && <div><dt>이전 AI 사용 빈도 (기존 응답)</dt><dd>{previousFrequency}</dd></div>}
    {profile.motivations.length > 0 && <div><dt>이전 참여 계기 (기존 응답)</dt><dd>{profile.motivations.join(', ')}</dd></div>}
    {!profile.frequencyVersion && !profile.motivationText && !previousFrequency && !profile.motivations.length && <div><dt>사전 경험·참여 계기</dt><dd>응답 없음</dd></div>}
  </dl>;
}

function Review({draft,latest,profile,editProfile,submissions,pending,readOnly,go}:{
  draft:Draft; latest?:Submission; profile:ParticipantProfile; editProfile?:()=>void; submissions:Submission[];
  pending:Qid[]; readOnly:boolean; go:(s:Step)=>void;
}) {
  return <section className="stage review">
    <span className="eyebrow">RESULT CARD · {latest ? `마지막 제출 v${latest.version}` : '제출 전'}</span>
    <h1 id="stage-title" tabIndex={-1}>작성한 업무변화 탐색 내용을 확인해 주세요</h1>
    <p className="stage-lead">지금까지 적은 내용과 유보 항목을 모았습니다. 최종 제출하면 담당자가 확인할 수 있습니다.</p>
    {latest && <p className="notice">마지막 제출 v{latest.version} · {new Date(latest.submittedAt).toLocaleString('ko-KR')}. 현재 초안은 별도로 저장됩니다.</p>}
    {pending.length > 0 && <p className="notice warn">질문이 바뀐 항목: {pending.map(id => LABELS[id]).join(', ')}. 해당 카드에서 기존 답을 확인해 주세요.</p>}
    {!hasCoreResponse(draft.answers) && <p className="notice warn">아직 제출할 핵심 응답이 없습니다. 업무·진행 방식·바꾸고 싶은 지점·바라는 변화 중 한 가지를 남겨 주세요. 바라는 변화가 미정이면 해당 질문에서 유보를 선택할 수 있습니다.</p>}
    <dl className="review-list">
      {routeFor(draft.answers, pending).map(id => id !== 'review' && <div key={id}>
        <dt>{LABELS[id]}</dt><dd>{displayAnswer(draft.answers[id])}<button className="edit-link" onClick={() => go(id)}>{readOnly ? '보기' : '수정'}</button></dd>
      </div>)}
    </dl>
    <details className="legacy">
      <summary>함께 제출할 사전 경험·참여 이유</summary>
      <ProfileAnswers profile={profile}/>
      {editProfile && <button onClick={editProfile}>사전 경험·참여 이유 수정</button>}
    </details>
    {submissions.length > 0 && <section className="history">
      <h2>이전 제출본</h2>
      {[...submissions].reverse().map(submission => <details key={submission.id}>
        <summary>결과 카드 v{submission.version} · {new Date(submission.submittedAt).toLocaleString('ko-KR')}</summary>
        <dl>{QIDS.map(id => <div key={id}><dt>{LABELS[id]}</dt><dd>{displayAnswer(submission.answers[id])}</dd></div>)}</dl>
        <ProfileAnswers profile={submission.profile}/>
        <p>질문지 v{submission.questionVersion}</p>
        <details><summary>제출 당시 질문 문구</summary>{submission.questions.map(item => <p key={item.id}>{LABELS[item.id]}: {item.title}</p>)}</details>
      </details>)}
    </section>}
    {readOnly && <p className="notice warn">마감되어 제출할 수 없습니다. 이전 제출본은 계속 확인할 수 있습니다.</p>}
  </section>;
}

export function TrainingInfo({training}:{training:Training}) {
  return <div className="training-info">
    <h2>{training.title}</h2>
    <p>{training.summary}</p>
    <dl>
      <div><dt>교육 회사</dt><dd>{training.company}</dd></div>
      <div><dt>대상</dt><dd>{training.audience}</dd></div>
      <div><dt>현재 상태</dt><dd>{training.currentState}</dd></div>
      <div><dt>범위</dt><dd>{training.scope}</dd></div>
      <div><dt>고정 조건</dt><dd>{training.fixedConditions}</dd></div>
      <div><dt>조정 가능 조건</dt><dd>{training.adjustableConditions}</dd></div>
      <div><dt>교육 환경</dt><dd>{training.environment}</dd></div>
      <div><dt>가정·제한</dt><dd>{training.assumptions}</dd></div>
    </dl>
    <h3>커리큘럼</h3>
    <ol>{training.curriculum.map((item, index) => <li key={index}>
      <strong>{item.title} · {item.minutes}분</strong><br/>{item.activity}<br/>산출물: {item.output}
    </li>)}</ol>
    {training.sources.length > 0 && <details><summary>참고 자료</summary><ul>{training.sources.map((source, index) => <li key={index}>
      <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
    </li>)}</ul></details>}
  </div>;
}

