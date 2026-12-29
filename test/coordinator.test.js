import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {QueueStore,manifest} from '../coordinator/store.mjs';
import {Coordinator} from '../coordinator/coordinator.mjs';
import {decisionPrompt,normalizeUsage,validateDecision} from '../coordinator/decision.mjs';
import {codexArguments} from '../coordinator/agent.mjs';
import {acquireLock} from '../coordinator/main.mjs';
import {visualImage} from '../coordinator/image.mjs';
import sharp from 'sharp';

const game={id:'gates',url:'https://www.pragmaticplay.com/en/games/gates-of-olympus/'};
const observation={id:'obs-1',imageSha256:'same-image',state:'UNKNOWN',phase:'unknown',reason:'unknown-screen',viewport:{width:1280,height:720},controls:[],progress:{normalSpins:0}};
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'fuzzer-coordinator-')),store=new QueueStore(path.join(root,'queue.sqlite'));t.after(async()=>{store.close();assert.ok(root.startsWith(path.join(os.tmpdir(),'fuzzer-coordinator-')));await fs.rm(root,{recursive:true,force:true});});return {root,store};}

test('50 games are claimed once and rerunning the input does not duplicate the queue',async t=>{
 const {store}=await fixture(t),spec=manifest({games:Array.from({length:50},(_,i)=>({...game,id:'g-'+i,url:`https://www.pragmaticplay.com/en/games/demo-${i}/`}))}),runId=store.batch(spec),ids=[];
 for(let i=0;i<50;i++){const task=store.claim(runId,'w-'+i%5);assert.ok(task);ids.push(task.id);store.finish(task.id,'completed',{});}
 assert.equal(new Set(ids).size,50);assert.equal(store.claim(runId,'another'),null);assert.equal(store.batch(spec),runId);assert.equal(store.report(runId).counts.completed,50);
});
test('interrupted games retain original IDs and are not automatically replayed',async t=>{
 const {store}=await fixture(t),id=store.batch(manifest([game.url])),task=store.claim(id,'w');store.attach(task.id,'original-job');
 assert.equal(store.recover(id),1);assert.equal(store.claim(id,'next'),null);assert.equal(store.report(id).tasks[0].job_id,'original-job');assert.equal(store.report(id).counts.needs_review,1);
});
test('unknown token usage remains unknown and cached tokens are not added twice',async t=>{
 const {store}=await fixture(t),id=store.batch(manifest([game.url])),task=store.claim(id,'w');
 store.recordCall(task.id,{engine:'codex',usage:{input:100,output:20,cachedInput:70},durationMs:10});
 store.recordCall(task.id,{engine:'pi',usage:null,durationMs:10});
 assert.deepEqual(store.report(id).usage,{input:100,output:20,cachedInput:70,knownCalls:1,unknownCalls:1});
 assert.equal(normalizeUsage({input_tokens:100}),null);
});
test('shared context contains only verified game-specific controls and stays bounded',async t=>{
 const {store}=await fixture(t);
 store.learn(game,{actions:[{id:'uncertain',outcome:'uncertain',controlId:'bad',category:'buy'},{id:'verified',outcome:'completed',controlId:'spin',category:'spin',x:.5,y:.6,label:'Spin'}]});
 assert.ok(store.context(game).includes('verified'));assert.ok(!store.context(game).includes('uncertain'));const other=store.context({...game,url:'https://www.pragmaticplay.com/en/games/another/'});assert.ok(other.includes('Shape hint only'));assert.ok(!other.includes('"x":'));assert.ok(store.context(game,20).length<=20);
});
test('identical unresolved screenshots and observations do not spend tokens twice',async t=>{
 const {store}=await fixture(t),id=store.batch(manifest([game.url])),task=store.claim(id,'w');assert.ok(store.reserve(task.id,observation));assert.equal(store.reserve(task.id,observation),null);assert.equal(store.reserve(task.id,{...observation,id:'new-observation-id'}),null);
});
test('visual prompt is compact and invalid model coordinates are rejected',()=>{
 const prompt=decisionPrompt({game,observation,context:'verified '.repeat(10000)});assert.ok(prompt.length<6000);assert.ok(!prompt.includes('http'));
 assert.throws(()=>validateDecision({kind:'click',x:20,y:.5,category:'spin',reason:'spin',confidence:.9}),/normalized/);
 const args=codexArguments({cwd:'.',schemaFile:'schema.json',resultFile:'result.json',imageFile:'image.jpg'});
 assert.ok(args.includes('--ignore-user-config'));assert.ok(args.includes('--ephemeral'));assert.ok(args.includes('shell_tool'));assert.ok(!args.includes('--dangerously-bypass-approvals-and-sandbox'));
});
test('a second coordinator cannot own the same local queue',async t=>{
 const {root}=await fixture(t),release=await acquireLock(root);try{await assert.rejects(()=>acquireLock(root),/Another coordinator/);}finally{await release();}
});
test('classifier thumbnails preserve aspect ratio and leave original evidence intact',async t=>{
 const {root}=await fixture(t),source=path.join(root,'original.jpg'),target=path.join(root,'small.jpg');
 await sharp({create:{width:1280,height:720,channels:3,background:'#fff'}}).jpeg().toFile(source);
 const before=await fs.readFile(source),info=await visualImage(source,target);
 assert.equal(info.width,768);assert.equal(info.height,432);assert.equal(info.width/info.height,1280/720);assert.deepEqual(await fs.readFile(source),before);
});
test('known controls finish across workers without invoking a model',async t=>{
 const {store,root}=await fixture(t),spec=manifest({games:[game,{...game,id:'sweet',url:'https://www.pragmaticplay.com/en/games/sweet-bonanza/'}]}),id=store.batch(spec),jobs=new Map();
 const mcp={async call(name,args){if(name==='prepare_games'){const jobId='job-'+args.games[0].id;jobs.set(jobId,args.games[0]);return {data:{jobs:[{id:jobId}]}};}if(name==='status')return {data:{status:'completed',result:[{gameId:jobs.get(args.jobId).id,status:'completed'}]}};if(name==='export_game')return {data:{actions:[],coordinates:[],endpoints:[]}};throw Error(name);}};
 const agent={async decide(){assert.fail('known controls must not call a model');}};
 const report=await new Coordinator({store,mcp,agent,root,runId:id,spec:spec.spec,workers:2,pollMs:1}).run();assert.equal(report.counts.completed,2);assert.equal(report.calls.length,0);assert.notEqual(report.tasks[0].worker,report.tasks[1].worker);
});
test('an uncertain click response is retained without issuing another click',async t=>{
 const {store,root}=await fixture(t),spec=manifest({games:[game]}),id=store.batch(spec);let clicks=0;
 const mcp={async call(name,args){
  if(name==='prepare_games')return {data:{jobs:[{id:'job'}]}};
  if(name==='status')return {data:{status:'needs_input',heartbeatAgeMs:0,observation}};
  if(name==='observe')return {data:{status:'needs_input',observation},image:{data:Buffer.from('fixture').toString('base64')}};
  if(name==='act'&&args.kind==='stop')return {data:{accepted:true}};
  if(name==='act'&&args.kind==='resume')return {data:{accepted:true}};
  if(name==='act'){clicks++;throw Error('lost command response');}throw Error(name);
 }};
 const agent={async decide(){return {decision:{kind:'click',category:'continue',x:.5,y:.5,label:'Continue',confidence:.99,reason:'intro'},call:{engine:'codex',usage:{input:100,output:20,cachedInput:0},durationMs:5}};}};
 const report=await new Coordinator({store,mcp,agent,root,runId:id,spec:spec.spec,workers:1,pollMs:1}).run();
 assert.equal(clicks,1);assert.equal(report.counts.needs_review,1);assert.equal(store.claim(id,'retry'),null);
});

