import express, { type Express, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Open } from 'unzipper-esm';
import { SaxesParser } from 'saxes';
import { readSheet } from 'read-excel-file/node';
import writeXlsxFile, { type Row } from 'write-excel-file/node';
import type { Training, Participant, ImportRow, ImportRowError, ImportPreview, ImportCommitResult } from '../shared/contracts.js';
import { rows as payloads, transaction } from './db.js';

const mime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const columns={
  trainings:['title','company','schedule','summary'],
  participants:['trainingId','company','employeeId','name','phoneLast4','team','position']
};
type Kind=keyof typeof columns;
type Fields=Record<string,string>;
type Context={
  db:DatabaseSync; now:()=>number; training:(id:string)=>Training; owner:(res:Response)=>string;
  registerTraining:(res:Response,input:{title:string;company:string;schedule:string;summary:string})=>Training;
  registerParticipant:(training:Training,input:{company:string;employeeId:string;name:string;phoneLast4:string;team:string;position:string})=>{participant:Participant;code:string};
  fail:(status:number,code:string,message:string,extra?:Record<string,unknown>)=>never;
};
class WorkbookError extends Error {
  constructor(message:string,readonly row=1,readonly field='file'){super(message);}
}

async function template(kind:Kind,training?:Training) {
  const heading=(values:string[]):Row=>values.map(value=>({value,fontWeight:'bold',backgroundColor:'#164A54',textColor:'#FFFFFF',height:24}));
  const headers=columns[kind];
  const descriptions=training?
    ['선택한 교육 ID','교육에 등록된 회사','교육 내 고유 사번','등록 이름','네 자리 숫자 · 예: 0042','소속 팀','직책']:
    ['교육명 (필수)','회사명 (필수)','교육 일정 (미정이면 공란)','교육 설명 (선택)'];
  const example=training?[training.id,training.company,'EX-001','김예시','0042','운영팀','담당']:
    ['반복 업무 자동화 실습','예시 회사','2027-03-16 10:00~13:00','반복 업무를 정리하고 실습합니다.'];
  const guide=[
    heading(['작성 방법','예시와 입력 기준']),
    ['등록 시트','첫 시트의 헤더를 유지하고 2행부터 입력하세요. 한 번에 최대 500행입니다.'],
    ['등록 처리','오류가 있으면 전체가 등록되지 않습니다. 미리보기를 확인한 뒤 등록하세요.'],
    ['중복 기준',training?'같은 교육의 사번은 한 번만 등록할 수 있습니다.':'회사·교육명·일정 조합이 같으면 중복입니다.'],
    ...headers.map((field,i)=>[field,descriptions[i]+'  |  '+example[i]])
  ];
  const writable=Array.from({length:500},()=>headers.map(()=>({type:String,value:'',format:'@'})));
  return writeXlsxFile([
    {sheet:'등록',data:[heading(headers),...writable],columns:headers.map(field=>({width:field==='trainingId'?44:field==='summary'?48:26})),stickyRowsCount:1},
    {sheet:'작성 안내',data:guide,columns:[{width:22},{width:94}],stickyRowsCount:1}
  ]).toBuffer();
}

