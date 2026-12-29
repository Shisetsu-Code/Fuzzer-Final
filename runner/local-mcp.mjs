import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {format} from 'node:util';
import {chromium} from 'playwright';
import {validateJob,validateAction} from '../shared/contracts.js';
import {serveRunner} from './pool.js';
import {GameSession} from './session.js';
import {ManualBrowserSession,localVisualAction} from './local-buttons.mjs';
import {localObservationResult} from './local-observation.mjs';
import {LOCAL_DEMO_PROVIDERS,validateLocalJob} from '../shared/local-demo.js';
import {foregroundArgs} from './foreground.js';
import {LocalCloud} from './local-cloud.js';

// stdout is the MCP stdio transport; diagnostics from reused runner code go to stderr.
console.log=(...args)=>process.stderr.write(format(...args)+'\n');

const fields=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const str={type:'string'};
const presentationFields={imageMode:{type:'string',enum:['elements','full','none'],description:'Default elements: filtered isolated controls. full requests the whole screenshot; none returns text only.'},includeAuxiliary:{type:'boolean',description:'Include known help/menu/stake controls; unknown controls are always preserved.'}};
const gameInput={visualOnly:{type:'boolean',description:'Default true: operator controls every action; enables button-browser. false keeps the legacy automatic Pragmatic runner.'},games:{type:'array',items:fields({id:str,url:str},['id','url']),minItems:1,maxItems:20},speed:{type:'integer',enum:[1,2,4,8]},normalSpins:{type:'integer',minimum:0,maximum:10},anteSpins:{type:'integer',minimum:0,maximum:10},buyAll:{type:'boolean'},maxGameMinutes:{type:'integer',minimum:1},maxSteps:{type:'integer',minimum:1},inputTimeoutMinutes:{type:'integer',minimum:1},stallSeconds:{type:'integer',minimum:1}};
const localTools=[
 {name:'provider_support',description:'Read tested local button-detector compatibility by provider. Allowed launch URLs are not proof of detection. Returns tested games, limitations and fallback guidance; no network or gameplay.',inputSchema:fields({})},
 {name:'restart_session',description:'Recreate the local demo browser context and obtain a fresh public demo session. Preserves evidence and completed coverage. Refuses unresolved spins or purchases. Reuse commandId when checking an uncertain restart.',inputSchema:fields({jobId:str,commandId:str,roundResolved:{type:'boolean'}},['jobId','commandId'])},
 {name:'service_status',description:'Local MCP and local Playwright liveness. Reports only the local browser and filesystem store; this server never contacts Cloudflare or GitHub.',inputSchema:fields({})},
 {name:'prepare_games',description:'Prepare public DEMOs in independent local Playwright BrowserContexts without starting spins or purchases. Use the returned jobId with act kind=resume to start in the same browser session.',inputSchema:fields(gameInput,['games'])},
 {name:'run_games',description:'Queue public DEMO operations on this local machine. Each game gets a dedicated Playwright BrowserContext. Returns a unique jobId; use only that ID for observe, act, status and export.',inputSchema:fields(gameInput,['games'])},
 {name:'observe',description:'Read local state without another detection. Manual jobs return compact button IDs; includeImage=false omits screenshots, buttonId requests only its crop. region={x,y,width,height} requests only a UI region in 1280x720 viewport CSS pixels, useful for non-button text/animated intros. By default returns a filtered sheet of isolated stable controls. imageMode=full explicitly requests the whole screenshot; imageMode=none returns text only. No automatic full-screen fallback.',inputSchema:fields({jobId:str,...presentationFields,includeImage:{type:'boolean'},buttonId:str,region:fields({x:{type:'integer'},y:{type:'integer'},width:{type:'integer'},height:{type:'integer'}},['x','y','width','height'])},['jobId'])},
 {name:'act',description:'Send a reviewed action to this local browser job. commandId is idempotent; never change it to retry an uncertain click. For visualOnly jobs use targetId=bN plus observationId, or fixed fN; otherwise normalized x/y. Waits 30 seconds by default, returns the new screen after completion. roundResolved explicitly records that the PRIOR operation finished. waitForResult=false only queues.',inputSchema:fields({jobId:str,kind:{type:'string',enum:['click','resume','stop','finish_game','wait']},commandId:str,observationId:str,targetId:str,pauseSeconds:{type:'number',minimum:0,maximum:120},roundResolved:{type:'boolean'},waitForResult:{type:'boolean'},...presentationFields,includeImage:{type:'boolean'},x:{type:'number'},y:{type:'number'},label:str,summary:str,category:{type:'string',enum:['spin','ante','buy','confirm','continue','choice','other']}},['jobId','kind','commandId'])},
 {name:'buttons',description:'Explicitly verify DOM/Pixi buttons in three readings (2 seconds apart), or pin/pins/rename/unpin fixed controls. Same browser and HTTP/WS recorder, no vision API. Does not decide coverage. Empty/unstable results allow pixel fallback. Reuse commandId on timeout.',inputSchema:fields({jobId:str,commandId:str,action:{type:'string',enum:['verify','pin','pins','rename','unpin']},buttonId:str,name:str,observationId:str,excludeLabels:{type:'array',items:str},...presentationFields,includeImage:{type:'boolean'}},['jobId','commandId','action'])},
 {name:'status',description:'Read local job state and heartbeat. Does not access Cloudflare or GitHub.',inputSchema:fields({jobId:str},['jobId'])},
 {name:'export_game',description:'Export local coordinates, actions and HTTP/WebSocket endpoint index for one game in this job.',inputSchema:fields({jobId:str,gameId:str,after:str},['jobId','gameId'])},
 {name:'get_trace',description:'Read locally stored HTTP/WebSocket request and response payloads for one action. No request replay is performed.',inputSchema:fields({jobId:str,actionId:str},['jobId','actionId'])},
 {name:'local_status',description:'Show local runner, browser capacity, active jobs and local evidence directory.',inputSchema:fields({})}
];

