import assert from 'node:assert/strict';
import test from 'node:test';
import { b2bAutomationFixture as fixture } from '../src/seed/b2b-automation-demo.js';
import { openDatabase, addTrainingFixture, rows } from '../src/server/db.js';
import { computeStats } from '../src/server/stats.js';
import type { Draft, Participant, Submission } from '../src/shared/contracts.js';

test('B2B fixture keeps one roster, 720 minutes/660 learning minutes and deliberately diverse state snapshots',()=>{
  const {training:t,participants:p}=fixture;
  assert.equal(p.length,12);assert.equal(new Set(p.map(x=>x.name)).size,12);assert.equal(new Set(p.map(x=>x.employeeId)).size,12);
  for(const team of ['영업운영','구매','물류운영','고객지원']) assert.equal(p.filter(x=>x.team===team).length,3);
  assert.equal(t.curriculum.reduce((s,c)=>s+c.minutes,0),720);
  assert.equal(t.curriculum.filter(c=>!c.title.includes('휴식')).reduce((s,c)=>s+c.minutes,0),660);
  for(const n of [1,2,3]) assert.equal(t.curriculum.filter(c=>c.title.startsWith(`${n}회차`)).reduce((s,c)=>s+c.minutes,0),240);
  assert.equal(p.filter(x=>!x.draft&&!x.submissions).length,2);
  assert.equal(p.filter(x=>x.draft&&!x.submissions).length,2);
  const single=p.filter(x=>!x.draft&&x.submissions?.length===1);
  assert.equal(single.filter(x=>Object.values(x.submissions![0].answers).filter(a=>a?.mode==='answered').length===5).length,3);
  assert.equal(single.filter(x=>Object.values(x.submissions![0].answers).filter(a=>a?.mode==='answered').length<5).length,2);
  assert.equal(p.filter(x=>x.draft&&x.submissions?.length===1).length,1);
  assert.equal(p.filter(x=>x.submissions?.length===2).length,2);
  for(const blank of p.filter(x=>!x.draft&&!x.submissions)) {assert.equal(blank.frequency,'');assert.deepEqual(blank.motivations,[]);}
  assert.equal(p[0].name,'김서윤');assert.equal(p.find(x=>x.name==='최지우')!.position,'사원');
  assert.equal(t.collectProfile,true);assert.equal(t.questionVersion,1);
  assert.deepEqual(t.questions.map(x=>x.id),['work','flow','friction','goal','readiness']);
  assert.ok(!/시설 점검|Apps Script|ChatGPT Business/.test(JSON.stringify(fixture)));
  assert.ok(t.environment.includes('Make AI Toolkit'));
  const db=openDatabase(':memory:');
  try{
    addTrainingFixture(db,fixture,Date.parse('2026-12-06T07:00:00Z'));
    const people=rows<Participant>(db,'SELECT payload FROM participants');
    const histories=new Map(people.map(x=>[x.id,rows<Submission>(db,'SELECT payload FROM submissions WHERE participant_id=? ORDER BY version',x.id)]));
    const drafts=new Map(people.map(x=>[x.id,rows<Draft>(db,'SELECT payload FROM drafts WHERE participant_id=?',x.id)[0]]));
    const stats=computeStats(people,histories,drafts,t.questions);
    assert.equal(stats.registered,12);assert.equal(stats.submitted,8);assert.equal(stats.drafts,2);
    assert.equal(stats.frequency.denominator,8);assert.equal(stats.readiness.denominator,7);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM submissions').get()!.n,10);
  }finally{db.close();}
});
