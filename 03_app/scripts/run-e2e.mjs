import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require=createRequire(import.meta.url);
const playwrightCli=join(dirname(require.resolve('playwright/package.json')),'cli.js');
const scratch=mkdtempSync(join(tmpdir(),'discovery-e2e-'));
const adminCode=randomUUID();
const env={...process.env,ADMIN_ACCESS_CODE:adminCode,DISCOVERY_E2E_ADMIN_CODE:adminCode,DISCOVERY_TEST_ARTIFACT_DIR:scratch,DISCOVERY_AI_PROVIDER:'mock',DISCOVERY_AI_LIVE_APPROVED:'',DISCOVERY_DEV_ACCESS:''};
delete env.GEMINI_API_KEY;
delete env.OPENROUTER_API_KEY;
const child=spawn(process.execPath,[playwrightCli,'test',...process.argv.slice(2)],{
  stdio:'inherit',
  env,
});
child.on('error',error=>{console.error(error.message);process.exitCode=1;});
child.on('exit',(code,signal)=>{process.exitCode=signal?1:code??1;});
