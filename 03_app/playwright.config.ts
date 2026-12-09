import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const appRoot=dirname(fileURLToPath(import.meta.url));
const scratch=process.env.DISCOVERY_TEST_ARTIFACT_DIR;
if(!scratch || !existsSync(scratch) || !process.env.DISCOVERY_E2E_ADMIN_CODE || process.env.ADMIN_ACCESS_CODE!==process.env.DISCOVERY_E2E_ADMIN_CODE) throw new Error('격리된 브라우저 시험은 npm run test:e2e로 실행해 주세요.');
const chromeExecutable=process.env.DISCOVERY_CHROME_EXECUTABLE?.trim();
if(chromeExecutable && !existsSync(chromeExecutable)) throw new Error('DISCOVERY_CHROME_EXECUTABLE 경로에 Chrome 실행 파일이 없습니다.');
export default defineConfig({
  testDir:'tests',testMatch:'**/*.spec.ts',fullyParallel:false,workers:1,timeout:30000,
  outputDir:join(scratch,'playwright-results'),reporter:[['list']],
  use:{baseURL:'http://127.0.0.1:4327',...(chromeExecutable?{launchOptions:{executablePath:chromeExecutable}}:{channel:'chrome' as const}),headless:true,viewport:{width:1440,height:1000},trace:'retain-on-failure',screenshot:'only-on-failure'},
  webServer:{command:'node --import tsx src/server/index.ts',cwd:appRoot,url:'http://127.0.0.1:4327/api/health',reuseExistingServer:false,timeout:25000,env:{PORT:'4327',ADMIN_ACCESS_CODE:process.env.ADMIN_ACCESS_CODE,ADMIN_TRAINING_IDS:'demo-yeoul-handoff-2027,demo-daon-b2b-automation-2026',DB_PATH:join(scratch,'e2e.sqlite'),DISCOVERY_AI_PROVIDER:'mock',DISCOVERY_AI_LIVE_APPROVED:'',DISCOVERY_DEV_ACCESS:''}}
});
