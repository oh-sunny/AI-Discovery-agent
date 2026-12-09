import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import type { DemoFixture, Draft, Participant, Submission, Training } from '../shared/contracts.js';

export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const code = () => `DEMO-${randomBytes(12).toString('hex').toUpperCase()}`;
export function submissionHash(submission:Pick<Submission,'answers'|'questionVersion'|'profile'>):string {
  const orderedAnswers=Object.entries(submission.answers).sort(([a],[b])=>a.localeCompare(b)).map(([id,answer])=>[id,answer?{text:answer.text,mode:answer.mode,questionRevision:answer.questionRevision,confirmedRevision:answer.confirmedRevision??null,selections:[...(answer.selections??[])].sort()}:null]);
  return hash(JSON.stringify({answers:orderedAnswers,questionVersion:submission.questionVersion,profile:{frequency:submission.profile.frequency,motivations:[...submission.profile.motivations].sort(),...(submission.profile.profileVersion?{profileVersion:submission.profile.profileVersion}:{}),...(submission.profile.frequencyVersion?{frequencyVersion:submission.profile.frequencyVersion}:{}),...(submission.profile.legacyFrequency!==undefined?{legacyFrequency:submission.profile.legacyFrequency}:{}),...(submission.profile.motivationText!==undefined?{motivationText:submission.profile.motivationText}:{})}}));
}
export function transaction<T>(db: DatabaseSync, operation: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const result=operation(); db.exec('COMMIT'); return result; }
  catch(error) { db.exec('ROLLBACK'); throw error; }
}
export function openDatabase(path: string) {
  if(path!==':memory:') mkdirSync(dirname(path),{recursive:true});
  const db=new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  const version=Number((db.prepare('PRAGMA user_version').get() as {user_version:number}).user_version);
  if(version>1) { db.close(); throw new Error('현재 앱보다 새로운 데이터베이스 버전입니다.'); }
  if(version<1) transaction(db,()=>db.exec(`
    CREATE TABLE trainings(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
    CREATE TABLE participants(id TEXT PRIMARY KEY,training_id TEXT NOT NULL REFERENCES trainings(id),employee_id TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(training_id,employee_id));
    CREATE TABLE access_codes(code_hash TEXT PRIMARY KEY,role TEXT NOT NULL CHECK(role IN ('admin','participant')),participant_id TEXT REFERENCES participants(id));
    CREATE TABLE demo_codes(code TEXT NOT NULL,role TEXT NOT NULL,participant_id TEXT REFERENCES participants(id),scenario TEXT NOT NULL DEFAULT '가상 데모');
    CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,role TEXT NOT NULL,participant_id TEXT REFERENCES participants(id),expires_at INTEGER NOT NULL);
    CREATE TABLE drafts(participant_id TEXT PRIMARY KEY REFERENCES participants(id),version INTEGER NOT NULL,payload TEXT NOT NULL);
    CREATE TABLE submissions(id TEXT PRIMARY KEY,participant_id TEXT NOT NULL REFERENCES participants(id),version INTEGER NOT NULL,content_hash TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(participant_id,version));
    CREATE TABLE submission_requests(participant_id TEXT NOT NULL REFERENCES participants(id),request_key TEXT NOT NULL,request_hash TEXT NOT NULL,submission_id TEXT NOT NULL REFERENCES submissions(id),PRIMARY KEY(participant_id,request_key));
    CREATE TABLE chats(participant_id TEXT NOT NULL REFERENCES participants(id),request_id TEXT NOT NULL,request_hash TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(participant_id,request_id));
    CREATE TABLE events(id TEXT PRIMARY KEY,participant_id TEXT NOT NULL REFERENCES participants(id),type TEXT NOT NULL,question_id TEXT,created_at TEXT NOT NULL);
    CREATE INDEX submissions_participant ON submissions(participant_id,version);
    CREATE INDEX participants_training ON participants(training_id);
    CREATE TRIGGER immutable_submissions_update BEFORE UPDATE ON submissions BEGIN SELECT RAISE(ABORT,'제출본은 변경할 수 없습니다'); END;
    CREATE TRIGGER immutable_submissions_delete BEFORE DELETE ON submissions BEGIN SELECT RAISE(ABORT,'제출본은 삭제할 수 없습니다'); END;
    PRAGMA user_version=1;
  `));
  // Additive authentication storage. Legacy demo credentials and all response rows stay intact.
  db.exec(`CREATE TABLE IF NOT EXISTS secure_access_codes(code_hash TEXT PRIMARY KEY,participant_id TEXT NOT NULL REFERENCES participants(id));
    CREATE TABLE IF NOT EXISTS secure_sessions(token_hash TEXT PRIMARY KEY,role TEXT NOT NULL,participant_id TEXT,admin_id TEXT,expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS admin_training_access(admin_id TEXT NOT NULL,training_id TEXT NOT NULL REFERENCES trainings(id),PRIMARY KEY(admin_id,training_id));`);
  db.exec(`CREATE TABLE IF NOT EXISTS participant_identity(participant_id TEXT PRIMARY KEY REFERENCES participants(id), phone_digest TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS auth_salt(id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
    INSERT OR IGNORE INTO auth_salt VALUES(1,hex(randomblob(32)));`);
  return db;
}
export function readPayload<T>(db: DatabaseSync, table: 'trainings'|'participants'|'drafts', id: string): T | undefined {
  const key=table==='drafts'?'participant_id':'id';
  const row=db.prepare(`SELECT payload FROM ${table} WHERE ${key}=?`).get(id) as {payload:string}|undefined;
  return row?JSON.parse(row.payload) as T:undefined;
}
export function rows<T>(db:DatabaseSync,sql:string,...args:string[]):T[] {
  return db.prepare(sql).all(...args).map(row=>JSON.parse(row.payload as string) as T);
}
export function insertParticipant(db:DatabaseSync,participant:Participant,now:number):void {
  db.prepare('INSERT INTO participants VALUES(?,?,?,?)').run(participant.id,participant.trainingId,participant.employeeId,JSON.stringify(participant));
  const draft:Draft={version:0,answers:{},step:'work',chatDraft:'',updatedAt:new Date(now).toISOString()};
  db.prepare('INSERT INTO drafts VALUES(?,?,?)').run(participant.id,0,JSON.stringify(draft));
}

