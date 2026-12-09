import { resolve } from 'node:path';
import { demoFixture } from '../seed/fixture.js';
import { b2bAutomationFixture } from '../seed/b2b-automation-demo.js';
import { addTrainingFixture, openDatabase, seedDatabase } from './db.js';

const argument=process.argv.indexOf('--db');
if(argument<0||!process.argv[argument+1]||process.argv[argument+1].startsWith('--')) {
  console.error('사용법: npm run seed -- --db <DB 경로> [--add-b2b] (기존 자료를 초기화하지 않음)');process.exitCode=1;
} else {
  const path=resolve(process.argv[argument+1]);
  const db=openDatabase(path);
  try {const added=process.argv.includes('--add-b2b')?addTrainingFixture(db,b2bAutomationFixture,Date.now()):seedDatabase(db,demoFixture,Date.now());console.log(added?`가상 교육을 추가했습니다: ${path}`:`이미 등록된 교육과 사용자 작성을 유지했습니다. 초기화하지 않았습니다: ${path}`);}
  finally {db.close();}
}