function chromePath(){
 if(process.env.CHROME_PATH)return process.env.CHROME_PATH;
 const candidates=process.platform==='win32'?[path.join(process.env.ProgramFiles||'C:\\Program Files','Google','Chrome','Application','chrome.exe'),path.join(process.env['ProgramFiles(x86)']||'C:\\Program Files (x86)','Google','Chrome','Application','chrome.exe')]:[];
 for(const candidate of candidates)try{if(requireExists(candidate))return candidate;}catch{}
 const bundled=chromium.executablePath();if(requireExists(bundled))return undefined;
 throw Error('Chromium is missing. Install it with `npx playwright install chromium` or set CHROME_PATH to a dedicated Chrome executable.');
}
function requireExists(file){return fsSyncExists(file);}
import {existsSync as fsSyncExists} from 'node:fs';
function textResult(value){return {content:[{type:'text',text:JSON.stringify(value)}]};}
function publicImage(bytes){return {type:'image',mimeType:'image/jpeg',data:bytes.toString('base64')};}
const repoRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
function appRoot(){return path.resolve(process.env.FUZZER_LOCAL_DATA_DIR||path.join(repoRoot,'work','local-data'));}

async function callTool(name,args,cloud){
 if(name==='provider_support')return textResult({allowedDemoProviders:LOCAL_DEMO_PROVIDERS,...JSON.parse(await fs.readFile(path.join(repoRoot,'shared','button-compatibility.json'),'utf8'))});
 if(name==='service_status'||name==='local_status')return textResult({...await cloud.serviceStatus(),version:'0.5.3',features:{buttonBrowser:true,manualVisualDefault:true,detector:'DOM/Pixi; no model API',controlFamilies:true,filteredElementSheets:true,fullImageOnRequest:true}});
 if(name==='prepare_games'){
  const base={...(args.visualOnly===false?validateJob(args):validateLocalJob(args)),visualOnly:args.visualOnly!==false,localRecovery:true,sessionIdleSeconds:Number(process.env.SESSION_IDLE_SECONDS||300)},jobs=[];
  for(const game of base.games){const job=await cloud.createJob({...base,games:[game],prepareOnly:true});jobs.push({id:job.id,gameId:game.id,status:job.status});}
  return textResult({local:true,jobs,next:base.visualOnly?'Wait for needs_input, then use act resume to activate visual control; buttons verify is available before activation.':'Wait until status is ready; then use act with kind=resume on that jobId.'});
 }
 if(name==='run_games'){
  const spec={...(args.visualOnly===false?validateJob(args):validateLocalJob(args)),visualOnly:args.visualOnly!==false,localRecovery:true,sessionIdleSeconds:Number(process.env.SESSION_IDLE_SECONDS||300)},job=await cloud.createJob(spec);
  return textResult({id:job.id,status:job.status,backend:'local-playwright',storage:'local-files',next:'observe'});
 }
 const job=cloud.getJob(args.jobId);if(!job)throw Error('job not found');
 if(name==='restart_session'){
  if(!/^[\w-]{1,100}$/.test(args.commandId||''))throw Error('commandId required');
  const result=await cloud.queueCommand(job.id,{kind:'restart',commandId:args.commandId,...(job.spec.visualOnly?{roundResolved:args.roundResolved===true}:{})});
  return job.spec.visualOnly?await afterCommand(job,args.commandId,cloud,args):textResult(result);
 }
 if(name==='status')return textResult(cloud.status(job.id));
 if(name==='observe'){
  if(job.spec.visualOnly)return manualObservation(job,cloud,args);
  const info=cloud.status(job.id);info.imageAgeMs=info.observation?.capturedAt?Date.now()-info.observation.capturedAt:null;
  if(['needs_input','ready'].includes(job.status)&&info.imageAgeMs>120000){
   const commandId='refresh-'+info.observation.id;
   if(!job.commands.some(c=>['queued','running'].includes(c.status)))await cloud.enqueueRawCommand(job.id,{kind:'snapshot',commandId});
   info.refreshing=true;info.next='Call observe again after the local screenshot refreshes.';
  }
  const content=[{type:'text',text:JSON.stringify(info)}];
  if(args.includeImage!==false&&info.observation?.imageKey)content.push(publicImage(await cloud.readEvidence(job.id,info.observation.imageKey)));
  return {content};
 }
 if(name==='buttons'){
  if(!job.spec.visualOnly)throw Error('Button Browser requires visualOnly=true');
  if(!/^[\w-]{1,100}$/.test(args.commandId||''))throw Error('commandId required');
  if(!['verify','pin','pins','rename','unpin'].includes(args.action))throw Error('Invalid button action');
  const command={kind:'buttons',commandId:args.commandId,action:args.action,...Object.fromEntries(['buttonId','name','observationId','excludeLabels'].filter(k=>args[k]!==undefined).map(k=>[k,args[k]]))};
  await cloud.enqueueRawCommand(job.id,command);return afterCommand(job,args.commandId,cloud,args);
 }
 if(name==='act'){
  const action=job.spec.visualOnly?localVisualAction(args,job.commands.some(c=>c.id===args.commandId)?{id:JSON.parse(job.commands.find(c=>c.id===args.commandId).body).observationId}:job.observation):validateAction(args),result=await cloud.queueCommand(job.id,action);
  return job.spec.visualOnly&&args.waitForResult!==false?afterCommand(job,args.commandId,cloud,args):textResult(result);
 }
 if(name==='export_game')return textResult(cloud.exportGame(job.id,args.gameId,args.after||''));
 if(name==='get_trace'){
  const action=job.actions.find(a=>a.id===args.actionId);if(!action)throw Error('action not found');
  const bytes=await cloud.readEvidence(job.id,action.traceKey);
  if(bytes.byteLength>1_000_000)return textResult({jobId:job.id,actionId:action.id,bytes:bytes.byteLength,localFile:path.resolve(cloud.jobDir(job.id),'evidence','traces',action.id+'.json'),note:'Large trace is saved locally; inspect this file to avoid flooding the chat.'});
  return textResult(JSON.parse(bytes.toString('utf8')));
 }
 throw Error('unknown local tool');
}