export function seedDatabase(db:DatabaseSync,fixture:DemoFixture,now:number):boolean {
  if(Number((db.prepare('SELECT COUNT(*) AS count FROM trainings').get() as {count:number}).count)>0) return false;
  return insertFixture(db,fixture,now,true);
}
/** Append one complete fixture. Existing training IDs are deliberately never re-seeded. */
export function addTrainingFixture(db:DatabaseSync,fixture:DemoFixture,now:number):boolean {
  if(db.prepare('SELECT id FROM trainings WHERE id=?').get(fixture.training.id)) return false;
  return insertFixture(db,fixture,now,false);
}
function insertFixture(db:DatabaseSync,fixture:DemoFixture,now:number,legacyIds:boolean):boolean {
  transaction(db,()=>{
    const training:Training=structuredClone(fixture.training);
    training.draftQuestions=structuredClone(training.draftQuestions.length?training.draftQuestions:training.questions);
    db.prepare('INSERT INTO trainings VALUES(?,?)').run(training.id,JSON.stringify(training));
    if(!db.prepare("SELECT code_hash FROM access_codes WHERE role='admin' LIMIT 1").get()) {
      const adminCode=code();
      db.prepare('INSERT INTO access_codes VALUES(?,?,?)').run(hash(adminCode),'admin',null);
      db.prepare('INSERT INTO demo_codes VALUES(?,?,?,?)').run(adminCode,'admin',null,'로컬 가상 관리자');
    }
    fixture.participants.forEach((source,index)=>{
      const {scenario,draft:sourceDraft,submissions:sourceSubmissions,...profile}=source;
      const participant:Participant={...profile,id:legacyIds?`demo-p${index+1}`:`${training.id}:p${index+1}`,trainingId:training.id};
      insertParticipant(db,participant,now);
      const accessCode=code();
      db.prepare('INSERT INTO access_codes VALUES(?,?,?)').run(hash(accessCode),'participant',participant.id);
      db.prepare('INSERT INTO demo_codes VALUES(?,?,?,?)').run(accessCode,'participant',participant.id,scenario);
      const draft:Draft={version:0,answers:{},step:'work',chatDraft:'',updatedAt:new Date(now).toISOString(),...sourceDraft};
      if(sourceSubmissions?.length && !sourceDraft) { draft.answers=structuredClone(sourceSubmissions[sourceSubmissions.length-1].answers); draft.version=1; draft.step='review'; }
      db.prepare('UPDATE drafts SET version=?,payload=? WHERE participant_id=?').run(draft.version,JSON.stringify(draft),participant.id);
      for(const original of sourceSubmissions??[]) {
        const newestVersion=Math.max(...(sourceSubmissions??[]).map(item=>item.version));
        const submission:Submission={id:randomUUID(),version:original.version,submittedAt:new Date(now-(newestVersion-original.version+1)*60_000).toISOString(),answers:original.answers,questions:structuredClone(training.questions),questionVersion:training.questionVersion,profile:{frequency:participant.frequency,motivations:participant.motivations},fixture:true};
        db.prepare('INSERT INTO submissions VALUES(?,?,?,?,?)').run(submission.id,participant.id,submission.version,submissionHash(submission),JSON.stringify(submission));
      }
    });
  });
  return true;
}