// Inspect actual expanded bytes and referenced cell coordinates before the XLSX reader allocates its row arrays.
export async function inspectArchive(file:Buffer,limit=8*1024*1024) {
  if(file.readUInt32LE(0)!==0x04034b50) throw new WorkbookError('실제 .xlsx 파일을 선택해 주세요.');
  const directory=await Open.buffer(file);
  if(directory.files.length>120 || directory.files.reduce((sum,entry)=>sum+entry.uncompressedSize,0)>limit)
    throw new WorkbookError('압축을 푼 파일이 너무 큽니다. 등록 양식에 데이터를 나눠 입력해 주세요.');
  let expanded=0;
  const seen=new Set<string>();
  for(const entry of directory.files){
    if(seen.has(entry.path) || /vbaProject\.bin$/i.test(entry.path)) throw new WorkbookError('일반 .xlsx 등록 양식을 사용해 주세요.');
    seen.add(entry.path);
    if(entry.type==='Directory')continue;
    const chunks:Buffer[]=[];
    const xml=entry.path.endsWith('.xml');
    for await(const chunk of entry.stream()){
      expanded+=chunk.length;
      if(expanded>limit) throw new WorkbookError('압축을 푼 파일의 크기 제한을 초과했습니다.');
      if(xml)chunks.push(chunk);
    }
    if(!xml)continue;
    const parser=new SaxesParser({xmlns:true});
    let worksheet=false,row=1,cells=0,rowCount=0;
    parser.on('doctype',()=>{throw new WorkbookError('지원하지 않는 문서 형식입니다.');});
    parser.on('opentag',tag=>{
      if(tag.local==='worksheet')worksheet=true;
      if(!worksheet)return;
      if(tag.local==='row'){
        row=Number(tag.attributes.r?.value??rowCount+1);
        cells=0;
        if(!Number.isInteger(row)||row<1||row>501||++rowCount>501)throw new WorkbookError('첫 행을 제외하고 최대 500행까지 입력해 주세요.');
      }
      if(tag.local==='c'){
        const ref=tag.attributes.r?.value;
        const match=ref?.match(/^([A-Z]+)([1-9]\d*)$/);
        if(++cells>26 || (ref && (!match || match[1].length!==1 || Number(match[2])>501)))
          throw new WorkbookError('등록 양식의 행·열 범위를 확인해 주세요.',row);
      }
      if(tag.local==='f')throw new WorkbookError('수식은 등록할 수 없습니다. 계산한 값을 입력해 주세요.',row);
    });
    parser.write(Buffer.concat(chunks).toString('utf8')).close();
  }
  if(!seen.has('xl/workbook.xml'))throw new WorkbookError('실제 .xlsx 통합 문서를 선택해 주세요.');
}

async function parseWorkbook(file:Buffer,kind:Kind):Promise<{rows:ImportRow[];errors:ImportRowError[]}> {
  const errors:ImportRowError[]=[], rows:ImportRow[]=[];
  try {
    await inspectArchive(file);
    const data=await readSheet(file,1);
    const headers=(data[0]??[]).map(cell=>typeof cell==='string'?cell.trim():'');
    const expected=columns[kind];
    for(const field of expected) if(headers.filter(value=>value===field).length!==1)
      errors.push({row:1,field,message:'필수 헤더를 정확히 한 번 입력해 주세요.'});
    if(headers.some(field=>!expected.includes(field)))errors.push({row:1,field:'header',message:'양식에 없는 열이 있습니다.'});
    if(errors.length)return {rows,errors};
    for(let i=1;i<data.length;i++){
      const values:Fields={};
      if(!data[i]?.some(cell=>cell!==null && String(cell).trim()))continue;
      for(const [index,field] of headers.entries()){
        const cell=data[i][index];
        values[field]=typeof cell==='string'?cell.trim():typeof cell==='number'&&Number.isSafeInteger(cell)?String(cell):'';
        if(cell!=null && typeof cell!=='string' && !(typeof cell==='number'&&Number.isSafeInteger(cell)))
          errors.push({row:i+1,field,message:'날짜·수식 서식 대신 표시할 값을 텍스트로 입력해 주세요.'});
      }
      if(data[i].slice(headers.length).some(cell=>cell!=null && String(cell).trim()))
        errors.push({row:i+1,field:'header',message:'헤더가 없는 열에 값이 있습니다.'});
      rows.push({row:i+1,values});
    }
    if(!rows.length) errors.push({row:2,field:'row',message:'등록할 데이터를 한 행 이상 입력해 주세요.'});
  }catch(error){
    const problem=error instanceof WorkbookError?error:new WorkbookError('파일을 읽을 수 없습니다. .xlsx 등록 양식을 확인해 주세요.');
    errors.push({row:problem.row,field:problem.field,message:problem.message});
  }
  return {rows,errors};
}