test('Pi wait holds watch state locally without querying again for changing screenshot IDs',async t=>{
 const {store,root}=await fixture(t),spec=manifest({games:[game]}),id=store.batch(spec);let observations=0,queries=0;
 const obs={...observation,controls:[{id:'continue',category:'continue',label:'Continue',x:.5,y:.5}]};
 const mcp={async call(name,args){
  if(name==='prepare_games')return {data:{jobs:[{id:'job'}]}};
  if(name==='act')return {data:{accepted:true}};
  if(name==='status')return observations>=3?{data:{status:'completed',result:[{gameId:game.id,status:'completed'}]}}:{data:{status:'needs_input',heartbeatAgeMs:0,observation:obs}};
  if(name==='observe'){observations++;return {data:{status:'needs_input',observation:{...obs,id:'obs-'+observations,imageSha256:'animation-'+observations}},image:{data:Buffer.from('fixture').toString('base64')}};}
  if(name==='export_game')return {data:{actions:[],coordinates:[],endpoints:[]}};
  throw Error(name);
 }};
 const agent={async decide(){queries++;return {decision:{kind:'hold',label:'wait',category:null,x:null,y:null,confidence:.99,reason:'Wait for the game'},call:{engine:'pi',usage:{input:100,output:20,cachedInput:0},durationMs:5}};}};
 const report=await new Coordinator({store,mcp,agent,root,runId:id,spec:spec.spec,workers:1,pollMs:1,visualStableMs:0}).run();
 assert.equal(queries,1);assert.equal(report.counts.completed,1);assert.equal(report.tasks[0].result.efficiency.modelCalls,1);assert.ok(report.tasks[0].result.efficiency.stabilityWaits>=2);
});

test('a fresh animated screenshot after a model click does not cause another click on unchanged controls',async t=>{
 const {store,root}=await fixture(t),spec=manifest({games:[game]}),id=store.batch(spec);let lastCommand=null,queries=0,clicks=0,frames=0;
 const obs={...observation,controls:[{id:'continue',category:'continue',label:'Continue',x:.5,y:.5}]};
 const mcp={async call(name,args){
  if(name==='prepare_games')return {data:{jobs:[{id:'job'}]}};
  if(name==='status')return {data:{status:'needs_input',heartbeatAgeMs:0,observation:{...obs,id:'current'},lastCommand}};
  if(name==='observe'){frames++;return {data:{status:'needs_input',observation:{...obs,id:'current',imageSha256:'animation-'+frames}},image:{data:Buffer.from('fixture').toString('base64')}};}
  if(name==='act'){if(args.kind==='click'){clicks++;lastCommand={id:args.commandId,status:'done'};}return {data:{accepted:true}};}
  throw Error(name);
 }};
 const agent={async decide(){queries++;return {decision:{kind:'click',category:'continue',x:.5,y:.5,label:'Continue',confidence:.99,reason:'intro'},call:{engine:'pi',usage:{input:100,output:20,cachedInput:0},durationMs:5}};}};
 const report=await new Coordinator({store,mcp,agent,root,runId:id,spec:spec.spec,workers:1,pollMs:1,visualStableMs:0}).run();
 assert.equal(queries,1);assert.equal(clicks,1);assert.equal(report.counts.needs_review,1);assert.equal(report.tasks[0].result.efficiency.duplicateScreensBlocked,1);
});
