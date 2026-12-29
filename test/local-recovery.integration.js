import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const recoveryOnly=process.argv.includes('--recovery-only');
const child=spawn(process.execPath,['runner/local-mcp.mjs'],{cwd:repo,env:{...process.env,PRELOAD_SLOTS:'2',SESSION_IDLE_SECONDS:'15'},stdio:['pipe','pipe','pipe']});
let rpcId=0;const pending=new Map(),logs=[],jobs=[];
child.stderr.on('data',b=>logs.push(b.toString()));
createInterface({input:child.stdout}).on('line',line=>{
 try{const rpc=JSON.parse(line),p=pending.get(rpc.id);if(p){pending.delete(rpc.id);clearTimeout(p.timer);p.resolve(rpc.result);}}catch{}
});
child.on('exit',(code)=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('MCP exited '+code));}pending.clear();});
function rpc(method,params={}){return new Promise((resolve,reject)=>{const id=++rpcId,timer=setTimeout(()=>{pending.delete(id);reject(Error('MCP request timeout '+method));},60000);pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');});}
async function call(name,args={}){const r=await rpc('tools/call',{name,arguments:args});if(r.isError)throw Error(r.content?.[0]?.text);return JSON.parse(r.content.find(c=>c.type==='text').text);}
async function until(jobId,predicate,label,timeout=180000){const start=Date.now();for(;;){const s=await call('status',{jobId});if(predicate(s))return s;if(s.status==='error')throw Error(label+': '+JSON.stringify(s.result));if(Date.now()-start>timeout)throw Error(label+' timeout: '+JSON.stringify({status:s.status,reason:s.observation?.reason}));await new Promise(r=>setTimeout(r,500));}}
const report={startedAt:new Date().toISOString(),checks:[]};
try{
 await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'local-recovery-integration',version:'1'}});
 assert.ok((await rpc('tools/list')).tools.some(t=>t.name==='restart_session'));
 const status=await call('service_status');assert.equal(status.local,true);report.storage=status.storage;
 const prepared=await call('prepare_games',{games:[{id:'gates-recovery-a',url:'https://www.pragmaticplay.com/en/games/gates-of-olympus/'},{id:'gates-recovery-b',url:'https://www.pragmaticplay.com/en/games/gates-of-olympus/'}],normalSpins:1,anteSpins:recoveryOnly?0:1,buyAll:!recoveryOnly,speed:1});
 jobs.push(...prepared.jobs.map(j=>j.id));const [a,b]=jobs;
 const a0=await until(a,s=>s.status==='ready','A prepared');
 await until(b,s=>s.status==='ready','B prepared');report.checks.push('two demos ready in separate contexts');
 await call('restart_session',{jobId:a,commandId:'manual-restart-1'});
 const duplicate=await call('restart_session',{jobId:a,commandId:'manual-restart-1'});assert.equal(duplicate.duplicate,true);
 const a1=await until(a,s=>s.status==='ready'&&s.lastCommand?.id==='manual-restart-1'&&s.lastCommand.status==='done'&&s.observation.sessionGeneration>=1,'manual restart');
 assert.notEqual(a0.observation.id,a1.observation.id);report.checks.push('manual restart is idempotent and refreshed observations');
 await until(b,s=>s.status==='ready'&&s.observation.sessionGeneration>=1,'automatic idle restart');report.checks.push('automatic inactivity restart');
 await call('act',{jobId:b,kind:'stop',commandId:'stop-b'});
 await until(b,s=>s.status==='error','B stopped').catch(e=>{if(!/stopped/.test(e.message))throw e;});
 await call('act',{jobId:a,kind:'resume',commandId:'resume-a'});
 const done=await until(a,s=>s.status==='completed','normal + ante + buy/free spins',300000);
 const result=done.result[0];assert.equal(result.normalSpins,1);if(!recoveryOnly){assert.equal(result.anteSpins,1);assert.ok(result.purchases>=1);}
 const exported=await call('export_game',{jobId:a,gameId:'gates-recovery-a'});assert.ok(exported.coordinates.length>0);assert.ok(exported.endpoints.length>0);
 for(const purpose of recoveryOnly?['normal']:['normal','ante-spin','purchase']){
  const action=exported.actions.find(x=>x.purpose===purpose&&x.outcome==='completed');assert.ok(action,'completed '+purpose);
  const trace=await call('get_trace',{jobId:a,actionId:action.id});assert.ok(trace.events?.length>0,'trace '+purpose);
 }
 report.checks.push(recoveryOnly?'normal spin after recovery with local payloads and coordinates':'normal spin, Ante Bet spin, purchase and free spins completed with local payloads and coordinates');
 report.result=result;report.jobs=jobs;report.passed=true;
}catch(e){report.passed=false;report.error=e.stack;process.exitCode=1;}
finally{
 for(const jobId of jobs)try{await call('act',{jobId,kind:'stop',commandId:'cleanup-'+jobId});}catch{}
 child.stdin.end();await Promise.race([new Promise(r=>child.once('exit',r)),new Promise(r=>setTimeout(r,10000))]);if(child.exitCode===null)child.kill();
 report.finishedAt=new Date().toISOString();report.logs=logs;await fs.mkdir(path.join(repo,'work'),{recursive:true});await fs.writeFile(path.join(repo,'work',recoveryOnly?'local-recovery-smoke-result.json':'local-recovery-result.json'),JSON.stringify(report,null,2));
 console.log(JSON.stringify({...report,logs:undefined},null,2));
}
