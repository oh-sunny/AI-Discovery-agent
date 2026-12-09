import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, unlinkSync, openSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { tmpdir } from 'node:os';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const runtime=path.join(root,'.data','runtime.json');
const stopFile=path.join(root,'.data','stop-supervisor');
mkdirSync(path.dirname(runtime),{recursive:true});
const logDir=process.env.DISCOVERY_RUNTIME_DIR
  ? path.resolve(process.env.DISCOVERY_RUNTIME_DIR)
  : path.join(tmpdir(),'discovery-app');
mkdirSync(logDir,{recursive:true});
const logPath=path.join(logDir,'server.log');
const outFd=openSync(logPath,'a');
const errFd=openSync(path.join(logDir,'server-error.log'),'a');
const log=(message)=>appendFileSync(logPath,`[${new Date().toISOString()}] ${message}\n`);
const port=Number(process.env.PORT||4317);
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid local port');
try{
  const response=await fetch(`http://127.0.0.1:${port}/api/health`,{signal:AbortSignal.timeout(1000)});
  if(response.ok){log(`Already running at http://127.0.0.1:${port}`);process.exit(0);}
}catch{/* no listener */}
if(existsSync(stopFile))unlinkSync(stopFile);
let stopping=false;
let child;
let attempts=0;
function stop(){stopping=true;child?.kill();}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
const timer=setInterval(()=>{if(existsSync(stopFile))stop();},1000);
const launch=()=>{
  if(stopping){clearInterval(timer);return;}
  const started=Date.now();
  child=spawn(process.execPath,['--import','tsx','src/server/index.ts'],{cwd:root,env:{...process.env,PORT:String(port)},stdio:['ignore',outFd,errFd],windowsHide:true});
  log(`Supervisor ${process.pid} started server ${child.pid} on loopback port ${port}`);
  writeFileSync(runtime,JSON.stringify({supervisorPid:process.pid,serverPid:child.pid,port,url:`http://127.0.0.1:${port}`,startedAt:new Date().toISOString()},null,2));
  child.on('error',error=>log(`Spawn failed: ${error.message}`));
  child.on('exit',(code)=>{
    log(`Server exit=${code}`);
    if(stopping){clearInterval(timer);return;}
    attempts=Date.now()-started>30000?0:attempts+1;
    if(attempts>=5){log('Stopped after five startup failures. Check the log.');clearInterval(timer);return;}
    setTimeout(launch,Math.min(1000*2**attempts,15000));
  });
};
launch();
