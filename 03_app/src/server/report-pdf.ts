import {chromium} from 'playwright';
import {existsSync} from 'node:fs';
import type {DiscoveryReport} from '../shared/report-contracts.js';

export class PdfBrowserUnavailableError extends Error {
  constructor(){super('PDF 생성을 위해 Chrome이 필요합니다. Chrome을 설치하거나 서버의 DISCOVERY_CHROME_EXECUTABLE을 설정해 주세요.');}
}

function escape(value:unknown){
  return String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]!);
}
function brief(value:string,limit:number){
  const chars=Array.from(value);
  return escape(chars.length>limit?chars.slice(0,limit).join('')+'…':value);
}
const labels={work:'살펴볼 반복 업무',flow:'지금 하는 방식',friction:'바꾸고 싶은 지점',goal:'바라는 변화',readiness:'시도 전 확인'};
export function reportHtml(r:DiscoveryReport) {
  const {counts:c,analysis}=r;
  const chart=(label:string,n:number,denom:number)=>'<div class="bar"><span>'+brief(label,21)+'</span><i><b style="width:'+Math.round(n/Math.max(denom,1)*100)+'%"></b></i><strong>'+n+'명</strong></div>';
  const card=r.cards.find(c=>c.answers.some(a=>a.state==='answered'&&a.text.trim()));
  const excerpt=card?.answers.find(a=>a.state==='answered'&&a.text.trim());
  const response=card&&excerpt?{card,a:excerpt}:null;
  const work=r.distributions[0];
  const picks=Object.entries(work.value.counts).sort((a,b)=>b[1]-a[1]).slice(0,3);
  const finding=analysis.snapshot?.output.findings[0];
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><style>
  @page {size:A4;margin:14mm}*{box-sizing:border-box}body{margin:0;color:#202b3b;font:10pt/1.45 "Malgun Gothic","Noto Sans CJK KR",sans-serif;overflow-wrap:anywhere;-webkit-print-color-adjust:exact;print-color-adjust:exact}header{border-bottom:3px solid #2868e8;padding-bottom:10px}h1{font-size:20pt;margin:3px 0;color:#202b3b}h2{font-size:13pt;margin:0 0 5px}p{margin:4px 0}.small,footer{font-size:8.5pt;color:#586779}.label{font-weight:700;color:#245fcf}.section{padding:10px 0;border-bottom:1px solid #dce4ef}.grid{display:grid;grid-template-columns:1fr 1fr;gap:15px}.bar{display:grid;grid-template-columns:minmax(0,1.2fr) 1fr 40px;gap:6px;align-items:center;margin:5px 0;font-size:9pt}.bar i{height:6px;background:#edf1f6}.bar b{display:block;height:100%;background:#2868e8}.bar strong{text-align:right}table{border-collapse:collapse;width:100%;font-size:9pt;font-variant-numeric:tabular-nums}td,th{padding:3px 5px;border-bottom:1px solid #e1e7ef;text-align:right}td:first-child,th:first-child{text-align:left}blockquote{margin:5px 0;background:#f3f6fb;padding:8px;font-size:10pt}footer{padding-top:8px}
  </style><header><small class="label">사전 디스커버리 / 교육 준비 브리프</small><h1>${brief(r.title,50)}</h1>
  <p class="small">${r.fixture?'합성 시연 교육 · ':''}질문지 v${r.questionVersion} · 입력 기준 ${escape(r.snapshot.slice(0,12))} · 조회 ${escape(r.asOf)}</p></header>
  <div class="section"><h2>응답 현황</h2><div class="grid"><div><strong>등록 ${c.registered}명 중 ${c.submitted}명 제출</strong><p>참가자별 최신 유효 제출 한 건 기준</p></div><div>${chart('제출완료',c.submitted,c.registered)}${chart('작성중',c.writing,c.registered)}${chart('미시작',c.notStarted,c.registered)}</div></div></div>
  <div class="section grid"><div><h2>${escape(work.title)}</h2><p class="small">분모 ${work.value.denominator}명 · 미선택 ${work.value.missing}명 · 복수선택</p>
  ${picks.map(([label,n])=>chart(label,n,work.value.denominator)).join('')||'선택 기록 없음'}</div>
  <div><h2>직접 작성 원문의 단어 빈도</h2><p class="small">규칙 v1 · 다섯 문항 · 등장 횟수 상위 5개</p><p>${r.words.slice(0,5).map(w=>brief(w.token,10)+' '+w.count+'회').join(' · ')||'집계할 원문 없음'}</p><p class="small">NFKC·소문자, 글자·숫자 2자 이상. 불용어 제외 없음.</p></div></div>
  <div class="section"><h2>문항별 응답 상태</h2><table><tr><th>문항</th><th>분모</th><th>응답</th><th>유보</th><th>건너뜀</th><th>미응답</th><th>미노출</th><th>이전 의미</th></tr>
  ${r.states.map(s=>'<tr><td>'+labels[s.id]+'</td>'+[s.denominator,s.answered,s.unknown,s.skipped,s.unanswered,s.notShown,s.previousMeaning].map(n=>'<td>'+n+'</td>').join('')+'</tr>').join('')}</table><p class="small">단위 명 · 분모는 노출 대상자. 이전 의미 확인 필요 ${r.states.reduce((n,s)=>n+s.previousMeaning,0)}건.</p></div>
  <div class="section"><h2>참가자 응답 원문</h2>${response?`<blockquote>${brief(response.a.text,100)}</blockquote><p class="small">${escape(response.card.alias)} · 제출 v${response.card.version} · 질문지 v${response.card.questionVersion} · ${escape(labels[response.a.id])} 문항 v${response.a.revision}</p>`:'인용 가능한 직접 작성 원문이 없습니다.'}</div>
  <div class="section grid"><div><h2>AI 해석</h2><p>${finding?brief(finding.interpretation,85):analysis.snapshot?'생성된 해석 항목 없음':'미생성'}</p><p class="small">반영 ${analysis.snapshot?.refs.length??0}명 · 최신판 미반영 ${analysis.pending}명</p><p class="small">${analysis.connected?'분석 연결':'AI 미연결'} · ${analysis.snapshot?'마지막 성공 '+escape(analysis.snapshot.at):'마지막 성공 없음'}${analysis.snapshot&&analysis.changed?' · 입력 변경 미반영':''}${analysis.error?' · 최근 분석 실패':''}</p></div>
  <div><h2>운영 제안</h2><p>미생성</p><p class="small">교육 조정은 담당자가 원문을 확인한 뒤 결정합니다.</p></div></div>
  <footer>자동 갱신 원칙 하루 2회 · 수동 갱신 가능 · 예약 미연결<br>전체 원문, 제출판, 열 정의와 분석 근거는 웹 보고서에서 확인할 수 있습니다.</footer></html>`;
}
export async function renderReportPdf(report:DiscoveryReport){
  const executablePath=process.env.DISCOVERY_CHROME_EXECUTABLE?.trim();
  if(executablePath && !existsSync(executablePath)) throw new PdfBrowserUnavailableError();
  let browser;
  try {browser=await chromium.launch({...(executablePath?{executablePath}:{channel:'chrome' as const}),headless:true});}
  catch(error) {
    if(error instanceof Error && /not found|doesn't exist|executable doesn't exist/i.test(error.message)) throw new PdfBrowserUnavailableError();
    throw error;
  }
  try{
    const printableWidth=Math.floor((210-28)*96/25.4);
    const printableHeight=Math.floor((297-28)*96/25.4);
    const page=await browser.newPage({javaScriptEnabled:false,viewport:{width:printableWidth,height:printableHeight}});
    await page.emulateMedia({media:'print'});
    await page.route('**/*',route=>route.abort());
    await page.setContent(reportHtml(report));
    // Scale the longest supported layout to the printable A4 height.
    const height=await page.locator('body').evaluate(el=>el.scrollHeight);
    const scale=Math.min(1,Math.floor(100*(printableHeight-6)/Math.max(1,height))/100);
    return await page.pdf({format:'A4',printBackground:true,preferCSSPageSize:true,scale:Math.max(.5,scale)});
  }finally{await browser.close();}
}
