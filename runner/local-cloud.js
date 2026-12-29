import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

const active=new Set(['running','needs_input','preparing','ready']);
const parse=v=>v?JSON.parse(v):null;
const publicJob=j=>j?{id:j.id,status:j.status,created:j.created,heartbeat:j.heartbeat,heartbeatAgeMs:j.heartbeat?Date.now()-j.heartbeat:null,observation:j.observation,result:j.result,error:j.error,lastCommand:j.commands?.length?{id:j.commands.at(-1).id,status:j.commands.at(-1).status,error:j.commands.at(-1).error??null}:null}:null;

export class LocalCloud{
 constructor({root}){this.root=path.resolve(root);this.jobs=new Map();this.runners=new Map();this.writeTails=new Map();}
 async init(){await fs.mkdir(path.join(this.root,'jobs'),{recursive:true});await fs.mkdir(path.join(this.root,'runners'),{recursive:true});return this;}
 async createJob(spec){
  const job={id:randomUUID(),spec,created:Date.now(),status:'queued',heartbeat:null,observation:null,result:null,error:null,runner:null,operation_started:null,commands:[],actions:[],controls:[],endpoints:[]};
  this.jobs.set(job.id,job);await fs.mkdir(this.jobDir(job.id),{recursive:true});await this.persist(job);return publicJob(job);
 }
 jobDir(id){if(!/^[\w-]{1,100}$/.test(id))throw Error('invalid job id');return path.join(this.root,'jobs',id);}
 async persist(job){
  const dir=this.jobDir(job.id),file=path.join(dir,'job.json'),body=JSON.stringify(job,null,2);
  const previous=this.writeTails.get(job.id)||Promise.resolve();
  const next=previous.catch(()=>{}).then(()=>fs.writeFile(file,body));
  this.writeTails.set(job.id,next);await next;
 }
 getJob(id){return this.jobs.get(id)||null;}
 status(id){return publicJob(this.getJob(id));}
 async serviceStatus(){
  const now=Date.now(),runners=[...this.runners.values()].map(r=>({...r,heartbeatAgeMs:now-r.heartbeat}));
  const sessions=[...this.jobs.values()].filter(j=>j.spec.prepareOnly&&['preparing','ready','needs_input','running'].includes(j.status)).map(j=>({id:j.id,gameId:j.spec.games[0]?.id,status:j.status,heartbeatAgeMs:j.heartbeat?now-j.heartbeat:null,preparedAt:j.observation?.preparedAt??null,next:j.status==='ready'?'act resume':'observe'}));
  return {local:true,ready:runners.some(r=>r.browserReady&&now-r.heartbeat<30000),runners,sessions,queued:[...this.jobs.values()].filter(j=>j.status==='queued').length,storage:this.root};
 }
 async upload(jobId,runnerId,key,bytes,type='application/octet-stream'){
  const job=this.getJob(jobId);if(!job||job.runner!==runnerId)throw Error('job ownership lost');
  if(typeof key!=='string'||!key.startsWith(jobId+'/')||key.split('/').some(p=>p==='..'||p===''))throw Error('invalid evidence key');
  const parts=key.slice(jobId.length+1).split('/'),base=this.jobDir(jobId),file=path.resolve(base,'evidence',...parts);
  if(!file.startsWith(base+path.sep))throw Error('invalid evidence key');
  await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,bytes);
  job.evidence??={};job.evidence[key]={type,bytes:bytes.byteLength};await this.persist(job);return key;
 }
 async readEvidence(jobId,key){
  if(typeof key!=='string'||!key.startsWith(jobId+'/')||key.split('/').some(p=>p==='..'||p===''))throw Error('invalid evidence key');
  const base=this.jobDir(jobId),file=path.resolve(base,'evidence',...key.slice(jobId.length+1).split('/'));
  if(!file.startsWith(base+path.sep))throw Error('invalid evidence key');return fs.readFile(file);
 }
 async queueCommand(jobId,action){
  const job=this.getJob(jobId);if(!job)throw Error('job not found');
  const existing=job.commands.find(c=>c.id===action.commandId);
  if(existing){if(existing.body!==JSON.stringify(action))throw Error('commandId reused for different action');return {accepted:true,duplicate:true};}
  if(!active.has(job.status)||!job.heartbeat||Date.now()-job.heartbeat>60000)throw Error('runner not live');
  if(job.spec.prepareOnly&&!job.operation_started&&!['resume','stop','restart'].includes(action.kind))throw Error('Prepared session: use act kind=resume to start operations in this browser first');
  if(action.kind==='resume'&&job.status==='preparing')throw Error('Demo still preparing; wait for ready before activation');
  if(action.kind==='click'&&(job.observation?.id!==action.observationId||job.observation?.status!=='needs_input'||Date.now()-(job.observation.capturedAt||0)>300000))throw Error('stale observation or game still running; call observe to refresh');
  return this.enqueueRawCommand(jobId,action);
 }
 async enqueueRawCommand(jobId,command){
  const job=this.getJob(jobId);if(!job)throw Error('job not found');
  const existing=job.commands.find(c=>c.id===command.commandId);
  if(existing){if(existing.body!==JSON.stringify(command))throw Error('commandId reused for different action');return {accepted:true,duplicate:true};}
  if(!active.has(job.status))throw Error('job is not live');
  job.commands.push({id:command.commandId,body:JSON.stringify(command),status:'queued',created:Date.now()});await this.persist(job);return {accepted:true,commandId:command.commandId,next:'observe'};
 }
 exportGame(jobId,gameId,after=''){
  const job=this.getJob(jobId);if(!job)throw Error('job not found');
  const all=job.actions.filter(a=>a.gameId===gameId&&a.id>after).sort((a,b)=>a.sequence-b.sequence),page=all.slice(0,50),ids=new Set(page.map(a=>a.id));
  return {jobId,gameId,coordinates:job.controls.filter(c=>c.gameId===gameId),actions:page,endpoints:job.endpoints.filter(e=>ids.has(e.actionId)),next:all.length>50?page.at(-1)?.id:null};
 }
 async post(route,b={}){
  const now=Date.now();
  if(route==='/runner/presence'){
   if(!/^[\w-]{1,100}$/.test(b.runnerId||'')||!Number.isInteger(b.capacity)||b.capacity<1||b.capacity>16||!Number.isInteger(b.busy)||b.busy<0||b.busy>b.capacity)throw Error('invalid runner presence');
   const runner={id:b.runnerId,capacity:b.capacity,busy:b.busy,browserReady:!!b.browserReady,heartbeat:now};this.runners.set(b.runnerId,runner);await fs.writeFile(path.join(this.root,'runners',b.runnerId+'.json'),JSON.stringify(runner));return {ok:true};
  }
  if(route==='/runner/claim'){
   if(!/^[\w-]{1,100}$/.test(b.runnerId||''))throw Error('invalid runner id');
   const previous=[...this.jobs.values()].find(j=>j.runner===b.runnerId&&active.has(j.status));if(previous)return {job:{...publicJob(previous),spec:previous.spec}};
   const job=[...this.jobs.values()].filter(j=>j.status==='queued'&&(!j.spec.prepareOnly||b.supportsPreparation===true)).sort((a,c)=>a.created-c.created)[0];
   if(!job)return {job:null};job.runner=b.runnerId;job.status=job.spec.prepareOnly?'preparing':'running';job.operation_started=job.spec.prepareOnly?null:now;job.heartbeat=now;await this.persist(job);return {job:{...publicJob(job),spec:job.spec}};
  }
  const job=this.getJob(b.jobId);if(!job||job.runner!==b.runnerId||!active.has(job.status))throw Object.assign(Error('job ownership lost'),{status:409});
  if(route==='/runner/start'){
   if(!job.spec.prepareOnly)throw Error('not a prepared job');if(!job.operation_started&&!['ready','needs_input'].includes(job.status))throw Object.assign(Error('preparation not finished'),{status:409});
   job.operation_started??=now;job.status='running';job.heartbeat=now;await this.persist(job);return {ok:true};
  }
  if(route==='/runner/heartbeat'){
   const state=b.observation?.status;
   if(state==='ready'&&(!job.spec.prepareOnly||job.operation_started||b.observation.preparationFault||b.observation.state!=='BASE'||b.observation.phase!=='idle'||!b.observation.controls?.some(c=>['spin','ante','buy'].includes(c.category))))throw Error('game is not ready at BASE/idle');
   if(b.observation){job.observation=b.observation;job.status=state==='ready'?'ready':state==='preparing'?'preparing':state==='needs_input'?'needs_input':'running';}
   job.heartbeat=now;await this.persist(job);return {ok:true};
  }
  if(route==='/runner/command'){
   const command=job.commands.find(c=>c.status==='queued');if(!command)return {command:null};command.status='running';await this.persist(job);return {command:parse(command.body)};
  }
  if(route==='/runner/ack'){
   const command=job.commands.find(c=>c.id===b.commandId&&c.status==='running');if(command){command.status=b.error?'failed':'done';command.error=b.error||null;}await this.persist(job);return {ok:true};
  }
  if(route==='/runner/action'){
   const a=b.action;if(!a||!/^[\w-]{1,100}$/.test(a.id)||typeof a.gameId!=='string'||!Array.isArray(b.endpoints)||b.endpoints.length>1000)throw Error('invalid action evidence');
   const traceKey=`${job.id}/traces/${a.id}.json`;if(!job.evidence?.[traceKey])throw Error('trace upload required before action index');
   if(!job.actions.some(x=>x.id===a.id))job.actions.push({...a,traceKey});
   for(const e of b.endpoints)job.endpoints.push({actionId:a.id,...e});
   for(const c of (b.controls||[]).slice(0,250)){const index=job.controls.findIndex(x=>x.gameId===a.gameId&&x.id===c.id);if(index<0)job.controls.push({gameId:a.gameId,...c});else job.controls[index]={gameId:a.gameId,...c};}
   await this.persist(job);return {ok:true};
  }
  if(route==='/runner/finish'){
   job.status=b.error?'error':'completed';job.result=b.result||null;job.error=b.error?String(b.error).slice(0,1000):null;job.heartbeat=now;await this.persist(job);return {ok:true};
  }
  throw Error('unknown local runner route');
 }
}

export {publicJob};
