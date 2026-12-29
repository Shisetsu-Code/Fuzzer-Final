import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {QueueStore,manifest} from '../coordinator/store.mjs';
import {validateLocalJob} from '../shared/local-demo.js';
import {VisualCoordinator} from '../coordinator/visual-coordinator.mjs';

const root=await fs.mkdtemp(path.join(os.tmpdir(),'fuzzer-multiprovider-'));
const store=new QueueStore(path.join(root,'queue.sqlite'));
const spec=manifest({games:['https://demo.bgaming-network.com/play/Fruit/FUN?server=demo','https://cachedownload.playtechone.com/ngmdesktop/casinoclient.html?game=ashabw&preferedmode=offline&real=0']},{validate:validateLocalJob});
const runId=store.batch(spec),seen=new Map();let decisions=0;
const agent={async decide({game,browserFeedback}){
 decisions++;assert.equal(browserFeedback.detectedControls.available,false);assert.equal(browserFeedback.provider,game.url.includes('bgaming')?'bgaming':'playtech');
 const first=!seen.has(game.id);seen.set(game.id,true);
 return {decision:{kind:first?'click':'complete',x:first?300:null,y:first?220:null,note:first?'Tirada de fixture':'Fixture completada',memory:'Normal completada',progress:{normalSpins:1,anteSpins:0,purchases:0}},call:{engine:'fixture',model:'fixture',usage:{input:0,output:0},durationMs:1,image:{width:1280,height:720,sourceWidth:1280,sourceHeight:720}}};
}};
const launch=async options=>{
 const browser=await chromium.launch(options),create=browser.newContext.bind(browser);
 browser.newContext=async options=>{
  const context=await create(options);
  await context.route('**/*',route=>{
   const u=new URL(route.request().url());
   if(u.pathname==='/spin')return route.fulfill({contentType:'application/json',body:'{"demo":true,"balance":9998}'});
   const popup=u.hostname==='cachedownload.playtechone.com'&&!u.searchParams.has('fixture');
   const body=popup?`<button onclick="window.open(location.href+'&fixture=game')">Play demo</button>`:`<button style="position:absolute;left:250px;top:200px;width:100px;height:40px" onclick="fetch('/spin',{method:'POST',body:'demo=1'})">Spin</button>`;
   return route.fulfill({contentType:'text/html',body});
  });
  return context;
 };
 return browser;
};
try{
 const coordinator=new VisualCoordinator({store,agent,root,runId,spec:spec.spec,workers:1,pauseSeconds:.05,startupBudgetMs:500,launch});
 const report=await coordinator.run();assert.equal(report.counts.completed,2);assert.equal(decisions,4);
 for(const task of report.tasks){
  const dir=path.join(coordinator.storage,'jobs',task.job_id),job=JSON.parse(await fs.readFile(path.join(dir,'job.json')));
  const click=job.actions.find(a=>a.click);assert.equal(click.observedClicks.length,1);assert.ok(Math.abs(click.click.x-300)<.001&&Math.abs(click.click.y-220)<.001);
  const traces=await Promise.all(job.actions.map(a=>fs.readFile(path.join(dir,'evidence','traces',a.id+'.json'),'utf8').then(JSON.parse)));
  assert.ok(traces.flatMap(t=>t.events).some(e=>e.stage==='request'&&e.url.includes('/spin')&&e.request?.body?.data));
 }
 console.log(JSON.stringify({passed:true,providers:['bgaming','playtech'],popupFollowed:true,httpPayloadsSaved:true,actualBrowserClicks:2,paidModelCalls:0,root}));
}finally{store.close();}
