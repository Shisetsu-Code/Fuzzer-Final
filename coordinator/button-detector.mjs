import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {ExplorationBFS} from './exploration-bfs.mjs';
import {inspect} from '../runner/adapter.js';

const ignored=new Set(['ignore','active']);
function optionKey(c){if(!['ante','buy'].includes(c.category)||!/(?:BetLevel|PurchaseWindow|BuyWindow|WindowOptions)\/.*(?:Levels\/Buttons|Options)\//i.test(c.path||''))return null;return c.id+'|'+String(c.label||'').replace(/\$[\d,.]+/g,'').replace(/\s+/g,' ').trim();}
function screenKey(screen){const q=v=>Math.round(Number(v||0)*1000);return createHash('sha256').update(JSON.stringify([screen.available,screen.state,screen.phase,screen.controls.filter(c=>!c.ignore).map(c=>[c.id,c.label,c.category,c.ignore,q(c.x),q(c.y),q(c.screenRect.w),q(c.screenRect.h)]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))])).digest('hex').slice(0,16);}
export function detectedScreen(data){
 const runtime=(data.controls||[]).some(c=>c.source==='runtime');
 let demoFrame=false;try{demoFrame=new URL(data.frameUrl).hostname==='demogamesfree.pragmaticplay.net';}catch{}
 if(!runtime&&!demoFrame)return {available:false,state:data.state||'UNKNOWN',phase:data.phase||'unknown',controls:[],reason:'Game controls not recognized; use the screenshot. Website navigation is excluded.'};
 const excludedControls=(data.controls||[]).filter(c=>/(?:^|\/)(?:Blocker|InputBlocker|RaycastBlocker)$/i.test(c.path||'')).map(c=>({...c,reason:'modal-blocker'}));
 const excludedIds=new Set(excludedControls.map(c=>c.id));
 const controls=(data.controls||[]).filter(c=>!excludedIds.has(c.id)).filter(c=>Number.isFinite(c.x)&&Number.isFinite(c.y)&&c.x>=0&&c.x<=1&&c.y>=0&&c.y<=1).map(c=>{
  const frame=c.frameRect||{x:0,y:0,width:1280,height:720},r=c.rect;
  const rect=r?{x:(frame.x+r.x*frame.width)/1280,y:(frame.y+r.y*frame.height)/720,w:r.w*frame.width/1280,h:r.h*frame.height/720}:{x:c.x-.012,y:c.y-.018,w:.024,h:.036};
  const category=c.category==='ignore'&&/cancel|buttonno|button_no/i.test(c.path+' '+c.label)?'close':c.category||'other';
  return {...c,category,screenRect:rect,surface:!!r&&r.w>=.8&&r.h>=.8,ignore:ignored.has(category)};
 });
 return {available:true,state:data.state,phase:data.phase,controls,excludedControls};
}
export class ButtonDetector{
 constructor({reader=inspect,settleMs=800,pollMs=160,maxWaitMs=3000,now=()=>Date.now(),sleep=(ms,signal)=>delay(ms,undefined,{signal})}={}){Object.assign(this,{reader,settleMs,pollMs,maxWaitMs,now,sleep});this.bfs=new ExplorationBFS();this.attempts=new Map();this.current=null;this.normalConfirmed=false;this.canVerifyNormal=false;this.modes=new Set();this.purchases=new Set();this.catalog=new Map();this.selectedMode=null;this.selectedPurchase=null;}
 async observe(page,{signal}={}){
  const started=this.now();let previous=null,unchangedSince=started;
  try{for(;;){signal?.throwIfAborted();const data=await this.reader(page);signal?.throwIfAborted();const key=screenKey(detectedScreen(data)),time=this.now();if(key!==previous){previous=key;unchangedSince=time;}
   if(time-unchangedSince>=this.settleMs){this.update(data);this.current.stable=true;return this.current;}
   if(time-started>=this.maxWaitMs){this.update(data);this.current={...this.current,available:false,stable:false,targets:[],reason:'Interface is still changing. Wait for the transition to finish; no current button IDs are offered.'};return this.current;}
   await this.sleep(Math.min(this.pollMs,this.maxWaitMs-(time-started)),signal);
  }}catch(e){if(signal?.aborted)throw e;this.update({state:'UNKNOWN',phase:'unknown',controls:[]});this.current.available=false;this.current.reason='Control inspection unavailable: '+e.message;return this.current;}
 }
 update(data){
  const screen=detectedScreen(data),key=screenKey(screen);if(screen.controls.some(c=>c.source==='runtime'))this.canVerifyNormal=true;
  for(const c of screen.controls){const key=optionKey(c);if(key&&!this.catalog.has(key))this.catalog.set(key,{key,role:c.category,label:c.label,confirmed:false});}
  let n=0;const controls=screen.controls.map(c=>({...c,targetId:c.ignore?null:String(++n),attempted:this.attempts.get(key+'|'+c.id)||0}));
  for(const c of controls)c.optionKey=optionKey(c);
  this.current={...screen,key,controls,targets:controls.filter(c=>!c.ignore).slice(0,80)};return this.current;
 }
 resolve(targetId){const c=this.current?.targets.find(c=>c.targetId===String(targetId));if(!c)throw Error('Target is not in the current detected screen');return {x:c.x*1280,y:c.y*720,control:c};}
 record(point,actionId){
  const hits=(this.current?.targets||[]).filter(c=>{const r=c.screenRect;return point.x/1280>=r.x&&point.x/1280<=r.x+r.w&&point.y/720>=r.y&&point.y/720<=r.y+r.h;}).sort((a,b)=>a.screenRect.w*a.screenRect.h-b.screenRect.w*b.screenRect.h);
  const c=point.control||hits[0];if(!c)return null;const option=optionKey(c);if(option){if(c.category==='ante')this.selectedMode=option;else this.selectedPurchase=option;}const key=this.current.key+'|'+c.id;this.attempts.set(key,(this.attempts.get(key)||0)+1);return {targetId:c.targetId,controlId:c.id,category:c.category,label:c.label,path:c.path,state:this.current.state,phase:this.current.phase};
 }
 outcome(trace,actionId,target){
  const decode=b=>b?.data?(b.encoding==='base64'?Buffer.from(b.data,'base64').toString():b.data):'';
  for(const e of trace.events||[]){if(e.actionId!==actionId||e.stage!=='response'||!e.url?.includes('gameService')||e.response?.status!==200)continue;const p=new URLSearchParams(decode(e.request?.body)),r=new URLSearchParams(decode(e.response?.body));if(p.get('action')!=='doSpin'||!r.has('balance'))continue;
   const purchase=p.has('pur')&&p.get('pur')!=='-1',mode=p.get('bl')||'0';if(purchase){this.purchases.add(p.get('pur'));const option=this.catalog.get(this.selectedPurchase);if(option){option.confirmed=true;option.evidence=p.get('pur');}}
   if(!purchase&&target?.category==='spin'&&target.state==='BASE'&&target.phase==='idle'){if(mode==='0'){this.normalConfirmed=true;}else{this.modes.add(mode);const option=this.catalog.get(this.selectedMode);if(option){option.confirmed=true;option.evidence=mode;}}}
  }
 }
 pendingOptions(){return [...this.catalog.values()].filter(c=>!c.confirmed).map(c=>({key:c.key,role:c.role,label:c.label}));}
 brief(){const s=this.current;if(!s)return null;return {available:s.available,stable:s.stable!==false,state:s.state,phase:s.phase,screenKey:s.key,excludedOverlayCount:s.excludedControls?.length||0,exploration:this.bfs.summary(),objectives:{evidenceOnly:true,normalRequestObserved:this.normalConfirmed,observedModeRequests:[...this.modes],observedPurchaseRequests:[...this.purchases],observedOptionReceipts:[...this.catalog.values()].filter(c=>c.confirmed).map(c=>({role:c.role,label:c.label}))},targets:s.targets.map(c=>({id:c.targetId,role:c.category,label:String(c.label||'').slice(0,90),tried:c.attempted,surface:c.surface,branchId:null})),ignored:[...new Set(s.controls.filter(c=>c.ignore).map(c=>c.category+': '+String(c.label||'').slice(0,55)))].slice(0,16),truncated:s.controls.filter(c=>!c.ignore).length>s.targets.length,note:s.available?'IDs refer only to this screenshot. Tried means a click was sent, not operation completion. Buttons may omit sliders; inspect the image too. Large tap surfaces use compact markers, not screen-sized button boxes. Modal blockers are excluded. Empty targets do not prove the game is finished.':s.reason};}
 marks(){if(this.current?.stable===false)return [];return (this.current?.controls||[]).filter(c=>c.ignore||this.current.targets.includes(c)).map(c=>({id:c.targetId||'×',rect:c.surface?{x:Math.max(0,c.x-.02),y:Math.max(0,c.y-.02),w:.04,h:.04}:c.screenRect,x:c.x,y:c.y,ignored:c.ignore,tried:c.attempted>0}));}
}
