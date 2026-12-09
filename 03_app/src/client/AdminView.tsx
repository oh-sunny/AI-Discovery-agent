import { useEffect, useRef, useState } from 'react';
import type { AdminDetail, Answer, Qid, Question, Submission, Training } from '../shared/contracts';
import { api, errorText, RequestError } from './api';
import AdminWorkbookImport from './AdminWorkbookImport';
import { DEFAULT_PARTICIPANT_COPY, hasCoreResponse, type ParticipantCopy } from '../shared/contracts';
import { displayAnswer, LABELS, QIDS } from './model';

import {stateLabels,wordRule,type DiscoveryReport,type Evidence} from '../shared/report-contracts';

type Tab = 'overview'|'settings'|'curriculum'|'questions'|'roster'|'submissions'|'reports'|'copy';
type Page = 'discovery'|'list'|'create'|'detail';
type PublishChoice = Partial<Record<Qid,{semantic:boolean;reason:string}>>;
type History = {participant:AdminDetail['roster'][number];submissions:Submission[]};
const menuGroups:{title:string;items:{id:Tab;label:string}[]}[]=[
  {title:'교육 관리',items:[{id:'overview',label:'교육 상세'},{id:'curriculum',label:'커리큘럼'},{id:'settings',label:'교육 설정'},{id:'roster',label:'대상자 · 코드'}]},
  {title:'사전 디스커버리',items:[{id:'copy',label:'참가자 안내 문구'},{id:'questions',label:'질문지'},{id:'submissions',label:'제출 현황'},{id:'reports',label:'AI 보고서'}]}
];
const formatDate=(value:string|null|undefined)=>value?new Date(value).toLocaleString('ko-KR'):'미설정';
const surveyStatus=(training:Training)=>!training.published?'준비 중':training.closed||(training.deadline&&Date.parse(training.deadline)<=Date.now())?'마감':'진행 중';

