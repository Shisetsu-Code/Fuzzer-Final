import {localDemoUrl} from '../shared/local-demo.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {randomUUID,createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {validateAction} from '../shared/contracts.js';
import {GameSession} from './session.js';
import {Recorder,summarizeTrace} from './recorder.js';
import {keepPageActive} from './foreground.js';
import {speedInit} from './speed.js';
import {sleep} from './sleep.js';
const require=createRequire(import.meta.url);
const {BrowserController}=require('../vendor/button-browser/browser.cjs');
const {installProbe}=require('../vendor/button-browser/dom-probe.cjs');

// Retry reads only: navigation invalidates captures, never the preceding action.
export async function openDemoPage(page,url){
 await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000});
 if(!['www.elk-studios.com','elk-studios.com'].includes(new URL(url).hostname))return;
 const href=await page.locator('a[href*="gamelauncher-stage.contentmedia.eu/1.0/game/"]').first().getAttribute('href');
 if(!href)throw Error('Official ELK page has no public demo link');
 const launch=localDemoUrl(href);
 if(new URL(launch).hostname!=='gamelauncher-stage.contentmedia.eu')throw Error('Unexpected ELK demo host');
 await page.goto(launch,{waitUntil:'domcontentloaded',timeout:45000});
}
export async function captureAfterNavigation(capture,pause=sleep){
 for(let attempt=0;;attempt++)try{return await capture();}catch(error){
  if(attempt>=2||!['CAPTURE_CONTEXT_CHANGED','FIXED_CONTEXT_CHANGED'].includes(error.code))throw error;
  await pause(1000);
 }
}
export async function cropObservationRegion(bytes,viewport,region){
 if(!region||!['x','y','width','height'].every(k=>Number.isSafeInteger(region[k]))||region.x<0||region.y<0||region.width<1||region.height<1||region.x+region.width>viewport.width||region.y+region.height>viewport.height)throw Error('Invalid crop region in viewport CSS pixels');
 return sharp(bytes).extract({left:region.x,top:region.y,width:region.width,height:region.height}).png().toBuffer();
}
export function compactButtonObservation(o){
 if(!o)return null;
 return {id:o.id,gameId:o.gameId,status:o.status,reason:o.reason,capturedAt:o.capturedAt,viewport:o.viewport,
  stability:o.stability?{status:o.stability.status,appearancePolicy:o.stability.appearancePolicy,samples:o.stability.completedSamples,reasons:(o.stability.reasons||[]).slice(0,3),reasonCount:o.stability.reasons?.length||0}:null,buttons:(o.buttons||[]).map(b=>({id:b.id,label:b.label,source:b.source,family:b.family,labelSource:b.labelSource,geometrySource:b.geometrySource,surface:b.largeSurface||undefined,enabled:b.actionable,x:b.clickPoint?.x,y:b.clickPoint?.y,tried:b.tried||0})),
  fixedButtons:(o.fixedButtons||[]).map(b=>({id:b.id,label:b.name,available:b.available,x:b.clickPoint?.x,y:b.clickPoint?.y})),
  nonButtonSurfaces:o.nonButtonSurfaces||[],warnings:(o.detectorWarnings||[]).slice(0,3),imageKey:o.imageKey,progress:o.progress,sessionGeneration:o.sessionGeneration,
  families:Object.fromEntries([...new Set((o.buttons||[]).map(b=>b.family||b.source))].map(f=>[f,(o.buttons||[]).filter(b=>(b.family||b.source)===f).length])),
  note:'IDs are interaction candidates, not gameplay classification or completion. Empty/unstable detection never blocks pixel clicks. Verification is explicit; ordinary observations do not run detection.'};
}
export function localVisualAction(args,current){
 if(args.kind==='wait'){
  if(!/^[\w-]{1,100}$/.test(args.commandId||''))throw Error('commandId required');
  const seconds=args.pauseSeconds??30;if(!Number.isFinite(seconds)||seconds<0||seconds>120)throw Error('pauseSeconds must be 0..120');
  return {kind:'wait',commandId:args.commandId,pauseSeconds:seconds};
 }
 const targetId=args.targetId;
 if(targetId!==undefined&&!/^[bf][1-9]\d*$/.test(targetId))throw Error('Invalid button targetId');
 const observationId=args.observationId||(targetId?.startsWith('f')?current?.id:undefined);
 if(targetId?.startsWith('b')&&!observationId)throw Error('observationId required for a dynamic ID');
 const a=validateAction({...args,observationId,category:args.category||'other',...(targetId?{x:0,y:0}:{})});
 const seconds=args.pauseSeconds??30;if(!Number.isFinite(seconds)||seconds<0||seconds>120)throw Error('pauseSeconds must be 0..120');
 return {...a,...(targetId?{targetId}:{}),pauseSeconds:seconds,roundResolved:args.roundResolved===true};
}
export function assertRestartSafe(pending,resolved){if(pending&&!resolved)throw Error('Unresolved operator action: do not restart until the operator confirms the previous round resolved.');}

