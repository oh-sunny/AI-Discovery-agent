import { useEffect, useRef, useState } from 'react';
import { api, errorText } from './api';
import ParticipantView from './ParticipantView';
import AdminView from './AdminView';

type Role = 'participant' | 'admin' | null;

export default function App() {
  const [role, setRole] = useState<Role>(null);
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [phoneLast4, setPhoneLast4] = useState('');
  const loginPending = useRef(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const adminRoute = location.pathname === '/admin' || location.pathname.startsWith('/admin/');
  useEffect(() => { api<{role:Role}>('/api/auth/me').then(r => setRole(r.role)).catch(() => {}).finally(() => setLoading(false)); }, []);
  async function login() {
    if (loginPending.current) return;
    loginPending.current = true;
    setBusy(true); setError('');
    const target = adminRoute ? 'admin' : 'participant';
    try {
      const body = adminRoute ? {code: code.trim()} : {code, name: name.trim(), phoneLast4};
      const result = await api<{role:Role}>(`/api/auth/${target}`, 'POST', body);
      if (result.role !== target) throw new Error('로그인 정보를 확인하지 못했습니다. 다시 시도해 주세요.');
      setRole(result.role);
      setCode(''); setName(''); setPhoneLast4('');
    }
    catch (e) { setError(errorText(e)); }
    finally { loginPending.current = false; setBusy(false); }
  }
  async function logout() { try { await api('/api/auth/logout', 'POST'); } finally { setRole(null); location.href = '/'; } }
  if (loading) return <div className="center-screen">화면을 불러오는 중입니다…</div>;
  if (adminRoute && role === 'admin') return <AdminView logout={logout}/>;
  if (!adminRoute && role === 'participant') return <ParticipantView logout={logout}/>;
  return <div className="auth-page"><main className="auth-card">
    <span className="eyebrow">{adminRoute ? '관리자 인증' : '교육 전 업무 탐색'}</span>
    <h1>{adminRoute ? '관리자 로그인' : '참가자 정보를 확인해 주세요'}</h1>
    <p className="muted">{adminRoute ? '관리자에게 발급된 인증 코드로 로그인해 주세요.' : '안내받은 코드와 교육 신청 때 등록한 정보를 입력해 주세요.'}</p>
    <form onSubmit={e => { e.preventDefault(); void login(); }}>
      <label htmlFor="entry-code">{adminRoute ? '관리자 인증 코드' : '참가자 코드'}</label>
      <input id="entry-code" autoComplete="off" type={adminRoute ? 'password' : 'text'} inputMode={adminRoute ? undefined : 'numeric'} pattern={adminRoute ? undefined : '[0-9]{6}'} maxLength={adminRoute ? undefined : 6} placeholder={adminRoute ? undefined : '숫자 6자리'} value={code} onChange={e => setCode(e.target.value)} required/>
      {!adminRoute && <>
        <label htmlFor="entry-name">이름</label>
        <input id="entry-name" autoComplete="name" value={name} onChange={e => setName(e.target.value)} required/>
        <label htmlFor="entry-phone">휴대전화번호 뒤 4자리</label>
        <input id="entry-phone" type="text" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="off" value={phoneLast4} onChange={e => setPhoneLast4(e.target.value)} required/>
      </>}
      <button className="primary full" type="submit" disabled={busy}>{busy ? '확인 중…' : adminRoute ? '로그인' : '계속하기'}</button>
    </form>
    {error && <p role="alert" className="error">{error}</p>}
    <p className="fineprint">코드를 받지 못하셨다면 교육 담당자에게 문의해 주세요.</p>
  </main></div>;
}