export default function AdminView({logout}:{logout:()=>void}) {
  const [trainings,setTrainings]=useState<Training[]>([]);
  const [summaries,setSummaries]=useState<Record<string,AdminDetail>>({});
  const [detail,setDetail]=useState<AdminDetail|null>(null);
  const [selected,setSelected]=useState('');
  const selectionRequest=useRef(0);
  const historyRequest=useRef(0);
  const [page,setPage]=useState<Page>('list');
  const [tab,setTab]=useState<Tab>('overview');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [loadingList,setLoadingList]=useState(true);
  const [settings,setSettings]=useState<Partial<Training>>({});
  const [questions,setQuestions]=useState<Question[]>([]);
  const [choices,setChoices]=useState<PublishChoice>({});
  const [newTraining,setNewTraining]=useState({title:'',company:'',schedule:'',summary:''});
  const [selectedPerson,setSelectedPerson]=useState('');
  const [history,setHistory]=useState<History|null>(null);
  useEffect(()=>{void loadTrainings();},[]);
  async function loadTrainings() {
    setLoadingList(true);
    try {
      const list=await api<Training[]>('/api/admin/trainings');setTrainings(list);
      const values=await Promise.all(list.map(t=>api<AdminDetail>(`/api/admin/trainings/${encodeURIComponent(t.id)}`)));
      setSummaries(Object.fromEntries(values.map(d=>[d.training.id,d])));
      const id=new URLSearchParams(location.search).get('trainingId');
      if(id&&list.some(t=>t.id===id)&&!selected) await selectTraining(id);
    }catch(e){setError(errorText(e));}finally{setLoadingList(false);}
  }
  async function selectTraining(id:string) {
    const request=++selectionRequest.current;++historyRequest.current;
    setPage('detail');setSelected(id);setDetail(null);setHistory(null);setSelectedPerson('');setNotice('');
    window.history.replaceState(null,'',`/admin?trainingId=${encodeURIComponent(id)}`);
    try {
      const d=await api<AdminDetail>(`/api/admin/trainings/${encodeURIComponent(id)}`);
      if(request!==selectionRequest.current)return;
      setDetail(d);setSummaries(s=>({...s,[id]:d}));setSettings({...d.training});setQuestions(d.training.draftQuestions.map(q=>({...q})));setChoices({});setError('');
    }catch(e){if(request===selectionRequest.current)setError(errorText(e));}
  }
  function goList(){++selectionRequest.current;setPage('list');setTab('overview');setError('');setNotice('');window.history.replaceState(null,'','/admin');}
  async function reloadRoster() {
    const request = selectionRequest.current;
    const updated = await api<AdminDetail>(`/api/admin/trainings/${encodeURIComponent(selected)}`);
    if (selectionRequest.current !== request) return;
    setDetail(updated);
    setSummaries(previous => ({...previous, [updated.training.id]:updated}));
  }
  async function refresh(){if(selected)await selectTraining(selected);}
  async function perform(action:()=>Promise<void>,success:string){setBusy(true);setError('');setNotice('');try{await action();setNotice(success);}catch(e){setError(errorText(e));}finally{setBusy(false);}}
  async function createTraining(){await perform(async()=>{const created=await api<Training>('/api/admin/trainings','POST',newTraining);setTrainings(t=>[...t,created]);setNewTraining({title:'',company:'',schedule:'',summary:''});setTab('overview');await selectTraining(created.id);},'교육을 등록했습니다. 커리큘럼과 대상자를 이어서 설정하세요.');}
  async function saveSettings(curriculumOnly=false){await perform(async()=>{
    const allowed=['title','company','summary','category','objectives','currentState','audience','scope','fixedConditions','adjustableConditions','environment','assumptions','schedule','deadline','closed','sources'] as const;
    const payload=curriculumOnly?{curriculum:settings.curriculum}:Object.fromEntries(allowed.map(key=>[key,settings[key]]));
    const updated=await api<Training>(`/api/admin/trainings/${selected}`,'PATCH',payload);setTrainings(ts=>ts.map(t=>t.id===updated.id?updated:t));await refresh();
  },curriculumOnly?'커리큘럼을 저장했습니다.':'교육 설정을 저장했습니다.');}
  async function saveQuestions(){await perform(async()=>{await api<Training>(`/api/admin/trainings/${selected}/questions`,'PUT',{questions});await refresh();},'질문 초안을 저장했습니다. 확정 전까지 참가자에게 반영되지 않습니다.');}
  async function publish(){
    if(JSON.stringify(questions)!==JSON.stringify(detail?.training.draftQuestions)){setError('질문 초안을 먼저 저장해 주세요.');return;}
    const changed=questions.filter(q=>{const old=detail?.training.questions.find(x=>x.id===q.id);return !old||old.title!==q.title||old.hint!==q.hint;});
    if(!changed.length&&detail?.training.published){setError('확정할 질문 변경이 없습니다.');return;}
    for(const q of changed){if(detail?.training.questions.some(old=>old.id===q.id)&&(!choices[q.id]||!choices[q.id]?.reason.trim())){setError(`${LABELS[q.id]}의 변경 성격과 이유를 적어 주세요.`);return;}}
    await perform(async()=>{const changes=Object.fromEntries(changed.filter(q=>detail?.training.questions.some(old=>old.id===q.id)).map(q=>[q.id,choices[q.id]]));await api<Training>(`/api/admin/trainings/${selected}/publish`,'POST',{changes});await refresh();},'질문지를 확정했습니다. 의미가 바뀐 항목은 참가자에게 기존 답 확인을 요청합니다.');
  }
  async function showHistory(pid:string){const selection=selectionRequest.current;const request=++historyRequest.current;setSelectedPerson(pid);setHistory(null);try{const result=await api<History>(`/api/admin/trainings/${selected}/participants/${pid}/submissions`);if(selection===selectionRequest.current&&request===historyRequest.current)setHistory(result);}catch(e){setError(errorText(e));}}
  function openTab(next:Tab){setTab(next);setError('');setNotice('');}
  const training=detail?.training;
  const stats=detail?.stats;
  const latestValid=history?.submissions.findLast(s=>hasCoreResponse(s.answers));
  const activeArea=page==='detail'
    ? (['copy','questions','submissions','reports'] as Tab[]).includes(tab)?'discovery':'list'
    : page;
  return <div className="admin-app"><header className="topbar"><div className="brand"><span className="brand-dot"/><strong>디스커버리 · 교육 운영</strong></div><div className="top-links"><span>인증된 관리자</span><button className="text-btn" disabled={busy} onClick={logout}>로그아웃</button></div></header>
    <div className="admin-layout"><aside className="admin-sidebar"><h2>교육 운영</h2>
      <nav aria-label="전체 메뉴"><button disabled={busy} className={activeArea==='list'?'on':''} aria-current={activeArea==='list'?'page':undefined} onClick={goList}>교육 관리</button>
      <button disabled={busy} className={activeArea==='create'?'on':''} aria-current={activeArea==='create'?'page':undefined} onClick={()=>{setPage('create');setError('');setNotice('');}}>새 교육 등록</button>
      <button disabled={busy} className={activeArea==='discovery'?'on':''} aria-current={activeArea==='discovery'?'page':undefined} onClick={()=>{goList();setPage('discovery');}}>사전 디스커버리</button></nav>
      {training&&page==='detail'&&<><div className="admin-selected"><small>선택한 교육</small><strong>{training.title}</strong><span>{training.company}</span></div>
        {menuGroups.map(group=><nav className="admin-menu-group" key={group.title} aria-label={group.title+' 상세 메뉴'}><h3>{group.title}</h3>
          {group.items.map(item=><button key={item.id} disabled={busy} className={tab===item.id?'on':''} aria-current={tab===item.id?'page':undefined} onClick={()=>openTab(item.id)}>{item.label}</button>)}</nav>)}</>}
      </aside>
      <main className="admin-main">
        {error&&<p role="alert" className="error admin-feedback">{error}</p>}{notice&&<p role="status" className="success admin-feedback">{notice}</p>}
        {(page==='list'||page==='discovery')&&<><div className="admin-heading"><div><h1>{page==='list'?'교육 관리':'사전 디스커버리'}</h1><p className="muted">{page==='list'?'교육 정보, 커리큘럼과 대상자를 관리합니다.':'교육별 질문지, 제출 현황과 보고서를 확인합니다.'}</p></div><button className="primary" onClick={()=>setPage('create')}>교육 등록</button></div><section className="panel admin-list-panel"><div className="admin-section-heading"><h2>{page==='list'?'등록 교육':'디스커버리 설문'}</h2><span>{trainings.length}개 교육</span></div>{loadingList?<p>관리 가능한 교육을 불러오고 있습니다…</p>:trainings.length===0?<p className="empty-state">아직 등록된 교육이 없습니다. 교육을 등록해 시작하세요.</p>:<div className="table-wrap"><table className="training-table"><thead><tr><th>교육</th>{page==='discovery'?<><th>상태</th><th>마감</th><th>제출 진행률</th></>:<><th>교육 일정</th><th>대상자</th></>}<th/></tr></thead><tbody>{[...trainings].sort((a,b)=>Number(surveyStatus(b)==='진행 중')-Number(surveyStatus(a)==='진행 중')).map(t=>{const s=summaries[t.id]?.stats;const percent=s?.registered?Math.round(s.submitted/s.registered*100):0;return <tr key={t.id}><td><strong>{t.title}</strong><small>{t.company}{t.fixture?' · 가상 시연':''}</small></td>{page==='discovery'?<><td><span className={`survey-state ${surveyStatus(t)==='진행 중'?'live':''}`}>{surveyStatus(t)}</span></td><td>{formatDate(t.deadline)}</td><td>{s?<><strong>{s.submitted} / {s.registered}명 · {percent}%</strong><progress value={s.submitted} max={s.registered||1}/><small>미제출 {s.notSubmitted}명 · 초안 {s.drafts}명</small></>:<span>집계 확인 필요</span>}</td></>:<><td>{t.schedule||'미등록'}</td><td>{s?.registered??0}명</td></>}<td><button className="table-link" onClick={()=>{setTab(page==='discovery'?'submissions':'overview');void selectTraining(t.id);}}>{page==='discovery'?'설문 열기 →':'교육 열기 →'}</button></td></tr>})}</tbody></table></div>}</section></>}
        {page==='create'&&<><div className="admin-heading"><div><span className="eyebrow">NEW TRAINING</span><h1>교육 등록</h1><p className="muted">교육을 만든 뒤 목표, 커리큘럼과 대상자를 설정합니다.</p></div><button disabled={busy} onClick={goList}>목록으로</button></div><section className="panel admin-create-panel"><h2>교육 수동 추가</h2><a href="#training-workbook">엑셀로 교육 일괄 추가</a><form className="form-grid" onSubmit={e=>{e.preventDefault();void createTraining();}}><label>교육명<input required value={newTraining.title} placeholder="예: 반복 업무 자동화 실습" onChange={e=>setNewTraining({...newTraining,title:e.target.value})}/></label><label>교육 회사<input required value={newTraining.company} onChange={e=>setNewTraining({...newTraining,company:e.target.value})}/></label><label>교육 일정<input value={newTraining.schedule} onChange={e=>setNewTraining({...newTraining,schedule:e.target.value})} placeholder="예: 3월 12일 오전 10시~오후 1시"/></label><label>교육 소개<textarea value={newTraining.summary} placeholder="참가자가 왜 이 교육을 듣는지 짧게 소개해 주세요." onChange={e=>setNewTraining({...newTraining,summary:e.target.value})}/></label><div className="form-actions"><button type="button" disabled={busy} onClick={goList}>취소</button><button className="primary" disabled={busy}>교육 등록</button></div></form></section><div id="training-workbook"><AdminWorkbookImport onRegistered={loadTrainings} onCommitting={setBusy} disabled={busy}/></div></>}
        {page==='detail'&&(!training||!stats?<section className="panel"><h1>교육을 불러오는 중입니다…</h1><button onClick={goList}>교육 목록</button></section>:<><button disabled={busy} className="table-link admin-back" onClick={goList}>← 교육 관리</button><div className="admin-heading"><div><span className="eyebrow">TRAINING WORKSPACE</span><h1>{training.title}</h1>{training.fixture&&<span className="fixture-badge">가상 시연 교육 · 합성 응답</span>}<p className="muted">{training.company} · <span className="survey-state">{surveyStatus(training)}</span> · 마감 {formatDate(training.deadline)}</p></div><button disabled={busy} onClick={()=>void refresh()}>현황 새로고침</button></div>
        {tab==='overview'&&<><section className="panel"><h2>설문 진행</h2><Metrics stats={stats}/><p>제출 진행률 {stats.registered?Math.round(stats.submitted/stats.registered*100):0}% · 등록 대상자 {stats.registered}명 기준</p><progress className="wide-progress" value={stats.submitted} max={stats.registered||1}/><div className="admin-shortcuts"><button onClick={()=>openTab('submissions')}>제출 현황 보기</button><button onClick={()=>openTab('reports')}>AI 보고서 보기</button></div></section><section className="panel admin-detail-brief"><h2>교육 안내</h2><p>{training.summary||'교육 소개를 등록해 주세요.'}</p><dl><div><dt>교육 일정</dt><dd>{training.schedule || '미정'}</dd></div><div><dt>교육 목표</dt><dd>{training.objectives||'아직 입력하지 않았습니다.'}</dd></div><div><dt>배울 수 있는 범위</dt><dd>{training.scope||'아직 입력하지 않았습니다.'}</dd></div><div><dt>교육 대상</dt><dd>{training.audience||'아직 입력하지 않았습니다.'}</dd></div></dl><div className="admin-shortcuts"><button onClick={()=>openTab('curriculum')}>커리큘럼 조회·수정</button><button onClick={()=>openTab('settings')}>교육 정보 수정</button></div>{detail.educationPlanAvailable&&<p><a href={`/api/admin/trainings/${encodeURIComponent(training.id)}/education-plan`}>전체 교육기획안 다운로드 (.md)</a></p>}</section></>}
        {tab==='curriculum'&&<section className="panel"><h2>커리큘럼 조회·수정</h2><p>교육 흐름과 실습 내용을 이 페이지에서 관리합니다.</p><form onSubmit={e=>{e.preventDefault();void saveSettings(true);}}>{(settings.curriculum??[]).map((item,i)=><fieldset className="curriculum-item" key={i}><legend>{i+1}번째 과정</legend><div className="curriculum-grid">{(['title','minutes','activity','output'] as const).map(key=><label key={key}>{({title:'과정명',minutes:'소요 시간 (분)',activity:'실습·활동',output:'결과물'})[key]}<input type={key==='minutes'?'number':'text'} min={key==='minutes'?0:undefined} required={key==='title'} value={item[key]} onChange={e=>setSettings(s=>({...s,curriculum:s.curriculum?.map((c,j)=>j===i?{...c,[key]:key==='minutes'?Number(e.target.value):e.target.value}:c)}))}/></label>)}</div></fieldset>)}{!settings.curriculum?.length&&<p className="empty-state">등록된 과정이 없습니다. 첫 과정을 추가해 주세요.</p>}<div className="form-actions"><button type="button" onClick={()=>setSettings(s=>({...s,curriculum:[...(s.curriculum??[]),{title:'',minutes:30,activity:'',output:''}]}))}>과정 추가</button><button className="primary" disabled={busy}>커리큘럼 저장</button></div></form></section>}
        {tab==='settings'&&<section className="panel"><h2>교육 설정</h2><p>교육 안내와 설문 운영 조건을 관리합니다. 커리큘럼은 별도 메뉴에서 수정합니다.</p><form className="form-grid" onSubmit={e=>{e.preventDefault();void saveSettings();}}>{(['title','company','summary','category','objectives','currentState','audience','scope','fixedConditions','adjustableConditions','environment','assumptions','schedule','deadline'] as const).map(key=><label key={key}>{SETTING_LABEL[key]}{key==='deadline'?<input type="datetime-local" value={toLocalDateTime(settings.deadline)} onChange={e=>setSettings({...settings,deadline:e.target.value?new Date(e.target.value).toISOString():''})}/>:<textarea value={String(settings[key]??'')} onChange={e=>setSettings({...settings,[key]:e.target.value})}/>}</label>)}<label className="checkbox-label"><input type="checkbox" checked={Boolean(settings.closed)} onChange={e=>setSettings({...settings,closed:e.target.checked})}/> 설문 수동 마감</label><div className="form-actions"><button className="primary" disabled={busy}>설정 저장</button></div></form></section>}
        {tab==='copy'&&<CopyEditor training={training} busy={busy} save={copy=>perform(async()=>{await api('/api/admin/trainings/'+encodeURIComponent(training.id),'PATCH',{participantCopy:copy});await refresh();},'참가자 안내 문구를 저장했습니다.')}/>}
        {tab==='questions'&&<section className="panel"><h2>질문지 관리</h2><p>초안 저장 후 변경 성격을 정해 확정합니다. 의미가 바뀐 질문만 참가자에게 기존 답 확인을 요청합니다.</p>{questions.map((q,i)=>{const published=training.questions.find(x=>x.id===q.id);const changed=published&&(published.title!==q.title||published.hint!==q.hint);return <div className="question-edit" key={q.id}><h3>{i+1}. {LABELS[q.id]} {changed&&<span className="status-pill">변경됨</span>}</h3><label>질문 문구<input value={q.title} onChange={e=>setQuestions(xs=>xs.map(x=>x.id===q.id?{...x,title:e.target.value}:x))}/></label><label>안내 문구<textarea value={q.hint} onChange={e=>setQuestions(xs=>xs.map(x=>x.id===q.id?{...x,hint:e.target.value}:x))}/></label>{changed&&<div className="publish-choice"><p>현재 문구: {published.title}</p><fieldset><legend>변경 성격</legend><label><input type="radio" name={`change-${q.id}`} checked={choices[q.id]?.semantic===false} onChange={()=>setChoices({...choices,[q.id]:{semantic:false,reason:''}})}/> 표현만 수정</label><label><input type="radio" name={`change-${q.id}`} checked={Boolean(choices[q.id]?.semantic)} onChange={()=>setChoices({...choices,[q.id]:{semantic:true,reason:choices[q.id]?.reason??''}})}/> 질문 의미 변경</label></fieldset>{choices[q.id]&&<label>변경 이유<input value={choices[q.id]?.reason??''} onChange={e=>setChoices({...choices,[q.id]:{semantic:choices[q.id]!.semantic,reason:e.target.value}})}/></label>}</div>}</div>})}<div className="form-actions"><button onClick={()=>void saveQuestions()} disabled={busy}>초안 저장</button><button className="primary" onClick={()=>void publish()} disabled={busy}>질문지 확정</button></div></section>}
        {tab==='roster'&&<RosterManagement key={training.id} detail={detail} busy={busy} onBusy={setBusy} onRegistered={reloadRoster} onPerson={id=>{setTab('submissions');void showHistory(id);}}/>}
        {tab==='submissions'&&<><section className="panel"><h2>제출 현황</h2><Metrics stats={stats}/><Roster detail={detail} onPerson={id=>void showHistory(id)}/><p>공식 제출본만 조회합니다. 작성 중 초안과 도움 대화는 공개하지 않습니다.</p></section><section className="panel admin-detail-brief"><h2>개별 제출 원문</h2>{history?<><h3>{history.participant.name} · 제출 이력</h3>{history.submissions.length===0?<p>아직 제출하지 않았습니다. 미제출 상태로 집계합니다.</p>:[...history.submissions].reverse().map((s,i)=><details className="submission-card" key={s.id} open={i===0}><summary>{s.id===latestValid?.id?'최신 유효 제출':hasCoreResponse(s.answers)?'이전 제출':'기존 빈 제출 · 집계 제외'} · v{s.version} · {formatDate(s.submittedAt)}</summary><dl>{QIDS.map(id=><div key={id}><dt>{LABELS[id]}</dt><dd><span className="answer-state">{ANSWER_STATE[s.answers[id]?.mode??'unanswered']}</span><SubmittedAnswer id={id} answer={s.answers[id]}/></dd></div>)}</dl><p>{s.profile.frequencyVersion==='weekly-days-v2'?'지난 일주일 사용일수':'기존 AI 사용 빈도'} · {s.profile.frequency||'미응답'}{s.profile.legacyFrequency&&' · 이전 빈도 '+s.profile.legacyFrequency} · 참여 계기 · {s.profile.motivationText||s.profile.motivations.join(', ')||'미응답'}</p><details><summary>당시 질문지 v{s.questionVersion}</summary>{s.questions.map(q=><p key={q.id}>{LABELS[q.id]}: {q.title}</p>)}</details></details>)}</>:<p>{selectedPerson?'제출본을 불러오고 있습니다…':'위 목록에서 대상자를 선택하세요.'}</p>}<p className="fineprint">재제출해도 이전 원문은 보존됩니다. 실제 핵심 응답 또는 명시적 유보 없이 전부 비어 있는 새 최종 제출은 허용하지 않습니다.</p></section></>}
        {tab==='reports'&&<ReportView key={training.id} trainingId={training.id} onPerson={id=>{openTab('submissions');void showHistory(id);}}/>}
        </>)}
      </main></div></div>;
}

