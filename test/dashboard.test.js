import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createDashboard,cachedAnalysis,discoverySpec} from '../dashboard/server.mjs';

test('dashboard discovers optional operations instead of accepting guessed quantities from old settings',()=>{
 assert.deepEqual(discoverySpec({normalSpins:0,anteSpins:0,buyAll:false,speed:2}),{normalSpins:1,anteSpins:1,buyAll:true,speed:2});
 assert.deepEqual(discoverySpec({}),{normalSpins:1,anteSpins:1,buyAll:true,speed:1});
});

test('manual analysis reuses the exact same image and settings without spending another model call',()=>{
 const record={jobId:'job',imageHash:'same',reasoning:'low',call:{engine:'pi',model:'gpt-6-luna'},decision:{kind:'hold',reason:'done'}},rows=[record];
 assert.equal(cachedAnalysis(rows,{jobId:'job',imageHash:'same'}),record);
 assert.equal(cachedAnalysis(rows,{jobId:'job',imageHash:'new'}),null);
 assert.equal(cachedAnalysis(rows,{jobId:'job',imageHash:'same',reasoning:'high'}),null);
 assert.equal(cachedAnalysis(rows,{jobId:'other-job',imageHash:'same'}),null);
 assert.equal(cachedAnalysis(rows,{jobId:'job'}),null);
});

test('local dashboard protects mutations and serves archived payloads without a browser or model call',async()=>{
 const repo=await fs.mkdtemp(path.join(os.tmpdir(),'fuzzer-dashboard-'));
 const id='archived-demo-1',dir=path.join(repo,'work','local-data','instance-1','jobs',id);
 const image='observation-1.jpg',action='action-1';
 await fs.mkdir(path.join(dir,'evidence','images'),{recursive:true});await fs.mkdir(path.join(dir,'evidence','traces'),{recursive:true});
 await fs.writeFile(path.join(dir,'evidence','images',image),Buffer.from([255,216,255,217]));
 const trace={actionId:action,events:[{transport:'http',method:'POST',url:'https://demogamesfree.pragmaticplay.net/gs2c/ge/v3/gameService',request:{body:{text:'action=doSpin'}},response:{status:200,body:{text:'balance=100000'}}}],complete:true,dropped:0,pendingBodies:0};
 await fs.writeFile(path.join(dir,'evidence','traces',action+'.json'),JSON.stringify(trace));
 const j={id,spec:{games:[{id:'gates',url:'https://www.pragmaticplay.com/en/games/gates-of-olympus/'}]},status:'completed',created:Date.now(),heartbeat:Date.now(),actions:[{id:action,label:'Spin'}],controls:[],endpoints:[{actionId:action,transport:'http',method:'POST',endpoint:trace.events[0].url,count:1}],observation:{id:'observation-1',imageKey:id+'/images/'+image,progress:{normalSpins:1}},result:[{status:'completed',normalSpins:1}],error:null};
 await fs.writeFile(path.join(dir,'job.json'),JSON.stringify(j));
 const app=await createDashboard({repo,port:0,checkPi:async()=>({ready:true,provider:'openai'})});
 try{
  const home=await fetch(app.url);assert.equal(home.status,200);assert.match(await home.text(),/Cargá tus juegos/);assert.match(home.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  const state=await(await fetch(app.url+'/api/state')).json();assert.equal(state.jobs.length,1);assert.equal(state.jobs[0].live,false);assert.equal(state.jobs[0].requestCount,1);assert.equal(state.tokens.calls,0);assert.equal(state.jobs[0].tokens,null);
  const noToken=await fetch(app.url+'/api/run',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(noToken.status,403);
  const headers={'content-type':'application/json','x-fuzzer-token':state.token};
  const foreign=await fetch(app.url+'/api/run',{method:'POST',headers:{...headers,origin:'https://evil.example'},body:'{}'});assert.equal(foreign.status,403);
  const badUrl=await fetch(app.url+'/api/prepare',{method:'POST',headers,body:JSON.stringify({links:'https://example.com/casino'})});assert.equal(badUrl.status,400);assert.match((await badUrl.json()).error,/demos públicas/);
  const archived=await fetch(app.url+`/api/jobs/${id}/action`,{method:'POST',headers,body:JSON.stringify({kind:'resume',commandId:'no-replay'})});assert.equal(archived.status,400);assert.match((await archived.json()).error,/histórica/);
  const imageResponse=await fetch(app.url+`/api/jobs/${id}/image`);assert.equal(imageResponse.headers.get('content-type'),'image/jpeg');assert.equal((await imageResponse.arrayBuffer()).byteLength,4);
  const payload=await(await fetch(app.url+`/api/jobs/${id}/trace/${action}`)).json();assert.deepEqual(payload,trace);
  const missing=await fetch(app.url+`/api/jobs/${id}/trace/not-owned`);assert.equal(missing.status,400);
  const bundleResponse=await fetch(app.url+`/api/jobs/${id}/bundle`);assert.match(bundleResponse.headers.get('content-disposition'),/attachment/);const bundle=await bundleResponse.json();assert.equal(bundle.job.id,id);assert.deepEqual(bundle.traces,[trace]);
  const secret=await fetch(app.url+'/auth.json');assert.equal(secret.status,404);
  const final=await(await fetch(app.url+'/api/state')).json();assert.equal(final.active,null);assert.equal(final.tokens.calls,0);
 }finally{await app.close();await fs.rm(repo,{recursive:true,force:true});}
});
