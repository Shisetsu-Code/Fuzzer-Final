import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {LocalCloud} from '../runner/local-cloud.js';
import {ManualBrowserSession,compactButtonObservation} from '../runner/local-buttons.mjs';

const root=await fs.mkdtemp(path.join(os.tmpdir(),'fuzzer-button-browser-'));
const browser=await chromium.launch({headless:true,executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'});
const create=browser.newContext.bind(browser);let spinRequests=0;
browser.newContext=async options=>{const c=await create(options);await c.route('**/*',r=>{
 const u=new URL(r.request().url());if(u.pathname==='/spin'){spinRequests++;return r.fulfill({contentType:'application/json',body:'{"demo":true,"balance":99}'});}
 return r.fulfill({contentType:'text/html',body:`<html><body style="background:white"><button id="spin" style="position:absolute;left:100px;top:100px;width:150px;height:50px" onclick="fetch('/spin',{method:'POST',body:'demo=1'});document.querySelector('#n').textContent=Number(document.querySelector('#n').textContent)+1">Spin</button><span id="n">0</span><button id="hidden" hidden>Hidden</button></body></html>`});});return c;};
const cloud=await new LocalCloud({root}).init(),created=await cloud.createJob({visualOnly:true,prepareOnly:true,speed:1,games:[{id:'fixture',url:'https://rubyplay.com/games/fixture/'}]});
const claimed=await cloud.post('/runner/claim',{runnerId:'fixture',supportsPreparation:true}),job=cloud.getJob(created.id),s=new ManualBrowserSession({browser,cloud,job:claimed.job,runnerId:'fixture',game:job.spec.games[0]});
let loop;
async function command(body,{raw=false}={}){const r=await(raw?cloud.enqueueRawCommand(job.id,body):cloud.queueCommand(job.id,body));if(r.duplicate)return r;const end=Date.now()+25000;for(;;){const c=job.commands.find(c=>c.id===body.commandId);if(['done','failed'].includes(c?.status)){if(c.error)throw Error(c.error);return c;}if(Date.now()>end)throw Error('Fixture command timeout '+body.commandId);await new Promise(r=>setTimeout(r,30));}}
try{
 await s.prepare();loop=s.waitPrepared().then(r=>r==='resume'?s.run():r);assert.equal(spinRequests,0);
 let samples=0;const collect=s.buttons.collectVerificationSample.bind(s.buttons);s.buttons.collectVerificationSample=async(...args)=>{samples++;return collect(...args);};
 await command({kind:'buttons',commandId:'verify-1',action:'verify'},{raw:true});assert.equal(job.observation.stability.status,'stable');assert.equal(samples,3);
 const b=job.observation.buttons.find(b=>b.label==='Spin');assert.ok(b);assert.ok(!job.observation.buttons.some(b=>b.label==='Hidden'));
 await command({kind:'buttons',commandId:'pin-1',action:'pin',buttonId:b.id,observationId:job.observation.id,name:'Giro'},{raw:true});const f=job.observation.fixedButtons[0];assert.ok(f);assert.equal(samples,3);
 await command({kind:'resume',commandId:'activate'});assert.equal(spinRequests,0);
 const click={kind:'click',commandId:'spin-fixed',targetId:f.id,observationId:job.observation.id,x:0,y:0,category:'spin',label:'Fixture spin',pauseSeconds:0};
 await command(click);assert.equal(spinRequests,1);assert.equal(samples,3);assert.equal((await command(click)).duplicate,true);assert.equal(spinRequests,1);
 await assert.rejects(()=>command({kind:'restart',commandId:'unsafe-restart'}),/Unresolved/);
 const prior=s.page.url();await s.page.evaluate(()=>{document.querySelector('#spin').style.left='500px'});
 await assert.rejects(()=>command({...click,commandId:'moved-fixed',observationId:job.observation.id}),/recorte|contexto|cambi/i);assert.equal(spinRequests,1);
 await command({kind:'buttons',commandId:'verify-2',action:'verify'},{raw:true});assert.equal(samples,6);const fresh=job.observation.buttons.find(b=>b.label==='Spin');assert.ok(fresh.clickPoint.x>500);
 const oldObservation=job.observation.id;await command({kind:'snapshot',commandId:'fresh-snapshot'},{raw:true});
 await assert.rejects(()=>command({kind:'click',commandId:'stale-button',targetId:fresh.id,observationId:oldObservation,x:0,y:0,category:'spin',pauseSeconds:0}),/stale/i);assert.equal(spinRequests,1);
 const compact=JSON.stringify(compactButtonObservation(job.observation));
 await command({kind:'restart',commandId:'safe-restart',roundResolved:true});assert.equal(s.sessionGeneration,1);assert.equal(s.page.url(),prior);assert.equal(job.actions.some(a=>a.id==='spin-fixed'),true);
 await command({kind:'stop',commandId:'stop'});await loop;
 const action=job.actions.find(a=>a.id==='spin-fixed'),trace=JSON.parse((await cloud.readEvidence(job.id,action.traceKey)).toString());
 assert.ok(trace.events.some(e=>e.stage==='request'&&e.url.endsWith('/spin')&&e.request.body));assert.equal(action.click.x,175);assert.equal(action.click.y,125);
 await fs.writeFile(path.join(root,'result.json'),JSON.stringify({passed:true,samples:6,clicks:1,fullDetectorCallsForFixedClick:0,duplicateClicks:0,rejectedMovedButton:true,rejectedStaleId:true,restartGuard:true,httpPayloadSaved:true,compactCharacters:compact.length,modelCalls:0},null,2));
 console.log(JSON.stringify({passed:true,root,modelCalls:0,verifiedSamples:6,actualSpins:spinRequests,fixedClickDetectorCalls:0,guardedMovedAndStaleButtons:true}));
}finally{await s.close();await browser.close();}