const SETTING_LABEL:Record<string,string>={title:'교육명',company:'교육 회사',summary:'교육 소개',category:'분류',objectives:'교육 목표',currentState:'현재 상태',audience:'교육 대상',scope:'배울 수 있는 범위',fixedConditions:'고정 조건',adjustableConditions:'조정 가능 조건',environment:'교육 환경',assumptions:'가정·제한',schedule:'교육 일정',deadline:'설문 마감'};
const PERSON_LABEL:Record<string,string>={name:'이름',team:'팀',position:'직책',employeeId:'사번',roleContext:'업무 맥락'};
type RosterPerson = AdminDetail['roster'][number];
const emptyPerson = {name:'', team:'', position:'', employeeId:'', roleContext:'', phoneLast4:''};

function RosterManagement({detail, busy, onBusy, onRegistered, onPerson}: {
  detail:AdminDetail; busy:boolean; onBusy:(value:boolean)=>void; onRegistered:()=>Promise<void>; onPerson:(id:string)=>void;
}) {
  const {training} = detail;
  const [person, setPerson] = useState(emptyPerson);
  const [editing,setEditing]=useState<RosterPerson|null>(null);
  const [saved,setSaved]=useState('');
  const [rotation, setRotation] = useState<RosterPerson|null>(null);
  const [last4, setLast4] = useState('');
  const [issued, setIssued] = useState<{name:string; employeeId:string; code:string}|null>(null);
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const pending = useRef(false);
  const codeBox = useRef<HTMLDivElement>(null);
  const rotateForm = useRef<HTMLFormElement>(null);
  useEffect(() => { if (issued) codeBox.current?.focus(); }, [issued]);
  useEffect(() => { if (rotation) rotateForm.current?.focus(); }, [rotation]);

  async function issueCode(existing?:RosterPerson) {
    if (pending.current) return;
    pending.current = true;
    onBusy(true);
    setError('');
    setIssued(null);
    setCopyMessage('');
    const base = `/api/admin/trainings/${encodeURIComponent(training.id)}/participants`;
    try {
      const {code} = existing
        ? await api<{code:string}>(`${base}/${encodeURIComponent(existing.id)}/code`, 'POST', last4 ? {phoneLast4:last4} : {})
        : await api<{code:string}>(base, 'POST', {...person, company:training.company, frequency:'', motivations:[]});
      const recipient = existing ?? person;
      setIssued({name:recipient.name, employeeId:recipient.employeeId, code});
      if (!existing) setPerson(emptyPerson);
      setRotation(null);
      setLast4('');
      await onRegistered();
    } catch (e) {
      setError(errorText(e));
    } finally {
      pending.current = false;
      onBusy(false);
    }
  }

  return <>
    <section className="panel">
      <h2>대상자 배정 · 코드 관리</h2>
      <p>{training.title} · {training.company}</p><div className="roster-actions"><a href="#add-person">대상자 수동 추가</a><a href="#add-workbook">엑셀로 대상자 일괄 추가</a></div>
      <Roster detail={detail} onPerson={onPerson} busy={busy} onEdit={row=>{setEditing(row);setRotation(null);setIssued(null);setError('');setSaved('');}} onReissue={id=>{setEditing(null);setSaved('');
        setIssued(null); setError(''); setLast4('');
        setRotation(detail.roster.find(row => row.id === id) ?? null);
      }}/>
      {saved&&<p role="status">{saved}</p>}
      {editing&&<PersonEditor key={editing.id} person={editing} busy={busy} cancel={()=>setEditing(null)} save={async fields=>{
        onBusy(true);setError('');
        try {await api('/api/admin/trainings/'+encodeURIComponent(training.id)+'/participants/'+encodeURIComponent(editing.id),'PATCH',fields);
          await onRegistered();setEditing(null);setSaved('대상자 정보를 저장했습니다.');
        }catch(e){setError(errorText(e));}finally{onBusy(false);}
      }}/>}
      {rotation && <form ref={rotateForm} tabIndex={-1} className="form-grid" aria-label="개인 코드 재발급" onSubmit={e=>{e.preventDefault();void issueCode(rotation);}}>
        <h3>{rotation.name} · 코드 재발급</h3>
        <p>{training.title} · {rotation.company} · 사번 {rotation.employeeId}. 재발급하면 이전 코드와 로그인 세션이 만료됩니다.</p>
        {!rotation.identityReady && <><p>이 대상자는 본인 확인 정보가 필요합니다. 뒤 4자리를 등록하면 새 코드와 함께 사용할 수 있습니다.</p>
          <LastFour value={last4} onChange={setLast4}/></>}
        <div className="form-actions">
          <button type="button" disabled={busy} onClick={()=>{setRotation(null);setLast4('');}}>취소</button>
          <button className="danger" disabled={busy}>새 코드 발급</button>
        </div>
      </form>}
    </section>
    <section className="panel admin-detail-brief">
      <h2 id="add-person">대상자 수동 추가</h2>
      <p>배정 교육 <strong>{training.title}</strong> · 소속 회사 <strong>{training.company}</strong></p>
      <form className="form-grid" onSubmit={e=>{e.preventDefault();void issueCode();}}>
        {(['name','team','position','employeeId','roleContext'] as const).map(key=><label key={key}>{PERSON_LABEL[key]}
          <input required={key!=='roleContext'} value={person[key]} onChange={e=>setPerson({...person,[key]:e.target.value})}/>
        </label>)}
        <LastFour value={person.phoneLast4} onChange={phoneLast4=>setPerson({...person,phoneLast4})}/>
        <div className="form-actions"><button className="primary" disabled={busy}>배정하고 개인 코드 발급</button></div>
      </form>
    </section>
    {error && <p role="alert" className="error">{error}</p>}
    {issued && <div className="code-box" ref={codeBox} tabIndex={-1}>
      <strong>발급된 개인 코드</strong>
      <p>{training.title} · {training.company} · {issued.name} ({issued.employeeId})</p>
      <code>{issued.code}</code>
      <p>코드는 발급할 때만 표시됩니다. 이 화면을 떠나기 전에 대상자에게 개별 안내할 코드를 확인하세요.</p>
      <button onClick={async()=>{
        try { await navigator.clipboard.writeText(issued.code); setCopyMessage('코드를 복사했습니다.'); }
        catch { setCopyMessage('코드를 직접 선택해 복사해 주세요.'); }
      }}>코드 복사</button>
      <button onClick={()=>setIssued(null)}>코드 확인 완료</button>
      <p role="status">{copyMessage}</p>
    </div>}
    <div id="add-workbook"><AdminWorkbookImport training={training} onRegistered={onRegistered} onCommitting={onBusy} disabled={busy}/></div>
  </>;
}

