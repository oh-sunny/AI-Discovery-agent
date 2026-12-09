import { useRef, useState } from 'react';
import type { ImportCommitResult, ImportPreview, Training } from '../shared/contracts';
import { api, errorText, RequestError } from './api';

const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const columns = {
  trainings: {title:'교육명', company:'회사', schedule:'교육 일정', summary:'교육 소개'},
  participants: {trainingId:'교육 ID', company:'회사', employeeId:'사번', name:'이름', phoneLast4:'휴대전화 끝 4자리', team:'팀', position:'직책'},
};

type Props = {
  training?: Training;
  disabled: boolean;
  onRegistered: () => Promise<void>;
  onCommitting: (busy: boolean) => void;
};

export default function AdminWorkbookImport({training, disabled, onRegistered, onCommitting}: Props) {
  const [filename, setFilename] = useState('');
  const [preview, setPreview] = useState<ImportPreview|null>(null);
  const [result, setResult] = useState<ImportCommitResult|null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const request = useRef(0);
  const commitPending = useRef(false);
  const kind = training ? '대상자' : '교육';
  const fields = Object.entries(training ? columns.participants : columns.trainings);
  const base = training
    ? `/api/admin/trainings/${encodeURIComponent(training.id)}/import/participants`
    : '/api/admin/import/trainings';

  async function readFile(file: File) {
    const current = ++request.current;
    setFilename(file.name);
    setPreview(null);
    setResult(null);
    setError('');
    setReading(true);
    try {
      if (!/\.xlsx$/i.test(file.name)) throw new Error('.xlsx 파일을 선택해 주세요.');
      const response = await fetch(`${base}/preview`, {
        method:'POST', credentials:'same-origin', headers:{'Content-Type':MIME}, body:file,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '파일을 읽지 못했습니다. 입력 시트와 양식을 확인해 주세요.');
      if (request.current === current) setPreview(data);
    } catch (e) {
      if (request.current === current) setError(errorText(e));
    } finally {
      if (request.current === current) setReading(false);
    }
  }

  async function commit() {
    if (!preview?.token || preview.errors.length || commitPending.current) return;
    commitPending.current = true;
    setCommitting(true);
    onCommitting(true);
    setError('');
    try {
      const registered = await api<ImportCommitResult>(`${base}/commit`, 'POST', {token:preview.token});
      setPreview(null);
      setResult(registered);
    } catch (e) {
      setPreview(null);
      if (e instanceof RequestError && e.status === 409) {
        setError(`${e.message} 목록을 확인한 뒤 파일을 다시 선택해 검사해 주세요.`);
      } else {
        setError(`${errorText(e)} 등록 목록을 확인한 뒤 다시 시도해 주세요.`);
      }
    }
    try {
      await onRegistered();
    } catch (e) {
      setError(previous => [previous, `목록을 새로고침하지 못했습니다. ${errorText(e)}`].filter(Boolean).join(' '));
    } finally {
      setCommitting(false);
      commitPending.current = false;
      onCommitting(false);
    }
  }

  const rowErrors = new Map<number, string[]>();
  for (const issue of preview?.errors ?? []) {
    const messages = rowErrors.get(issue.row) ?? [];
    messages.push([issue.field, issue.message].filter(Boolean).join(' · '));
    rowErrors.set(issue.row, messages);
  }
  const previewRowNumbers = new Set(preview?.rows.map(row => row.row));
  const canCommit = Boolean(preview?.token && !preview.errors.length && preview.validRows === preview.totalRows && preview.totalRows > 0);
  return <section className="panel admin-detail-brief" aria-label={`${kind} 엑셀 일괄 등록`}>
    <h2>{kind} 엑셀 일괄 등록</h2>
    {training && <p><strong>{training.title}</strong> · 회사 {training.company} · 교육 ID <code>{training.id}</code></p>}
    <p>양식의 입력 시트 첫 행에 모든 열 이름을 유지해 주세요. 열 순서는 바꿀 수 있습니다.</p>
    <p>{training
      ? '모든 열의 값이 필수입니다. 교육 ID와 회사는 위 정보와 일치해야 합니다. 휴대전화 끝 4자리는 앞의 0까지 텍스트로 입력하세요.'
      : '교육명과 회사는 필수입니다. 교육 일정과 소개는 비워 둘 수 있습니다.'}</p>
    <p className="fineprint">{fields.map(([key, label]) => `${key} (${label})`).join(' · ')}</p>
    <p><a href={`${base}/template`} download>{kind} 엑셀 양식 다운로드 (.xlsx)</a></p>
    <label>{kind} 엑셀 파일 선택 <input type="file" accept=".xlsx" disabled={disabled}
      onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void readFile(file);
      }}/></label>
    <p className="fineprint">{training ? '같은 교육의 사번' : '회사·교육명·교육 일정의 조합'}이 파일 안에서 겹치거나 이미 등록되어 있으면 중복입니다. 오류가 한 건이라도 있으면 파일 전체가 등록되지 않습니다.</p>
    {reading && <p role="status">{filename} 검사 중…</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {preview && <>
      <h3>등록 전 미리보기 · {filename}</h3>
      <p role="status">전체 {preview.totalRows}행 · 유효 {preview.validRows}행 · 오류 {preview.errors.length}건</p>
      {[...rowErrors].filter(([row]) => !previewRowNumbers.has(row)).map(([row, messages]) =>
        <p className="error" key={row}>{row > 0 ? `${row}행` : '파일'} · {messages.join(' / ')}</p>)}
      {preview.rows.length > 0 && <div className="table-wrap"><table>
        <thead><tr><th>엑셀 행</th>{fields.map(([key]) => <th key={key}>{key}</th>)}<th>검사 결과</th></tr></thead>
        <tbody>{preview.rows.map(({row, values}) => <tr key={row}>
          <th scope="row">{row}</th>
          {fields.map(([key]) => <td key={key}>{key === 'phoneLast4' && values[key] ? '••••' : values[key] || '—'}</td>)}
          <td className={rowErrors.has(row) ? 'error cell-error' : undefined}>{rowErrors.get(row)?.join(' / ') ?? '행 오류 없음'}</td>
        </tr>)}</tbody></table></div>}
      <p>{canCommit ? '검사가 끝났습니다. 아래 버튼을 누르면 모든 행을 함께 등록합니다.' : '등록된 행이 없습니다. 양식을 수정한 뒤 파일을 다시 선택해 주세요.'}</p>
      <button className="primary" disabled={!canCommit || disabled} onClick={() => void commit()}>
        {committing ? '등록 중…' : `${kind} ${preview.totalRows}건 등록`}
      </button>
    </>}
    {result && <div>
      <p className="success" role="status">{kind} {result.created}건을 등록했습니다.</p>
      {result.trainings.length > 0 && <ul>{result.trainings.map(t => <li key={t.id}>{t.title}</li>)}</ul>}
      {result.participants.length > 0 && <div className="code-box">
        <h3>발급된 개인 코드</h3>
        <p>{training?.title} · {training?.company}. 이 화면을 떠나기 전에 대상자별 코드를 확인해 개별 안내하세요.</p>
        <div className="table-wrap"><table><thead><tr><th>이름</th><th>사번</th><th>개인 코드</th></tr></thead>
          <tbody>{result.participants.map(p => <tr key={p.id}><td>{p.name}</td><td>{p.employeeId}</td><td><code>{p.code}</code></td></tr>)}</tbody>
        </table></div>
        <button onClick={() => setResult(null)}>코드 확인 완료</button>
      </div>}
    </div>}
  </section>;
}
