import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {QueueStore,manifest} from '../coordinator/store.mjs';
import {PersistentPiAgent} from '../coordinator/persistent-pi.mjs';
import {VisualCoordinator} from '../coordinator/visual-coordinator.mjs';
const repo=process.cwd(),root=path.join(repo,'work/dashboard'),directory=path.join(repo,'work','compare-sol61-luna6-low-'+Date.now());
const games=['https://www.pragmaticplay.com/en/games/the-dog-house-slot/','https://www.pragmaticplay.com/en/games/wisdom-of-athena/'];
const models=['gpt-6.1-sol','gpt-6-luna'];const settings={engine:'pi',reasoning:'low',imageWidth:768,pauseSeconds:30,speed:1,workers:1};
await fs.mkdir(directory,{recursive:true});if(!process.env.PI_CODING_AGENT_DIR)process.env.PI_CODING_AGENT_DIR=path.join(process.env.TEMP,'pi-codex');
const guidance=await fs.readFile('coordinator/gameplay-guidance.txt'),state={id:randomUUID(),startedAt:new Date().toISOString(),status:'running',settings,games,models,guidanceSha256:createHash('sha256').update(guidance).digest('hex'),runs:[],limitation:'Separate live demos have random outcomes. Two games are a small exploratory sample, not a general benchmark.'};
await fs.writeFile('work/compare-sol61-luna6-low-latest.json',JSON.stringify({directory},null,2));const save=()=>fs.writeFile(path.join(directory,'comparison.json'),JSON.stringify(state,null,2));await save();
const log=event=>{const e={at:new Date().toISOString(),...event};fs.appendFile(path.join(directory,'events.jsonl'),JSON.stringify(e)+'\n').catch(()=>{});console.log(JSON.stringify(e));};
const store=new QueueStore(path.join(root,'queue.sqlite')),controller=new AbortController();let agent;
process.once('SIGINT',()=>controller.abort());process.once('SIGTERM',()=>controller.abort());
try{for(const model of models){controller.signal.throwIfAborted();const input=manifest({games,spec:{normalSpins:1,anteSpins:1,buyAll:true,speed:1}}),runId=store.batch({...input,comparisonId:state.id,model,reasoning:'low'});const run={model,runId,startedAt:new Date().toISOString(),status:'running'};state.runs.push(run);await save();agent=new PersistentPiAgent({repo,root,model,reasoning:'low',imageWidth:768});await agent.prepare();const actual=await agent.client.getState();run.sessionId=actual.sessionId;run.actualModel=actual.model?.id||actual.model;if(run.actualModel!==model)throw Error('Model mismatch: '+JSON.stringify(run.actualModel));await save();log({event:'comparison_model_started',model,runId,sessionId:run.sessionId});
 const coordinator=new VisualCoordinator({store,agent,root,repo,runId,spec:input.spec,workers:1,imageWidth:768,pauseSeconds:30,signal:controller.signal,log:e=>log({model,runId,...e})});await coordinator.run();await agent.close();agent=null;const report=store.report(runId);run.status='finished';run.finishedAt=new Date().toISOString();run.counts=report.counts;run.usage=report.usage;run.totalKnownTokens=report.usage.input+report.usage.output;run.calls=report.calls.length;await fs.writeFile(path.join(directory,model+'-report.json'),JSON.stringify(report,null,2));await save();log({event:'comparison_model_finished',model,runId,counts:run.counts,usage:run.usage});}
 state.status='finished';state.finishedAt=new Date().toISOString();await save();
}catch(e){state.status='incomplete';state.error=e.message;await save();throw e;}finally{await agent?.close();store.close();}
console.log(JSON.stringify({directory,status:state.status,runs:state.runs}));
