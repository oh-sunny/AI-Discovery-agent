import express from 'express';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { createApp } from './app.js';
import { createAiProvider } from './ai/index.js';
import { b2bAutomationFixture } from '../seed/b2b-automation-demo.js';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const localEnv=resolve(root,'.env');
if(existsSync(localEnv)) process.loadEnvFile(localEnv);
const port=Number(process.env.PORT??4317);
if(!Number.isInteger(port)||port<1||port>65535) throw new Error('PORT는 1~65535 정수여야 합니다.');
const instance=createApp({aiProvider:createAiProvider(),dbPath:resolve(root,process.env.DB_PATH||'.data/discovery.sqlite'),developmentAccess:process.env.DISCOVERY_DEV_ACCESS==='1',admins:process.env.ADMIN_ACCESS_CODE?[{id:process.env.ADMIN_ID??'local-operator',code:process.env.ADMIN_ACCESS_CODE,trainingIds:(process.env.ADMIN_TRAINING_IDS??'').split(',').filter(Boolean)}]:[],includeB2BDemo:true,recommendedTrainingId:b2bAutomationFixture.training.id});
const dist=resolve(root,'dist');
if(existsSync(resolve(dist,'index.html'))) {
  instance.app.use(express.static(dist));
  instance.app.get('/{*path}',(_req,res)=>res.sendFile('index.html',{root:dist}));
} else instance.app.get('/{*path}',(_req,res)=>res.status(503).type('text').send('화면 빌드가 필요합니다. 03_app에서 npm run build를 실행해 주세요.'));
const server=instance.app.listen(port,'127.0.0.1',()=>console.log(`Discovery local: http://127.0.0.1:${port}`));
server.on('error',error=>{console.error(error.message);instance.close();process.exitCode=1;});
let stopping=false;
function stop(){if(stopping)return;stopping=true;server.close(()=>{instance.close();process.exitCode=0;});}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
