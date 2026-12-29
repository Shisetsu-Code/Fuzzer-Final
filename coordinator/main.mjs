import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {QueueStore,manifest} from './store.mjs';
import {LocalMcp} from './mcp-client.mjs';
import {VisualAgent} from './agent.mjs';
import {Coordinator} from './coordinator.mjs';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export async function acquireLock(root){
 const file=path.join(root,'coordinator.lock');
 for(let attempt=0;attempt<2;attempt++){
  try{const handle=await fs.open(file,'wx');await handle.writeFile(JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}));return async()=>{await handle.close();await fs.unlink(file).catch(()=>{});};}
  catch(e){
   if(e.code!=='EEXIST')throw e;
   const lock=JSON.parse(await fs.readFile(file,'utf8'));let alive=true;try{process.kill(lock.pid,0);}catch(error){if(error.code==='ESRCH')alive=false;}
   if(alive)throw Error('Another coordinator owns this local queue (PID '+lock.pid+')');
   await fs.unlink(file);
  }
 }
 throw Error('Could not acquire local queue lock');
}
async function main(){
 const {values:v}=parseArgs({options:{input:{type:'string'},workers:{type:'string',default:'3'},engine:{type:'string',default:'codex'},model:{type:'string'},reasoning:{type:'string',default:'low'},root:{type:'string'},status:{type:'boolean'},plan:{type:'boolean'},'run-id':{type:'string'},'max-tokens':{type:'string'},help:{type:'boolean'}}});
 if(v.help){console.log('npm run coordinate -- --input games.json [--workers 3] [--engine codex|pi] [--model MODEL] [--plan]\nnpm run coordinate -- --status [--run-id ID]\nState, shared knowledge, browser evidence and token reports are local. Model calls require the selected provider login.');return;}
 const root=path.resolve(v.root||path.join(repo,'work','coordinator'));await fs.mkdir(root,{recursive:true});
 if(v.status){const store=new QueueStore(path.join(root,'queue.sqlite'));try{const id=v['run-id']||store.db.prepare('SELECT id FROM runs ORDER BY created DESC LIMIT 1').get()?.id;console.log(JSON.stringify(id?store.report(id):{runs:[]},null,2));}finally{store.close();}return;}
 if(!v.input)throw Error('--input games.json is required');
 const input=(await fs.readFile(path.resolve(v.input),'utf8')).trim();
 const spec=manifest(/^[\[{]/.test(input)?JSON.parse(input):input.split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('#'))),workers=Number(v.workers);
 if(!Number.isSafeInteger(workers)||workers<1||workers>16)throw Error('--workers must be 1..16');
 if(!['codex','pi'].includes(v.engine))throw Error('--engine must be codex or pi');
 if(!['minimal','low','medium','high','xhigh'].includes(v.reasoning))throw Error('Invalid reasoning level');
 const maxTokens=v['max-tokens']?Number(v['max-tokens']):undefined;if(maxTokens!==undefined&&(!Number.isSafeInteger(maxTokens)||maxTokens<1))throw Error('--max-tokens must be a positive integer');
 const model=v.model||(v.engine==='codex'?'gpt-6-luna':undefined);
 if(v.plan){console.log(JSON.stringify({local:true,games:spec.games,operations:spec.spec,workers,engine:v.engine,model,context:'fresh visual decision + up to 2400 characters of verified shared facts',modelCalledOnly:'needs_input',maxTokens:maxTokens??null,root},null,2));return;}
 const release=await acquireLock(root);let store,mcp,agent;const controller=new AbortController(),stop=()=>controller.abort();process.once('SIGINT',stop);process.once('SIGTERM',stop);
 try{
  store=new QueueStore(path.join(root,'queue.sqlite'));const runId=store.batch(spec);const recovered=store.recover(runId);
  const log=event=>console.log(JSON.stringify({at:new Date().toISOString(),...event}));
  log({event:'batch_started',runId,workers,engine:v.engine,model,recoveredForReview:recovered});
  agent=new VisualAgent({engine:v.engine,model,reasoning:v.reasoning,repo,root});
  await agent.prepare();
  mcp=new LocalMcp({repo,root,workers});const service=await mcp.init();log({event:'local_ready',storage:service.storage});
  const coordinator=new Coordinator({store,mcp,agent,root,runId,spec:spec.spec,workers,maxTokens,signal:controller.signal,log});
  const report=await coordinator.run();report.finishedAt=new Date().toISOString();await fs.writeFile(path.join(root,'report-'+runId+'.json'),JSON.stringify(report,null,2));
  log({event:'batch_finished',runId,counts:report.counts,usage:report.usage,reportFile:path.join(root,'report-'+runId+'.json')});
  if(report.counts.incomplete||report.counts.needs_review)process.exitCode=2;
 }finally{controller.abort();agent?.close();await mcp?.close();store?.close();await release();process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