function LastFour({value,onChange}:{value:string;onChange:(value:string)=>void}) {
  return <label>휴대전화번호 뒤 4자리<input required type="text" inputMode="numeric" autoComplete="off"
    pattern="[0-9]{4}" placeholder="숫자 4자리" value={value}
    onChange={event=>{if (/^[0-9]{0,4}$/.test(event.target.value)) onChange(event.target.value);}}/></label>;
}
const ANSWER_STATE={answered:'응답 있음',unknown:'명시적 유보',skipped:'건너뜀',unanswered:'미응답'};
function SubmittedAnswer({id,answer}:{id:Qid;answer:Answer|undefined}) {
  if (id !== 'work' || answer?.mode !== 'answered' || !answer.selections?.length) {
    return <p>{displayAnswer(answer)}</p>;
  }
  return <div>
    <strong>선택한 업무</strong>
    <ul>{answer.selections.map((item, index) => <li key={index}>{item}</li>)}</ul>
    {answer.text && <><strong>직접 입력</strong><p>{answer.text}</p></>}
  </div>;
}
function toLocalDateTime(value:unknown):string{if(typeof value!=='string'||!value)return '';const date=new Date(value);if(Number.isNaN(date.getTime()))return '';return new Date(date.getTime()-date.getTimezoneOffset()*60_000).toISOString().slice(0,16);}
function Metrics({stats}:{stats:AdminDetail['stats']}){return <div className="metric-row admin-metrics"><div><strong>{stats.registered}</strong><small>전체 대상자</small></div><div><strong>{stats.submitted}</strong><small>최종 제출</small></div><div><strong>{stats.notSubmitted}</strong><small>미제출</small></div><div><strong>{stats.drafts}</strong><small>미제출 중 초안 있음</small></div></div>}
function Roster({detail,onPerson,onReissue,onEdit,busy}:{onEdit?:(row:RosterPerson)=>void;detail:AdminDetail;onPerson:(id:string)=>void;onReissue?:(id:string)=>void;busy?:boolean}){return <div className="table-wrap"><table><thead><tr><th>이름</th><th>소속 회사</th><th>사번</th><th>팀 · 직책</th><th>상태</th><th>제출 이력</th><th>최근 활동</th>{onEdit&&<th>정보 수정</th>}{onReissue&&<th>개인 코드</th>}</tr></thead><tbody>{detail.roster.map(r=><tr key={r.id}><td><button className="table-link" disabled={busy} onClick={()=>onPerson(r.id)}>{r.name}</button></td><td>{r.company}</td><td>{r.employeeId}</td><td>{r.team} · {r.position}</td><td><span className={'roster-status '+(r.latestVersion?'submitted':r.status==='작성중'?'writing':'')}>{r.status}</span>{r.hasUnsubmittedChanges&&<small>미제출 변경 있음</small>}</td><td>{r.submissionCount}회</td><td>{r.lastActivity?formatDate(r.lastActivity):'아직 시작하지 않음'}</td>{onEdit&&<td><button disabled={busy} onClick={()=>onEdit(r)}>정보 수정</button></td>}{onReissue&&<td>{!r.identityReady&&<p>본인 확인 정보 미등록</p>}<button className="table-link" disabled={busy} onClick={()=>onReissue(r.id)}>코드 재발급</button></td>}</tr>)}</tbody></table>{!detail.roster.length&&<p className="empty-state">배정된 대상자가 없습니다. 위에서 대상자를 직접 추가하거나 엑셀로 일괄 등록할 수 있습니다.</p>}</div>}