function trainingKey(company:string,title:string,schedule=''){return JSON.stringify([company.trim(),title.trim(),schedule.trim()]);}
function validate(context:Context,kind:Kind,rows:ImportRow[],training?:Training){
  const errors:ImportRowError[]=[];
  const stored=kind==='trainings'?
    new Set(payloads<Training>(context.db,'SELECT payload FROM trainings').map(t=>trainingKey(t.company,t.title,t.schedule))):
    new Set(context.db.prepare('SELECT employee_id FROM participants WHERE training_id=?').all(training!.id).map(p=>String(p.employee_id)));
  const byKey=new Map<string,number[]>();
  for(const {row,values:v} of rows){
    const add=(field:string,message:string)=>errors.push({row,field,message});
    for(const field of columns[kind]){
      if(!v[field] && !['schedule','summary'].includes(field))add(field,'필수 입력값입니다.');
      if(v[field].length>(field==='summary'?20000:500))add(field,'입력할 수 있는 길이를 초과했습니다.');
    }
    if(training){
      if(v.trainingId!==training.id)add('trainingId','선택한 교육 ID와 일치해야 합니다.');
      if(v.company!==training.company)add('company','선택한 교육의 회사와 일치해야 합니다.');
      if(!/^\d{4}$/.test(v.phoneLast4))add('phoneLast4','휴대전화 뒷자리 네 자리만 텍스트로 입력해 주세요.');
    }
    const field=training?'employeeId':'title';
    if(!v[field])continue;
    const key=training?v.employeeId:trainingKey(v.company,v.title,v.schedule);
    if(stored.has(key))add(field,'이미 등록된 항목입니다.');
    const group=byKey.get(key)??[];
    group.push(row);
    byKey.set(key,group);
  }
  for(const group of byKey.values())if(group.length>1)for(const row of group)
    errors.push({row,field:training?'employeeId':'title',message:'파일 안에 같은 항목이 여러 번 있습니다.'});
  return errors;
}

export function mountImports(app:Express,context:Context){
  const {db,fail,now}=context;
  const pending=new Map<string,{owner:string;kind:Kind;trainingId?:string;expires:number;rows:ImportRow[]}>();
  function expire(){for(const [key,entry] of pending)if(entry.expires<=now())pending.delete(key);}
  for(const kind of ['trainings','participants'] as const){
    const base=kind==='trainings'?'/api/admin/import/trainings':'/api/admin/trainings/:id/import/participants';
    const target=(params:{id?:string})=>kind==='participants'?context.training(String(params.id)):undefined;
    app.get(base+'/template',async(req,res)=>{
      const book=await template(kind,target(req.params));
      res.attachment(kind+'-template.xlsx').type(mime).send(Buffer.from(book));
    });
    app.post(base+'/preview',express.raw({type:mime,limit:'2mb',inflate:false}),async(req,res)=>{
      if(!Buffer.isBuffer(req.body))return fail(415,'XLSX_REQUIRED','.xlsx 파일을 업로드해 주세요.');
      const training=target(req.params);
      const {rows,errors}=await parseWorkbook(req.body,kind);
      errors.push(...validate(context,kind,rows,training));
      expire();
      let token:string|null=null;
      if(!errors.length){
        while(pending.size>=32)pending.delete(pending.keys().next().value!);
        token=randomBytes(32).toString('hex');
        pending.set(token,{owner:context.owner(res),kind,trainingId:training?.id,expires:now()+600_000,rows});
      }
      // Preview never echoes a phone number, including one mistakenly supplied in full.
      const visible=kind==='participants'?rows.map(({row,values})=>({row,values:{...values,phoneLast4:/^\d{4}$/.test(values.phoneLast4)?'••••':''}})):rows;
      const invalid=new Set(errors.map(error=>error.row));
      const result:ImportPreview={token,totalRows:rows.length,validRows:rows.filter(r=>!invalid.has(r.row)).length,rows:visible,errors};
      res.json(result);
    });
    app.post(base+'/commit',(req,res)=>{
      const training=target(req.params);
      expire();
      const token=req.body?.token;
      const entry=typeof token==='string'?pending.get(token):undefined;
      if(!entry || entry.owner!==context.owner(res) || entry.kind!==kind || entry.trainingId!==training?.id)
        return fail(409,'INVALID_PREVIEW','미리보기를 다시 확인해 주세요.');
      const result=transaction(db,()=>{
        const current=target(req.params);
        const errors=validate(context,kind,entry.rows,current);
        if(errors.length)return fail(409,'IMPORT_CONFLICT','등록 정보가 변경되었습니다. 미리보기를 다시 확인해 주세요.',{errors});
        const result:ImportCommitResult={created:entry.rows.length,trainings:[],participants:[]};
        for(const {values:v} of entry.rows){
          if(current){
            const {participant:p,code}=context.registerParticipant(current,{employeeId:v.employeeId,company:v.company,name:v.name,phoneLast4:v.phoneLast4,team:v.team,position:v.position});
            result.participants.push({id:p.id,employeeId:p.employeeId,name:p.name,code});
          }else{
            const t=context.registerTraining(res,{title:v.title,company:v.company,schedule:v.schedule,summary:v.summary});
            result.trainings.push({id:t.id,title:t.title});
          }
        }
        return result;
      });
      pending.delete(token);
      res.status(201).json(result);
    });
  }
}
