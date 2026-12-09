import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { demoFixture } from '../src/seed/fixture.js';
import { addTrainingFixture, openDatabase, seedDatabase, hash } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';

const now=Date.parse('2026-12-06T07:00:00Z');
const extra=structuredClone(demoFixture);
extra.training.id='demo-second'; extra.training.title='추가 교육';
const tables=['trainings','participants','access_codes','demo_codes','drafts','submissions','chats','events','submission_requests'];

test('additive import is atomic, preserves every existing row and never overwrites new user drafts or codes',()=>{
  const db=openDatabase(':memory:');
  try {
    seedDatabase(db,demoFixture,now);
    const original=new Map(tables.map(t=>[t,db.prepare(`SELECT * FROM ${t}`).all().map(r=>JSON.stringify(r))]));
    assert.equal(addTrainingFixture(db,extra,now),true);
    for(const [table,old] of original) {
      const after=db.prepare(`SELECT * FROM ${table}`).all().map(r=>JSON.stringify(r));
      assert.ok(old.every(row=>after.includes(row)),`${table}: 기존 원문·코드·버전 보존`);
    }
    assert.equal(db.prepare('SELECT COUNT(*) n FROM participants').get()!.n,24);
    const p=db.prepare('SELECT id FROM participants WHERE training_id=? ORDER BY rowid').get(extra.training.id)!;
    const d=JSON.parse(String(db.prepare('SELECT payload FROM drafts WHERE participant_id=?').get(String(p.id))!.payload));
    d.version=4; d.answers={work:{text:'사용자가 추가한 새 교육 원문',mode:'answered',questionRevision:1}};
    db.prepare('UPDATE drafts SET version=?,payload=? WHERE participant_id=?').run(4,JSON.stringify(d),String(p.id));
    const before=hash(JSON.stringify(tables.map(t=>db.prepare(`SELECT * FROM ${t}`).all())));
    assert.equal(addTrainingFixture(db,extra,now+5000),false);
    assert.equal(hash(JSON.stringify(tables.map(t=>db.prepare(`SELECT * FROM ${t}`).all()))),before);
    const invalid=structuredClone(extra); invalid.training.id='invalid-duplicate'; invalid.participants[1].employeeId=invalid.participants[0].employeeId;
    assert.throws(()=>addTrainingFixture(db,invalid,now));
    assert.equal(db.prepare('SELECT id FROM trainings WHERE id=?').get(invalid.training.id),undefined);
  } finally {db.close();}
});

test('demo selection, local admin scope, participant isolation, per-training aggregate and profile snapshots',async t=>{
  const file=join(mkdtempSync(join(tmpdir(),'discovery-multi-')),'test.sqlite');
  const db=openDatabase(file); seedDatabase(db,demoFixture,now); addTrainingFixture(db,extra,now); db.close();
  const instance=createApp({developmentAccess:true,dbPath:file,now:()=>now,recommendedTrainingId:extra.training.id});
  const server=instance.app.listen(0,'127.0.0.1'); await new Promise<void>(resolve=>server.once('listening',resolve));
  t.after(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));instance.close();});
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  async function request(path:string,method='GET',body?:unknown,cookie='') {
    const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]??''};
  }
  const current=(await request('/api/demo')).body;
  assert.equal(current.trainingId,extra.training.id);
  const catalog=(await request('/api/demo/trainings')).body;
  assert.equal(catalog.length,2); assert.equal(catalog[0].id,extra.training.id);
  const old=(await request(`/api/demo?trainingId=${demoFixture.training.id}`)).body;
  assert.equal(old.participants[0].id,'demo-p1');
  assert.notEqual(old.participants[0].id,current.participants[0].id);
  assert.equal(old.adminCode,current.adminCode);
  assert.equal((await request('/api/demo?trainingId=missing')).status,404);
  const participant=await request('/api/auth/participant','POST',{code:current.participants[0].code});
  assert.equal((await request('/api/participant/state?trainingId='+old.trainingId,'GET',undefined,participant.cookie)).status,403);
  assert.equal((await request('/api/admin/trainings','GET',undefined,participant.cookie)).status,403);
  const admin=await request('/api/auth/admin','POST',{code:old.adminCode});
  assert.equal((await request('/api/auth/me','GET',undefined,admin.cookie)).body.scope,'local-demo-all-trainings');
  for(const id of [old.trainingId,current.trainingId]) {
    const detail=(await request(`/api/admin/trainings/${id}`,'GET',undefined,admin.cookie)).body;
    assert.equal(detail.stats.registered,12); assert.equal(detail.stats.submitted,8);
    assert.ok(detail.roster.every((p:{trainingId:string})=>p.trainingId===id));
  }
  assert.equal((await request(`/api/admin/trainings/${old.trainingId}/participants/${current.participants[0].id}/submissions`,'GET',undefined,admin.cookie)).status,404);
  const draft=await request('/api/participant/draft','PUT',{expectedVersion:0,answers:{goal:{text:'',mode:'unknown',questionRevision:1}},step:'work',chatDraft:'',profile:{frequency:'아직 사용 안 함',motivations:['탐색 중']}},participant.cookie);
  assert.equal(draft.status,200);
  const submitted=await request('/api/participant/submit','POST',{expectedVersion:1,idempotencyKey:'new-profile-0001'},participant.cookie);
  assert.deepEqual(submitted.body.profile,{frequency:'아직 사용 안 함',motivations:['탐색 중']});
  assert.equal((await request(`/api/admin/trainings/${old.trainingId}`,'GET',undefined,admin.cookie)).body.stats.submitted,8);
  assert.equal((await request(`/api/admin/trainings/${current.trainingId}`,'GET',undefined,admin.cookie)).body.stats.submitted,9);
});