const manualObservation=localObservationResult;
async function afterCommand(job,id,cloud,args){
 const deadline=Date.now()+55000;for(;;){const c=job.commands.find(c=>c.id===id);if(c&&['done','failed'].includes(c.status)){if(c.error)throw Error(c.error);return manualObservation(job,cloud,{...args,...(args.action&&args.action!=='verify'&&args.imageMode===undefined&&args.includeImage===undefined?{imageMode:'none'}:{}),buttonId:undefined});}if(Date.now()>deadline)return textResult({accepted:true,pending:true,commandId:id,next:'Call observe/status; reuse this commandId, do not submit another action.'});await new Promise(r=>setTimeout(r,100));}
}
class LocalSession{constructor(options){return options.job.spec.visualOnly?new ManualBrowserSession(options):new GameSession(options);}}

const allowedProtocols=new Set(['2025-03-26','2025-06-18','2025-11-25','2026-07-28']);
function respond(id,result){process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\n');}
function reject(id,error){respond(id,{isError:true,content:[{type:'text',text:String(error?.message||error)}]});}
async function main(){
 const idleSeconds=Number(process.env.SESSION_IDLE_SECONDS||300);if(!Number.isSafeInteger(idleSeconds)||idleSeconds<1)throw Error('SESSION_IDLE_SECONDS must be a positive integer');
 const instance=`instance-${new Date().toISOString().replaceAll(':','-')}-${process.pid}-${randomUUID().slice(0,8)}`;
 const cloud=await new LocalCloud({root:path.join(appRoot(),instance)}).init();
 const executablePath=chromePath();
 const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{}),args:foregroundArgs});
 const controller=new AbortController(),runnerId='local-'+randomUUID();
 const capacity=Number(process.env.PRELOAD_SLOTS||5);if(!Number.isSafeInteger(capacity)||capacity<1||capacity>16)throw Error('PRELOAD_SLOTS must be 1..16');
 const runnerPromise=serveRunner({cloud,browser,runnerId,capacity,Session:LocalSession,signal:controller.signal,idleMs:Infinity,log:line=>process.stderr.write(`[local-runner] ${line}\n`)}).catch(e=>{process.stderr.write(`[local-runner-error] ${e.stack||e}\n`);});
 process.stderr.write(`[local-mcp] ready; runner=${runnerId}; capacity=${capacity}; data=${cloud.root}\n`);
 let buffer='';
 const close=async()=>{if(controller.signal.aborted)return;controller.abort();await runnerPromise;await browser.close().catch(()=>{});};
 process.stdin.setEncoding('utf8');
 process.stdin.on('data',chunk=>{
  buffer+=chunk;
  for(;;){const nl=buffer.indexOf('\n');if(nl<0)break;const line=buffer.slice(0,nl).trim();buffer=buffer.slice(nl+1);if(!line)continue;
   let rpc;try{rpc=JSON.parse(line);}catch{process.stderr.write('[local-mcp] ignored invalid JSON-RPC line\n');continue;}
   if(rpc.id===undefined){if(rpc.method==='exit')close();continue;}
   Promise.resolve().then(async()=>{
    if(rpc.method==='initialize')return respond(rpc.id,{protocolVersion:allowedProtocols.has(rpc.params?.protocolVersion)?rpc.params.protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'fuzzer-final-local',version:'0.5.3'},instructions:'All MCP state, Playwright browser contexts, screenshots, coordinate maps and HTTP/WebSocket traces stay on this machine under work/local-data. This server does not connect to Cloudflare or GitHub. Only public demo pages are allowed; each game runs in its own BrowserContext. Call service_status and provider_support, then run_games or prepare_games. Launch acceptance does not imply button detection. Inspect a full image when IDs are missing or represent only the host website; use reviewed coordinates as fallback, never conclude coverage from an empty detector. Default visualOnly=true: no automatic gameplay or model calls. Use buttons verify for current DOM/Pixi IDs, act targetId for reviewed clicks, buttons pin to save stable controls. Default observations return isolated, filtered control crops. Use observe imageMode=full for the entire screenshot, none for text only, or buttonId/region for a crop. includeAuxiliary=true restores known auxiliary controls. Unknown controls remain visible. Detection is advisory, not a lifecycle/coverage gate. Preserve jobId and commandId; never repeat an uncertain action.'});
    if(rpc.method==='ping')return respond(rpc.id,{});
    if(rpc.method==='tools/list')return respond(rpc.id,{tools:localTools});
    if(rpc.method==='tools/call'){
     try{const result=await callTool(rpc.params?.name,rpc.params?.arguments||{},cloud);return respond(rpc.id,result);}
     catch(e){return reject(rpc.id,e);}
    }
    respond(rpc.id,{isError:true,content:[{type:'text',text:`unsupported method: ${rpc.method}`} ]});
   }).catch(e=>reject(rpc.id,e));
  }
 });
 process.stdin.on('end',close);
 process.once('SIGINT',close);process.once('SIGTERM',close);
}

main().catch(error=>{process.stderr.write(`[local-mcp-fatal] ${error.stack||error}\n`);process.exitCode=1;});
