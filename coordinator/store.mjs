import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {validateJob} from '../shared/contracts.js';

export const digest=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
export function manifest(input,{validate=validateJob}={}){
 const list=Array.isArray(input)?input:input.games;
 if(!Array.isArray(list)||!list.length)throw Error('Input must contain games or a list of public demo URLs');
 const spec=Array.isArray(input)?{}:input.spec||{},games=[],seen=new Set();
 for(const value of list){
  const game=typeof value==='string'?{id:'game-'+digest(value).slice(0,16),url:value}:value;
  const validated=validate({...spec,games:[game],speed:spec.speed??1});
  if(!seen.has(validated.games[0].url)){games.push(validated.games[0]);seen.add(validated.games[0].url);}
 }
 if(new Set(games.map(g=>g.id)).size!==games.length)throw Error('Duplicate game IDs');
 const {games:ignored,...validatedSpec}=validate({...spec,games:[games[0]],speed:spec.speed??1});
 return {games,spec:validatedSpec};
}
export function gameKey(game){const u=new URL(game.url);return u.hostname==='demogamesfree.pragmaticplay.net'?u.hostname+'|'+u.searchParams.get('symbol'):u.hostname+u.pathname;}

export class QueueStore{
 constructor(file){
  this.db=new DatabaseSync(file);this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, manifest TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, run_id TEXT NOT NULL, game TEXT NOT NULL, game_key TEXT NOT NULL, state TEXT NOT NULL, worker TEXT, job_id TEXT, result TEXT, updated INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS decisions(id TEXT PRIMARY KEY, task_id TEXT NOT NULL, observation_id TEXT NOT NULL, image_hash TEXT NOT NULL, state TEXT NOT NULL, command_id TEXT NOT NULL, body TEXT, error TEXT, UNIQUE(task_id,observation_id));
   CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY, task_id TEXT NOT NULL, engine TEXT NOT NULL, model TEXT, thread_id TEXT, usage TEXT, duration_ms INTEGER NOT NULL, event_file TEXT, error TEXT);
   CREATE TABLE IF NOT EXISTS knowledge(game_key TEXT NOT NULL, control_key TEXT NOT NULL, body TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(game_key,control_key));`);
 }
 batch(spec){
  const hash=digest(spec),prior=this.db.prepare('SELECT id FROM runs WHERE digest=?').get(hash);if(prior)return prior.id;
  const id=randomUUID();this.db.exec('BEGIN IMMEDIATE');
  try{
   this.db.prepare('INSERT INTO runs VALUES(?,?,?,?)').run(id,hash,Date.now(),JSON.stringify(spec));
   const insert=this.db.prepare('INSERT INTO tasks(id,run_id,game,game_key,state,updated) VALUES(?,?,?,?,?,?)');
   for(const game of spec.games)insert.run(randomUUID(),id,JSON.stringify(game),gameKey(game),'queued',Date.now());
   this.db.exec('COMMIT');return id;
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 recover(runId){return this.db.prepare("UPDATE tasks SET state='needs_review',result=?,updated=? WHERE run_id=? AND state='running'").run(JSON.stringify({reason:'Coordinator exited during this task. Original job and evidence retained; no automatic replay.'}),Date.now(),runId).changes;}
 claim(runId,worker){
  const row=this.db.prepare("UPDATE tasks SET state='running',worker=?,updated=? WHERE id=(SELECT id FROM tasks WHERE run_id=? AND state='queued' ORDER BY rowid LIMIT 1) RETURNING *").get(worker,Date.now(),runId);
  return row?{...row,game:JSON.parse(row.game)}:null;
 }
 attach(taskId,jobId){this.db.prepare('UPDATE tasks SET job_id=?,updated=? WHERE id=?').run(jobId,Date.now(),taskId);}
 finish(taskId,state,result){if(!['completed','incomplete','needs_review'].includes(state))throw Error('Invalid terminal task state');this.db.prepare('UPDATE tasks SET state=?,result=?,updated=? WHERE id=?').run(state,JSON.stringify(result),Date.now(),taskId);}
 reserve(taskId,observation,{allowSameImage=false}={}){
  // One decision per observation. Identical unresolved screens do not call a model again.
  if(allowSameImage?this.db.prepare('SELECT id FROM decisions WHERE task_id=? AND observation_id=?').get(taskId,observation.id):this.db.prepare('SELECT id FROM decisions WHERE task_id=? AND (observation_id=? OR image_hash=?)').get(taskId,observation.id,observation.imageSha256))return null;
  const id=randomUUID(),commandId='decision-'+id;
  this.db.prepare('INSERT INTO decisions(id,task_id,observation_id,image_hash,state,command_id) VALUES(?,?,?,?,?,?)').run(id,taskId,observation.id,observation.imageSha256||observation.id,'reserved',commandId);
  return {id,commandId};
 }
 decision(id,state,body,error=null){this.db.prepare('UPDATE decisions SET state=?,body=?,error=? WHERE id=?').run(state,body?JSON.stringify(body):null,error,id);}
 recordCall(taskId,call){this.db.prepare('INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),taskId,call.engine,call.model||null,call.threadId||null,call.usage?JSON.stringify(call.usage):null,call.durationMs,call.eventFile||null,call.error||null);}
 learn(game,exported){
  const statement=this.db.prepare('INSERT INTO knowledge VALUES(?,?,?,?) ON CONFLICT(game_key,control_key) DO UPDATE SET body=excluded.body,updated=excluded.updated');
  for(const action of exported.actions||[]){
   if(action.outcome!=='completed'||!action.controlId)continue;
   const fact={category:action.category,label:action.label,state:action.state,x:action.x,y:action.y,path:action.path,viewport:action.viewport,evidence:action.id};
   statement.run(gameKey(game),action.controlId,JSON.stringify(fact),Date.now());
   if(['spin','ante','buy','confirm','continue'].includes(action.category))statement.run('provider:pragmatic',action.category,JSON.stringify({category:action.category,label:action.label,controlName:action.path?.split('/').slice(-2).join('/'),evidenceGame:game.id,note:'Shape hint only; use current screen coordinates'}),Date.now());
  }
 }
 context(game,maxChars=2400){
  const rows=this.db.prepare('SELECT body FROM knowledge WHERE game_key IN (?,?) ORDER BY game_key DESC,updated DESC').all(gameKey(game),'provider:pragmatic');
  let text='';for(const row of rows){if(text.length+row.body.length+1>maxChars)break;text+=row.body+'\n';}return text;
 }
 report(runId){
  const tasks=this.db.prepare('SELECT * FROM tasks WHERE run_id=? ORDER BY rowid').all(runId).map(r=>({...r,game:JSON.parse(r.game),result:r.result?JSON.parse(r.result):null}));
  const calls=this.db.prepare('SELECT c.* FROM calls c JOIN tasks t ON t.id=c.task_id WHERE t.run_id=?').all(runId).map(c=>({...c,usage:c.usage?JSON.parse(c.usage):null}));
  const usage={input:0,output:0,cachedInput:0,knownCalls:0,unknownCalls:0};
  for(const c of calls){if(c.usage){usage.knownCalls++;usage.input+=c.usage.input||0;usage.output+=c.usage.output||0;usage.cachedInput+=c.usage.cachedInput||0;}else usage.unknownCalls++;}
  const workers=[...new Set(tasks.map(t=>t.worker).filter(Boolean))].map(worker=>{
   const assigned=tasks.filter(t=>t.worker===worker),ids=new Set(assigned.map(t=>t.id)),own=calls.filter(c=>ids.has(c.task_id));
   return {worker,games:assigned.length,completed:assigned.filter(t=>t.state==='completed').length,modelCalls:own.length,input:own.reduce((n,c)=>n+(c.usage?.input||0),0),output:own.reduce((n,c)=>n+(c.usage?.output||0),0),unknownCalls:own.filter(c=>!c.usage).length};
  });
  return {runId,tasks,calls,usage,workers,counts:Object.fromEntries(['queued','running','completed','incomplete','needs_review'].map(s=>[s,tasks.filter(t=>t.state===s).length]))};
 }
 close(){this.db.close();}
}