function Distribution({title,value}:{title:string;value:AdminDetail['stats']['frequency']}) {
  const counts=Object.entries(value.counts).sort((a,b)=>b[1]-a[1]);
  return <section className="distribution"><h3>{title}</h3><p>분모 {value.denominator}명 · 미선택 {value.missing}명</p>
    <ul>{counts.map(([label,n])=><li key={label}><span>{label}</span><progress aria-label={label} value={n} max={value.denominator||1}/><strong>{n}명</strong></li>)}</ul>
    <small>{value.note}</small></section>;
}
function PersonEditor({person,busy,save,cancel}:{person:RosterPerson;busy:boolean;cancel:()=>void;save:(v:Record<string,string>)=>Promise<void>}) {
  const [fields,setFields]=useState({name:person.name,team:person.team,position:person.position,roleContext:person.roleContext});
  const [phone,setPhone]=useState('');
  return <form className="form-grid person-editor" aria-label="대상자 일반정보 수정" onSubmit={e=>{e.preventDefault();void save({...fields,...(phone?{phoneLast4:phone}:{})});}}>
    <h3>{person.name} · 일반정보 수정</h3><p>{person.company} · 사번 {person.employeeId}</p>
    {(['name','team','position','roleContext'] as const).map(k=><label key={k}>{PERSON_LABEL[k]}<input autoFocus={k==='name'} required={k!=='roleContext'} value={fields[k]} onChange={e=>setFields({...fields,[k]:e.target.value})}/></label>)}
    <label>새 휴대전화번호 뒤 4자리 (변경 시)<input inputMode="numeric" autoComplete="off" pattern="[0-9]{4}" maxLength={4} value={phone} onChange={e=>setPhone(e.target.value)}/></label>
    {(phone||fields.name!==person.name)&&<p>이름 또는 본인 확인 번호를 변경하면 참가자가 다시 로그인해야 합니다.</p>}
    <div className="form-actions"><button type="button" disabled={busy} onClick={cancel}>취소</button><button disabled={busy} className="primary">일반정보 저장</button></div>
  </form>;
}
const copyLabels:Record<keyof ParticipantCopy,string>={intro:'시작 안내',transition:'업무 탐색 전환 안내',completion:'제출 완료 안내'};
function CopyEditor({training,busy,save}:{training:Training;busy:boolean;save:(copy:ParticipantCopy)=>Promise<void>}) {
  const [copy,setCopy]=useState({...DEFAULT_PARTICIPANT_COPY,...training.participantCopy});
  const [preview,setPreview]=useState<keyof ParticipantCopy>('intro');
  return <section className="panel"><h2>참가자 안내 문구</h2>
    <form className="copy-form" onSubmit={e=>{e.preventDefault();void save(copy);}}>
      {(Object.keys(copyLabels) as (keyof ParticipantCopy)[]).map(key=><label key={key}>{copyLabels[key]}
        <textarea aria-label={copyLabels[key]} required maxLength={2000} value={copy[key]} onFocus={()=>setPreview(key)} onChange={e=>setCopy({...copy,[key]:e.target.value})}/></label>)}
      <div className="copy-preview"><label>참가자 화면 미리보기<select value={preview} onChange={e=>setPreview(e.target.value as keyof ParticipantCopy)}>{Object.entries(copyLabels).map(([k,label])=><option key={k} value={k}>{label}</option>)}</select></label>
        <h3>{copyLabels[preview]}</h3><p>{copy[preview]}</p></div>
      <button className="primary" disabled={busy}>안내 문구 저장</button>
    </form></section>;
}
type WebReport=DiscoveryReport&{columns?:string[][]};
const topics:{label:string;ids:Qid[]}[]=[
  {label:'전체 문항',ids:QIDS},{label:'기대하는 변화',ids:['goal']},{label:'업무와 병목',ids:['work','flow','friction']},{label:'준비와 협업 조건',ids:['readiness']}
];
function ReportView({trainingId,onPerson}:{trainingId:string;onPerson:(id:string)=>void}) {
  const base='/api/admin/trainings/'+encodeURIComponent(trainingId)+'/report';
  const [report,setReport]=useState<WebReport|null>(null);
  const [scope,setScope]=useState('latest');
  const [topic,setTopic]=useState(topics[0]);
  const [message,setMessage]=useState('');
  const [messageError,setMessageError]=useState(false);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    api<WebReport>(base).then(result=>{if(active)setReport(result);}).catch(e=>{if(active){setMessage(errorText(e));setMessageError(true);}});
    return ()=>{active=false;};
  },[base]);
  async function load(analyze=false){
    setBusy(true);setMessage('');setMessageError(false);
    try{
      if(analyze)await api(base+'/analyze','POST');
      setReport(await api<WebReport>(base));
      setMessage(analyze?'분석 결과를 확인했습니다.':'최신 제출을 조회했습니다.');
    }catch(e){
      setMessage(errorText(e));setMessageError(!(e instanceof RequestError && e.code==='AI_NOT_CONNECTED'));
      if(analyze)try{setReport(await api<WebReport>(base));}catch{/* Keep the last visible snapshot. */}
    }finally{setBusy(false);}
  }
  async function download(url:string,filename:string) {
    setBusy(true);setMessage('');setMessageError(false);
    try{
      const result=await fetch(url,{credentials:'same-origin'});
      if(!result.ok){const data=await result.json();throw new Error(data.error||'다운로드에 실패했습니다.');}
      const objectUrl=URL.createObjectURL(await result.blob());
      const link=document.createElement('a');link.href=objectUrl;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(objectUrl),1000);
    }catch(e){setMessage(errorText(e));setMessageError(true);}finally{setBusy(false);}
  }
  if(!report)return <section className="panel"><h2>교육 준비 보고서</h2><p role={messageError?'alert':'status'} className={messageError?'error':'notice'}>{message||'최신 제출을 조회하고 있습니다…'}</p>{message&&<button onClick={()=>void load()}>다시 조회</button>}</section>;
  const {counts,analysis}=report;
  const evidence=(e:Evidence)=>{
    const ref=analysis.snapshot?.refs.find(r=>r.sourceId===e.sourceId);
    return (ref?.alias??'제출 원문')+' · 제출 v'+e.submissionVersion+' · '+(LABELS[e.questionId as Qid]??e.questionId)+' 문항 v'+e.questionRevision;
  };
  const pdfUrl=base+'/pdf?snapshot='+encodeURIComponent(report.snapshot);
  return <div className="report-view">
    <section className="panel"><div className="admin-section-heading"><h2>교육 준비 보고서</h2><a className="download-link" href={pdfUrl} download="discovery-brief.pdf" onClick={e=>{e.preventDefault();if(!busy)void download(pdfUrl,'discovery-brief.pdf');}}>한 장 PDF 다운로드</a></div>
      <p>{report.fixture?'합성 시연 교육 · ':''}참가자별 최신 유효 제출 기준 · 조회 {formatDate(report.asOf)}</p>
      <p className="fineprint">질문지 v{report.questionVersion} · 입력 기준 {report.snapshot.slice(0,12)}</p>
      <div className="report-kpis">{([['등록',counts.registered],['제출완료',counts.submitted],['작성중',counts.writing],['미시작',counts.notStarted]] as const).map(([label,n])=><div key={label}><small>{label}</small><strong>{n}명</strong></div>)}</div>
      <progress aria-label="등록 대상자 기준 제출률" className="wide-progress" max={counts.registered||1} value={counts.submitted}/>
      <p>등록 {counts.registered}명 중 {counts.submitted}명 제출 · 미제출 {counts.writing+counts.notStarted}명</p>
      <button disabled={busy} onClick={()=>void load()}>제출 원문 새로고침</button>
      {message&&<p role={messageError?'alert':'status'} className={messageError?'error':'notice'}>{message}</p>}
    </section>
    <section className="panel"><h2>문항별 응답 현황</h2><div className="table-wrap"><table><thead><tr>{['문항','노출 분모','응답','유보','건너뜀','미응답','미노출','이전 의미 확인 필요'].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{report.states.map(s=><tr key={s.id}><th>{LABELS[s.id]}</th>{[s.denominator,s.answered,s.unknown,s.skipped,s.unanswered,s.notShown,s.previousMeaning].map((n,i)=><td key={i}>{n}명</td>)}</tr>)}</tbody></table></div>
      <p className="fineprint">분모는 문항이 노출된 최신 제출자 수입니다. 질문의 의미가 바뀐 뒤 확인되지 않은 답은 마지막 열에서 따로 셉니다.</p>
      <div className="report-distributions">{report.distributions.map(d=><Distribution key={d.title} {...d}/>)}</div>
      <h3>직접 작성 원문의 단어 빈도</h3><p>{wordRule}</p>
      {report.words.length?<ol className="word-counts">{report.words.map(w=><li key={w.token}><span>{w.token}</span> <strong>{w.count}회</strong></li>)}</ol>:<p className="empty-state">집계할 직접 작성 원문이 없습니다.</p>}
    </section>
    <section className="panel"><h2>참가자 응답 원문</h2><p>교육별 한 사람의 최신 제출을 카드 한 장에 모았습니다.</p>
      <div className="report-sections">{topics.map(t=><button key={t.label} aria-pressed={topic===t} className={topic===t?'on':''} onClick={()=>setTopic(t)}>{t.label}</button>)}</div>
      <div className="report-source-list">{report.cards.map(c=><details key={c.alias}><summary>{c.alias} · 제출 v{c.version} · 질문지 v{c.questionVersion} · {formatDate(c.submittedAt)}</summary>
        {c.answers.filter(a=>topic.ids.includes(a.id)).map(a=><div className="source-answer" key={a.id}><strong>{a.title||LABELS[a.id]}</strong>
          <small>{LABELS[a.id]} · 문항 v{a.revision} · {stateLabels[a.state]}{a.previousMeaning?' · 이전 의미 확인 필요':''}</small>
          {a.text&&<p>{a.text}</p>}{a.selections.length>0&&<ul>{a.selections.map((v,i)=><li key={i}>{v}</li>)}</ul>}</div>)}
        <button className="table-link" onClick={()=>onPerson(c.participantId)}>전체 원문·제출 이력 확인 →</button>
      </details>)}</div>{!report.cards.length&&<p className="empty-state">아직 공식 제출이 없습니다. 참가자가 최종 제출하면 원문을 확인할 수 있습니다.</p>}
    </section>
    <section className="panel"><div className="admin-section-heading"><h2>AI 해석</h2><span className={'report-state '+(analysis.snapshot?'success':'pending')}>{analysis.snapshot?'분석 성공본':'AI 분석 미생성'}</span></div>
      <p>{analysis.snapshot?'마지막 성공 '+formatDate(analysis.snapshot.at):'생성되지 않음 · 마지막 성공 시각 없음'}</p>
      <p>분석 대상 {analysis.snapshot?.refs.length??0}명 · 최신 제출 {counts.submitted}명 · 미반영 {analysis.pending}명</p>
      {analysis.snapshot&&<><p>분석 당시 질문지 v{analysis.snapshot.questionVersion} · 입력 {analysis.snapshot.input.slice(0,12)}{analysis.changed?' · 입력 변경 미반영':''}</p>
        {analysis.snapshot.output.findings.map((f,i)=><article key={i}><p>{f.interpretation}</p><small>{f.evidence.map(evidence).join(' / ')}</small></article>)}
        {analysis.snapshot.output.quotes.map((q,i)=><blockquote key={i}><strong>참가자 원문 인용</strong><p>{q.quote}</p><cite>{evidence(q)}</cite></blockquote>)}
        {analysis.snapshot.output.unknowns.length>0&&<><h3>미확인 사항</h3><ul>{analysis.snapshot.output.unknowns.map((v,i)=><li key={i}>{v}</li>)}</ul></>}</>}
      {analysis.error&&<p role="alert" className="error">최근 분석 실패 · 다시 시도할 수 있습니다.</p>}{analysis.running&&<p>분석 진행 중</p>}
      <p>갱신 원칙은 하루 2회 자동 갱신과 담당자 수동 갱신입니다. 자동 예약은 미연결 상태입니다.</p>
      <button disabled={busy||analysis.running} onClick={()=>void load(true)}>AI 보고서 수동 갱신</button>
    </section>
    <section className="panel"><h2>운영 제안</h2><p className="empty-state">운영 제안은 아직 생성되지 않았습니다. 교육 조정은 담당자가 원문을 확인한 뒤 결정합니다.</p></section>
    <section className="panel"><h2>공식 제출 원자료</h2><label>원자료 범위<select value={scope} onChange={e=>setScope(e.target.value)}><option value="latest">최신 유효 제출 · 1인 1판</option><option value="history">전체 제출이력 · 이전판과 기존 빈 제출 포함</option></select></label>
      <p>가명 참가자와 제출판의 문항별 한 행입니다. 복수선택은 JSON 배열로 보존합니다.</p>
      <div className="roster-actions">{['xlsx','csv'].map(format=><a key={format} href={base+'/export?scope='+scope+'&format='+format} download>{format.toUpperCase()} 다운로드</a>)}</div>
      <details><summary>열 정의</summary><dl>{report.columns?.map(([key,description])=><div key={key}><dt>{key}</dt><dd>{description}</dd></div>)}</dl></details>
    </section>
  </div>;
}

