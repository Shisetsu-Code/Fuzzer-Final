import fs from 'node:fs/promises';
import path from 'node:path';
import {decisionPrompt} from './decision.mjs';
import {VisionGate,progressKey} from './vision-gate.mjs';

const delay=(ms,signal)=>new Promise(resolve=>{if(signal?.aborted)return resolve();const done=()=>{clearTimeout(timer);signal?.removeEventListener('abort',done);resolve();},timer=setTimeout(done,ms);signal?.addEventListener('abort',done,{once:true});});
export class Coordinator{
 constructor({store,mcp,agent,root,runId,spec,workers=3,pollMs=2000,visualStableMs=1000,maxTokens,signal,log=()=>{}}){Object.assign(this,{store,mcp,agent,root,runId,spec,workers,pollMs,visualStableMs,maxTokens,signal,log});this.active=new Map();}
 async stop(task,reason){
  if(task.jobId)try{await this.mcp.call('act',{jobId:task.jobId,kind:'stop',commandId:'coordinator-stop-'+task.id});}catch{}
  this.store.finish(task.id,'needs_review',{reason,jobId:task.jobId,startedAt:task.updated,durationMs:Date.now()-task.updated,efficiency:task.efficiency});this.log({event:'needs_review',taskId:task.id,gameId:task.game.id,reason});
 }
 async monitor(task){
  let awaiting=null,held=null;const stallMs=(this.spec.stallSeconds??45)*1000,gate=new VisionGate({stableMs:this.visualStableMs,stallMs});
  task.efficiency??={mode:'efficient',passivePolls:0,stabilityWaits:0,modelCalls:0,duplicateScreensBlocked:0};
  for(;;){
   if(this.signal?.aborted){await this.stop(task,'Coordinator stopped; evidence retained');return;}
   const {data:status}=await this.mcp.call('status',{jobId:task.jobId});
   if(['completed','error'].includes(status.status)){
    const {data:exported}=await this.mcp.call('export_game',{jobId:task.jobId,gameId:task.game.id});
    const dir=path.join(this.root,'tasks',task.id);await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'export.json'),JSON.stringify(exported,null,2));
    const completed=status.status==='completed'&&status.result?.length===1&&status.result[0].gameId===task.game.id&&status.result[0].status==='completed';
    if(completed)this.store.learn(task.game,exported);
    this.store.finish(task.id,completed?'completed':'incomplete',{jobId:task.jobId,result:status.result,error:status.error,exportFile:path.join(dir,'export.json'),startedAt:task.updated,durationMs:Date.now()-task.updated,efficiency:task.efficiency});
    this.log({event:completed?'completed':'incomplete',taskId:task.id,gameId:task.game.id,result:status.result});return;
   }
   if(!task.activated&&['ready','needs_input'].includes(status.status)){
    if(status.observation?.preparationFault){await this.stop(task,status.observation.preparationFault);return;}
    await this.mcp.call('act',{jobId:task.jobId,kind:'resume',commandId:'activate-'+task.id});task.activated=true;
    await delay(this.pollMs,this.signal);continue;
   }
   if(status.heartbeatAgeMs!==null&&status.heartbeatAgeMs>60000){await this.stop(task,'Runner heartbeat expired; original action was not replayed');return;}
   if(awaiting){
    const command=status.lastCommand;
    if(command?.id===awaiting.commandId&&command.status==='failed'){this.store.decision(awaiting.id,'failed',awaiting.body,command.error);await this.stop(task,command.error||'Command failed');return;}
    if(command?.id===awaiting.commandId&&command.status==='done'){this.store.decision(awaiting.id,'acknowledged',awaiting.body);awaiting=null;}
    else {await delay(this.pollMs,this.signal);continue;}
   }
   if(status.status!=='needs_input'){task.efficiency.passivePolls++;await delay(this.pollMs,this.signal);continue;}
   if(this.agentFailure){await this.stop(task,'Visual engine failed in another worker; no further model calls');return;}
   const observed=await this.mcp.call('observe',{jobId:task.jobId});
   if(observed.data.refreshing||observed.data.status!=='needs_input'){await delay(this.pollMs,this.signal);continue;}
   const observation=observed.data.observation;
   if(!observation||!observed.image)throw Error('Visual decision needs a current local screenshot');
   if(held){
    if(progressKey(observation)===held.progress){
     if(Date.now()-held.since>=stallMs){await this.stop(task,'La pantalla no avanzó después de esperar; se requiere revisión, sin otra consulta al modelo');return;}
     task.efficiency.stabilityWaits++;await delay(this.pollMs,this.signal);continue;
    }
    held=null;
   }
   const admission=gate.inspect(observation);
   if(admission.kind==='wait'){task.efficiency.stabilityWaits++;await delay(this.pollMs,this.signal);continue;}
   if(admission.kind==='duplicate'){task.efficiency.duplicateScreensBlocked++;this.log({event:'model_query_skipped',gameId:task.game.id,reason:'same-unresolved-screen'});await this.stop(task,'Pantalla sin cambios significativos ya analizada; no se repite la consulta ni el clic');return;}
   const reservation=this.store.reserve(task.id,observation);
   if(!reservation){await this.stop(task,'Same unresolved observation already processed; no repeated model call or click');return;}
   const usage=this.store.report(this.runId).usage;
   if(this.maxTokens&&(usage.unknownCalls||usage.input+usage.output>=this.maxTokens)){this.store.decision(reservation.id,'held',null,'Token admission limit reached');await this.stop(task,'Token admission limit reached; no new model call');return;}
   const dir=path.join(this.root,'tasks',task.id);await fs.mkdir(dir,{recursive:true});const imageFile=path.join(dir,observation.id+'.jpg');await fs.writeFile(imageFile,Buffer.from(observed.image.data,'base64'));
   const prompt=decisionPrompt({game:task.game,observation,context:this.store.context(task.game)});
   this.log({event:'agent_started',worker:task.worker,gameId:task.game.id,observationId:observation.id,promptChars:prompt.length});
   let reply;
   gate.mark(admission.key);task.efficiency.modelCalls++;
   try{reply=await this.agent.decide({prompt,imageFile,signal:this.signal});this.store.recordCall(task.id,reply.call);}
   catch(e){if(e.call)this.store.recordCall(task.id,e.call);this.agentFailure=e.message;this.store.decision(reservation.id,'failed',null,e.message);throw e;}
   const {decision}=reply;
   this.log({event:'agent_finished',worker:task.worker,gameId:task.game.id,threadId:reply.call.threadId,usage:reply.call.usage,decision:decision.kind});
   this.store.decision(reservation.id,'decided',decision);
   if(this.signal?.aborted){await this.stop(task,'Coordinator stopped during visual decision');return;}
   if(decision.kind==='hold'&&/^wait(?:\b|[-_ ])/i.test(decision.label||'')&&decision.confidence>=0.85){held={progress:progressKey(observation),since:Date.now()};this.log({event:'waiting_without_model',gameId:task.game.id,reason:decision.reason});await delay(this.pollMs,this.signal);continue;}
   if(decision.kind==='hold'||decision.confidence<0.85){await this.stop(task,decision.reason||'Visual decision needs review');return;}
   const {data:fresh}=await this.mcp.call('status',{jobId:task.jobId});
   if(fresh.status!=='needs_input'||fresh.observation?.id!==observation.id){this.store.decision(reservation.id,'superseded',decision);continue;}
   const body=decision.kind==='restart'?{jobId:task.jobId,commandId:reservation.commandId}:{jobId:task.jobId,commandId:reservation.commandId,kind:decision.kind,...(decision.kind==='click'?{observationId:observation.id,x:decision.x,y:decision.y,label:decision.label,category:decision.category}:{})};
   // Persist intent before contacting the browser. Never change IDs after a lost reply.
   this.store.decision(reservation.id,'sending',body);
   await this.mcp.call(decision.kind==='restart'?'restart_session':'act',body);awaiting={...reservation,body};
  }
 }
 async lane(worker){
  while(!this.signal?.aborted&&!this.agentFailure){
   const task=this.store.claim(this.runId,worker);if(!task)return;this.active.set(task.id,task);
   try{
    const {data:prepared}=await this.mcp.call('prepare_games',{...this.spec,games:[task.game]});task.jobId=prepared.jobs[0].id;this.store.attach(task.id,task.jobId);
    this.log({event:'game_started',worker,gameId:task.game.id,jobId:task.jobId});await this.monitor(task);
   }catch(e){await this.stop(task,e.message);}
   finally{this.active.delete(task.id);}
  }
 }
 async run(){await Promise.all(Array.from({length:this.workers},(_,i)=>this.lane('worker-'+(i+1))));return this.store.report(this.runId);}
}
