import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {Express,RequestHandler,Response} from 'express';
import type {Training} from '../shared/contracts.js';
import type {AnalysisSnapshot,DiscoveryReport,ReportCard} from '../shared/report-contracts.js';
import type {AiProvider} from './ai/index.js';
import {describeResponses,fingerprint,inputVersion,readReportData} from './report-data.js';
import {transaction} from './db.js';
import {columns,csv,xlsx} from './report-export.js';
import {PdfBrowserUnavailableError,renderReportPdf} from './report-pdf.js';

interface ReportOptions {
  db:DatabaseSync; now:()=>number; training:(id:string)=>Training;
  requireAdmin:RequestHandler; assertTrainingAccess:(response:Response,id:string)=>void; aiProvider:AiProvider;
}
const base='/api/admin/trainings/:id/report';
const generationTimeout=90_000;
function sourceTexts(cards:ReportCard[]) {
  return cards.flatMap(c=>c.answers.filter(a=>a.state==='answered' && a.text.trim()).map(a=>({
    sourceId:c.sourceId,submissionVersion:c.version,questionId:a.id,questionRevision:a.answerRevision??a.revision,text:a.text
  })));
}
export function mountReports(app:Express,{db,now,training,requireAdmin,assertTrainingAccess,aiProvider}:ReportOptions){
  db.exec(`CREATE TABLE IF NOT EXISTS discovery_report_state (
    training_id TEXT PRIMARY KEY REFERENCES trainings(id), success TEXT, job TEXT,
    lease_until INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0)`);
  const guard:RequestHandler=(req,res,next)=>{
    assertTrainingAccess(res,String(req.params.id));
    res.set('Cache-Control','private, no-store');
    next();
  };
  function current(t:Training):DiscoveryReport {
    const {cards,counts}=readReportData(db,t);
    const row=db.prepare('SELECT success,job,lease_until,failed FROM discovery_report_state WHERE training_id=?').get(t.id);
    const snapshot:AnalysisSnapshot|null=row?.success?JSON.parse(String(row.success)):null;
    const input=inputVersion(t,cards);
    const included=new Set(snapshot?.refs.map(ref=>ref.sourceId));
    return {title:t.title,fixture:t.fixture,asOf:new Date(now()).toISOString(),questionVersion:t.questionVersion,
      snapshot:fingerprint([input,counts,snapshot?.input,snapshot?.at]),counts,cards,...describeResponses(cards),
      analysis:{snapshot,changed:snapshot?.input!==input,pending:cards.filter(c=>!included.has(c.sourceId)).length,
        running:Boolean(row?.job && Number(row.lease_until)>now()),error:Boolean(row?.failed || (row?.job && Number(row.lease_until)<=now())),connected:aiProvider.adapter!=='mock'}};
  }
  function readView(id:string){
    return readConsistently(()=>current(training(id)));
  }
  function readConsistently<T>(read:()=>T):T {
    db.exec('BEGIN');
    try{const result=read();db.exec('COMMIT');return result;}
    catch(error){db.exec('ROLLBACK');throw error;}
  }
  app.get(base,requireAdmin,guard,(req,res)=>{
    res.json({...readView(String(req.params.id)),columns});
  });
  app.get(base+'/export',requireAdmin,guard,async(req,res)=>{
    const {format,scope='latest'}=req.query;
    if((scope!=='latest'&&scope!=='history') || (format!=='csv'&&format!=='xlsx')){
      return res.status(400).json({code:'INVALID_EXPORT',error:'파일 형식과 제출 범위를 확인해 주세요.'});
    }
    const {cards}=readConsistently(()=>readReportData(db,training(String(req.params.id)),scope));
    const bytes=format==='csv'?Buffer.from(csv(cards)):await xlsx(cards);
    res.attachment('discovery-'+scope+'.'+format).type(format==='csv'?'text/csv; charset=utf-8':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(bytes);
  });
  app.get(base+'/pdf',requireAdmin,guard,async(req,res)=>{
    const report=readView(String(req.params.id));
    if(req.query.snapshot!==undefined && req.query.snapshot!==report.snapshot){
      return res.status(409).json({code:'REPORT_CHANGED',error:'보고서 입력이 바뀌었습니다. 새로고침 후 다시 다운로드하세요.'});
    }
    let bytes:Buffer;
    try {bytes=await renderReportPdf(report);}
    catch(error) {
      if(error instanceof PdfBrowserUnavailableError) return res.status(503).json({code:'CHROME_NOT_AVAILABLE',error:error.message});
      throw error;
    }
    res.attachment('discovery-brief.pdf').type('application/pdf').send(bytes);
  });
  app.post(base+'/analyze',requireAdmin,guard,async(req,res)=>{
    const id=String(req.params.id);
    if(aiProvider.adapter==='mock')return res.status(409).json({code:'AI_NOT_CONNECTED',error:'AI 분석이 연결되지 않아 분석을 실행하지 않았습니다.'});
    // Claim a job and freeze the exact roster and submission versions in the same transaction.
    const claim=transaction(db,()=>{
      const t=training(id),report=current(t);
      if(report.analysis.running)return {kind:'busy'} as const;
      if(report.analysis.snapshot && !report.analysis.changed)return {kind:'cached',report} as const;
      const sources=sourceTexts(report.cards);
      if(!sources.length)return {kind:'empty'} as const;
      const job=randomUUID();
      db.prepare(`INSERT INTO discovery_report_state(training_id,job,lease_until) VALUES(?,?,?)
        ON CONFLICT(training_id) DO UPDATE SET job=excluded.job,lease_until=excluded.lease_until,failed=0`).run(id,job,now()+generationTimeout+5000);
      return {kind:'claimed',job,sources,title:t.title,questionVersion:t.questionVersion,input:inputVersion(t,report.cards),
        refs:report.cards.map(c=>({alias:c.alias,sourceId:c.sourceId,version:c.version}))} as const;
    });
    if(claim.kind==='busy')return res.status(409).json({code:'REPORT_RUNNING',error:'같은 교육의 분석이 진행 중입니다.'});
    if(claim.kind==='empty')return res.status(409).json({code:'NO_ANALYSIS_SOURCE',error:'분석에 사용할 직접 작성 원문이 없습니다.'});
    if(claim.kind==='cached')return res.json(claim.report);
    const {job,sources}=claim;
    try{
      const signal=AbortSignal.timeout(generationTimeout);
      const output=await aiProvider.generateReport({trainingTitle:claim.title,sources},{signal});
      signal.throwIfAborted();
      const matches=(e:{sourceId:string;submissionVersion:number;questionId:string;questionRevision:number})=>sources.find(s=>s.sourceId===e.sourceId && s.submissionVersion===e.submissionVersion && s.questionId===e.questionId && s.questionRevision===e.questionRevision);
      if(output.findings.some(f=>!f.evidence.length||f.evidence.some(e=>!matches(e)))||output.quotes.some(q=>!q.quote.trim()||!matches(q)?.text.includes(q.quote)))throw new Error('Invalid evidence');
      const snapshot:AnalysisSnapshot={input:claim.input,at:new Date(now()).toISOString(),questionVersion:claim.questionVersion,
        refs:claim.refs,output};
      const result=db.prepare('UPDATE discovery_report_state SET success=?,job=NULL,lease_until=0,failed=0 WHERE training_id=? AND job=?').run(JSON.stringify(snapshot),id,job);
      if(!result.changes)return res.status(409).json({code:'REPORT_SUPERSEDED',error:'더 최근 분석 요청이 이 결과를 대체했습니다.'});
      return res.json(readView(id));
    }catch{
      db.prepare('UPDATE discovery_report_state SET failed=1,job=NULL,lease_until=0 WHERE training_id=? AND job=?').run(id,job);
      return res.status(502).json({code:'ANALYSIS_FAILED',error:'분석 결과를 확인하지 못했습니다. 기존 성공본을 유지합니다. 다시 시도해 주세요.'});
    }
  });
}