// Explicit visual control. No planner, model API, auto-spin, auto-buy or lifecycle inference.
export class ManualBrowserSession extends GameSession{
 constructor(options){super(options);this.job=this.cloud.getJob?.(this.job.id)||this.job;this.tried=new Map();this.pendingOperatorAction=false;this.inspectGame=async()=>({state:'UNKNOWN',phase:'unknown',controls:[]});}
 async open(){
  this.lastActivityAt=Date.now();this.context=await this.browser.newContext({viewport:{width:1280,height:720},serviceWorkers:'block'});
  await this.context.addInitScript(speedInit,this.job.spec.speed||1);await this.context.addInitScript(installProbe);
  await this.context.route('**/*',route=>{const r=route.request(),u=new URL(r.url());return r.isNavigationRequest()&&/login|sign.?in|checkout|cashier|deposit|payment/i.test(u.pathname)?route.abort():route.fallback();});
  this.page=await this.context.newPage();
  this.buttons=new BrowserController({allowAnimatedControls:new URL(this.game.url).hostname==='released.playngonetwork.com',artifactDir:path.join(this.cloud.jobDir(this.job.id),'detector-cache',this.game.id),fixedButtonDir:path.join(this.cloud.jobDir(this.job.id),'fixed-buttons',this.game.id)});
  this.buttons.browser=this.browser;this.buttons.context=this.context;this.buttons.adoptPage(this.page);
  this.context.on('page',page=>{this.page=page;this.buttons.adoptPage(page);keepPageActive(this.context,page).catch(()=>{});});
  await keepPageActive(this.context,this.page);this.recorder=new Recorder(this.page,{maxBytes:80_000_000,maxEvents:15000,captureContext:true});
  const actionId=randomUUID();this.recorder.actionId=actionId;await openDemoPage(this.page,this.game.url);
  await this.dismissPageOverlays();await this.saveTrace(actionId,{category:'load',label:'Public demo opened; no gameplay sent',outcome:'loaded',started:this.lastActivityAt});
 }
 async snapshot(status='needs_input',reason='Visual operator decides the next action',source){
  const o=source||await captureAfterNavigation(()=>this.buttons.capture()),dir=path.join(this.buttons.artifactDir,o.observationId);
  // Archive every published artifact before upstream's bounded cache can expire.
  for(const file of await fs.readdir(dir))await this.upload(`${this.job.id}/buttons/${o.observationId}/${file}`,await fs.readFile(path.join(dir,file)),file.endsWith('.png')?'image/png':'application/json');
  const png=await fs.readFile(path.join(dir,'screenshot.png')),image=await sharp(png).resize({width:768}).jpeg({quality:75}).toBuffer();
  const imageKey=await this.upload(`${this.job.id}/images/${o.observationId}.jpg`,image,'image/jpeg');
  const obs={id:o.observationId,gameId:this.game.id,status,reason,state:'VISUAL',phase:'operator',capturedAt:Date.now(),viewport:o.viewport,imageKey,imageSha256:createHash('sha256').update(image).digest('hex'),
   stability:o.stability?{status:o.stability.status,appearancePolicy:o.stability.appearancePolicy,samples:o.stability.completedSamples,reasons:(o.stability.reasons||[]).slice(0,3),reasonCount:o.stability.reasons?.length||0}:null,buttons:o.buttons.map(b=>({...b,cropKey:`${this.job.id}/buttons/${o.observationId}/${b.id}.png`,tried:this.tried.get(this.game.id+'|'+b.label)||0})),
   fixedButtons:await this.buttons.listFixedButtons(),controls:[],sessionGeneration:this.sessionGeneration||0,progress:{authority:'operator',pendingAction:this.pendingOperatorAction},detectorWarnings:o.warnings,nonButtonSurfaces:(o.inputSurfaces||[]).map(s=>({reason:s.reason,label:s.label}))};
  this.lastObservation=obs;await this.post('/runner/heartbeat',{observation:obs});return obs;
 }
 async saveTrace(actionId,record){
  const trace=await this.recorder.snapshot(actionId,{all:true});await this.upload(`${this.job.id}/traces/${actionId}.json`,Buffer.from(JSON.stringify(trace)),'application/json');
  const action={...record,id:actionId,gameId:this.game.id,sequence:this.sequence++,finished:Date.now(),viewport:{width:1280,height:720},traceComplete:trace.complete,droppedEvents:trace.dropped};
  const controls=record.click?[{id:actionId,gameId:this.game.id,label:record.label,category:record.category,x:record.click.x/1280,y:record.click.y/720,viewport:action.viewport,source:'operator-reviewed',targetId:record.targetId}]:[];
  await this.post('/runner/action',{action,endpoints:summarizeTrace(trace),controls});this.actions.push(action);this.recorder.drain(trace);return action;
 }
 async prepare(){if(!this.page)await this.open();this.preparationComplete=true;await this.snapshot('needs_input','Visual demo prepared; use act resume to activate. No wager sent.');return {ready:false,visual:true};}
 async waitPrepared(){return this.commandLoop(true);}
 async run(){if(!this.page)await this.open();if(!this.lastObservation)await this.snapshot();const result=await this.commandLoop(false);return {gameId:this.game.id,status:result==='finish'?'completed':'stopped',coverage:'operator-reported',summary:this.reviewedSummary||'',actions:this.actions.length};}
 async commandLoop(prepared){
  for(;;){
   if(this.signal?.aborted)throw Error('Local browser shutting down');this.assertHealthy();
   const {command:c}=await this.post('/runner/command');if(!c){await sleep(100);continue;}
   const ack=error=>this.post('/runner/ack',{commandId:c.commandId,...(error?{error}:{})});
   try{
    if(c.roundResolved){this.pendingOperatorAction=false;this.job.operatorPending=null;await this.cloud.persist(this.job);}
    if(c.kind==='stop'){this.stopped=true;await this.saveTrace(c.commandId,{category:'observe',label:'Operator stopped; unresolved actions retained',outcome:this.pendingOperatorAction?'incomplete':'stopped'});await ack();return 'stop';}
    if(c.kind==='resume'){await this.post('/runner/start');this.operationStarted=true;await this.snapshot('needs_input','Visual control activated. No automatic gameplay.');await ack();if(prepared)return 'resume';continue;}
    if(c.kind==='finish_game'){if(prepared&&!this.operationStarted)throw Error('Activate visual control before reporting completion');this.reviewedSummary=c.summary;await this.saveTrace(c.commandId,{category:'observe',label:c.summary,outcome:'operator-reported-complete'});await ack();return 'finish';}
    if(c.kind==='restart'){
     assertRestartSafe(this.pendingOperatorAction,c.roundResolved);await this.saveTrace(c.commandId,{category:'restart',label:'Operator requested a fresh demo session',roundResolved:c.roundResolved,outcome:'requested'});
     await this.context.close();this.sessionGeneration=(this.sessionGeneration||0)+1;this.page=null;await this.open();await this.snapshot('needs_input','Fresh demo session; prior actions and evidence preserved');await ack();continue;
    }
    if(c.kind==='buttons'){
     const input={action:c.action,...(c.buttonId?{id:c.buttonId}:{}),...(c.name?{name:c.name}:{}),...(c.observationId?{observationId:c.observationId}:{}),...(c.excludeLabels?{excludeLabels:c.excludeLabels}:{})};
     const reply=await this.buttons.execute(input);this.job.buttonResult={commandId:c.commandId,result:reply.result};
     if(reply.observation)await this.snapshot('needs_input','Button verification is advisory; the operator decides',reply.observation);
     else {this.lastObservation.fixedButtons=await this.buttons.listFixedButtons();await this.post('/runner/heartbeat',{observation:this.lastObservation});}
     if(reply.result?.button?.id?.startsWith('f')&&c.action==='pin')await this.upload(`${this.job.id}/fixed/${reply.result.button.id}.png`,await this.buttons.fixedStore.template(reply.result.button.id),'image/png');
     await ack();continue;
    }
    if(c.kind==='snapshot'||c.kind==='wait'){
     if(c.kind==='wait')await this.pause(c.pauseSeconds??30);
     await this.saveTrace(c.commandId,{category:'observe',label:'Passive observation; no detector or model call',outcome:'observed'});await this.snapshot();await ack();continue;
    }
    if(c.kind!=='click')throw Error('Unsupported manual command');
    if(prepared&&!this.operationStarted)throw Error('Use act resume before gameplay');
    if(c.observationId!==this.lastObservation.id)throw Error('Stale observation; no click sent');
    const record={category:c.category,label:c.label||c.targetId||'Pixel click',targetId:c.targetId,observationId:c.observationId,beforeImage:this.lastObservation.imageKey,started:Date.now()};
    this.recorder.actionId=c.commandId;let sent=false;
    try{
     const input=c.targetId?{action:'click',id:c.targetId,...(!c.targetId.startsWith('f')?{observationId:c.observationId}:{})}:{action:'click',x:c.x*1280,y:c.y*720};
     // BrowserController performs the guard, then consumes the ID before input.
     this.pendingOperatorAction=true;this.job.operatorPending={commandId:c.commandId,gameId:this.game.id,record,at:Date.now(),status:'dispatching-or-uncertain'};await this.cloud.persist(this.job);const r=await this.buttons.execute(input);sent=true;record.click={x:r.result.x,y:r.result.y};record.outcome='dispatched';
     if(c.targetId){const b=this.lastObservation.buttons.find(b=>b.id===c.targetId);if(b)this.tried.set(this.game.id+'|'+b.label,(this.tried.get(this.game.id+'|'+b.label)||0)+1);}
     await this.pause(c.pauseSeconds??30);await this.snapshot();await this.saveTrace(c.commandId,record);this.lastActivityAt=Date.now();await ack();
    }catch(e){record.outcome=sent?'uncertain':'rejected-or-uncertain';record.error=e.message;await this.saveTrace(c.commandId,record);await ack(e.message);}
   }catch(e){await ack(e.message);}
  }
 }
 async pause(seconds){const end=Date.now()+seconds*1000;while(Date.now()<end){if(this.signal?.aborted)throw Error('Local browser shutting down');await sleep(Math.min(1000,end-Date.now()));}}
}
