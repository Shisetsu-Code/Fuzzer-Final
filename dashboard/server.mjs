import http from 'node:http';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {spawn} from 'node:child_process';
import {QueueStore,manifest} from '../coordinator/store.mjs';
import {validateLocalJob} from '../shared/local-demo.js';
import {acquireLock} from '../coordinator/main.mjs';
import {LocalMcp} from '../coordinator/mcp-client.mjs';
import {VisualAgent,executable} from '../coordinator/agent.mjs';
import {PersistentPiAgent} from '../coordinator/persistent-pi.mjs';
import {VisualCoordinator} from '../coordinator/visual-coordinator.mjs';
import {simpleVisualSchema,simpleDecision} from '../coordinator/simple-visual.mjs';
import {decisionPrompt} from '../coordinator/decision.mjs';

const repoDefault=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const publicDir=path.join(path.dirname(fileURLToPath(import.meta.url)),'public');
const liveStates=new Set(['preparing','ready','running','needs_input','queued']);
const idPattern=/^[\w-]{1,100}$/;
const readJson=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const inside=(base,file)=>file.startsWith(base+path.sep);
const title=game=>{try{return new URL(game.url).pathname.split('/').filter(Boolean).at(-1).replaceAll('-',' ');}catch{return game.id;}};
export const discoverySpec=body=>({normalSpins:1,anteSpins:1,buyAll:true,speed:Number(body.speed??1)});
export function cachedAnalysis(rows,{jobId,imageHash,engine='pi',reasoning='low'}){
 if(!imageHash)return null;
 return rows.findLast(a=>a.jobId===jobId&&a.imageHash===imageHash&&a.decision&&a.call?.engine===engine&&a.call.model==='gpt-6-luna'&&a.reasoning===reasoning)||null;
}

export async function createDashboard({repo=repoDefault,root=path.join(repo,'work','dashboard'),port=8788,checkPi}={}){
 repo=path.resolve(repo);root=path.resolve(root);
 await fs.mkdir(root,{recursive:true});
 const release=await acquireLock(root),store=new QueueStore(path.join(root,'queue.sqlite'));
 const token=randomUUID(),logs=[],files=new Map(),cache=new Map(),analysis=[];
 let mcp=null,mcpPromise=null,storage=null,visualStorage=null,active=null,closing=false,scannedAt=0,scanPromise=null,piCache=null,launching=false;
 const analysisAgents=new Set(),analysisJobs=new Set();
 if(!process.env.PI_CODING_AGENT_DIR){
  const candidates=[path.join(os.homedir(),'AppData','Local','Temp','pi-codex'),path.join(os.homedir(),'.pi','agent')];
  const configured=candidates.find(p=>existsSync(path.join(p,'auth.json')));if(configured)process.env.PI_CODING_AGENT_DIR=configured;
 }
 const log=e=>{logs.push({at:new Date().toISOString(),...e});if(logs.length>150)logs.shift();};
 const knownRoots=[path.join(repo,'work','local-data'),path.join(repo,'work','coordinator','browser-data'),path.join(root,'browser-data')];
 async function discover(force=false){
  if(scanPromise)return scanPromise;if(!force&&Date.now()-scannedAt<4000)return;
  scanPromise=(async()=>{
   async function scan(dir,depth){if(depth>4)return;let entries;try{entries=await fs.readdir(dir,{withFileTypes:true});}catch{return;}
    for(const e of entries){if(e.isSymbolicLink())continue;const file=path.join(dir,e.name);if(e.isDirectory()&&e.name!=='evidence')await scan(file,depth+1);else if(e.isFile()&&e.name==='job.json'){try{const j=await readJson(file);if(idPattern.test(j.id)&&path.basename(dir)===j.id){files.set(j.id,file);cache.set(j.id,j);}}catch{}}}
   }
   for(const base of knownRoots)await scan(base,0);scannedAt=Date.now();
  })().finally(()=>{scanPromise=null;});return scanPromise;
 }
 async function job(id){if(!idPattern.test(id))throw Error('Identificador inválido');if(!files.has(id))await discover(true);const file=files.get(id);if(!file)throw Error('Juego no encontrado');try{const j=await readJson(file);cache.set(id,j);return j;}catch(e){if(cache.has(id))return cache.get(id);throw e;}}
 function owned(id){return [storage,visualStorage].some(base=>base&&files.get(id)?.startsWith(base+path.sep));}
 async function evidence(id,relative){
  await job(id);const jobBase=await fs.realpath(path.dirname(files.get(id))),base=await fs.realpath(path.join(jobBase,'evidence'));if(!inside(jobBase,base))throw Error('Directorio fuera de la evidencia');
  const file=await fs.realpath(path.resolve(base,relative));if(!inside(base,file))throw Error('Archivo fuera de la evidencia');return file;
 }
 async function ensureMcp(){
  if(mcp?.failure){await mcp.close().catch(()=>{});mcp=null;mcpPromise=null;storage=null;}
  if(mcpPromise)return mcpPromise;
  mcpPromise=(async()=>{mcp=new LocalMcp({repo,root,workers:8});try{const service=await mcp.init();storage=service.storage;log({event:'browser_ready'});return mcp;}catch(e){await mcp.close().catch(()=>{});mcp=null;mcpPromise=null;throw e;}})();return mcpPromise;
 }
 async function piStatus(refresh=false){
  if(checkPi)return checkPi();
  if(!refresh&&piCache&&Date.now()-piCache.at<30000)return piCache.value;
  let bin;try{bin=executable('pi',repo);}catch{return {ready:false,reason:'Pi no está instalado'};}
  const value=await new Promise(resolve=>{
   let output='',done=false;const finish=v=>{if(done)return;done=true;clearTimeout(timer);resolve(v);};
   const child=spawn(bin.command,[...bin.prefix,'auth','check','--provider','openai','--model','gpt-6-luna','--no-refresh','--json'],{env:process.env,cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']});
   const timer=setTimeout(()=>{child.kill();finish({ready:false,reason:'La comprobación de Pi tardó demasiado'});},8000);
   child.stdout.on('data',b=>{output=(output+b).slice(-12000);});child.on('error',e=>finish({ready:false,reason:e.message}));
   child.on('close',()=>{try{const j=JSON.parse(output.trim());finish({ready:j.status==='ready',provider:j.provider,reason:j.reason||null});}catch{finish({ready:false,reason:'No se pudo comprobar la sesión de Pi'});}});
  });piCache={at:Date.now(),value};return value;
 }
 async function modelReady(engine){if(engine==='pi'){const s=await piStatus(true);if(!s.ready)throw Error('Pi necesita iniciar sesión: '+(s.reason||'sin conexión'));}else executable('codex',repo);}
 function options(body){
  const urls=typeof body.links==='string'?body.links.split(/\r?\n/).map(s=>s.trim()).filter(Boolean):body.games;
  if(!Array.isArray(urls)||!urls.length||urls.length>1000)throw Error('Cargá entre 1 y 1000 enlaces');
  let spec;try{spec=manifest({games:urls,spec:discoverySpec(body)},{validate:validateLocalJob});}catch(e){throw Error(/DEMO|demo|URL/i.test(e.message)?'Usá enlaces individuales de demos públicas de proveedores admitidos; una portada o catálogo general no identifica el juego.':e.message);}
  const workers=Number(body.workers??3),engine=body.engine??'pi',reasoning=body.reasoning??'low';
  if(!Number.isInteger(workers)||workers<1||workers>8)throw Error('Elegí entre 1 y 8 juegos simultáneos');
  if(!['pi','codex'].includes(engine)||!['minimal','low','medium','high','xhigh'].includes(reasoning))throw Error('Motor o nivel inválido');
  const imageWidth=Number(body.imageWidth??768);if(![640,768,960].includes(imageWidth))throw Error('Resolución inválida');
  const pauseSeconds=Number(body.pauseSeconds??30);if(!Number.isFinite(pauseSeconds)||pauseSeconds<0)throw Error('Pausa inválida');
  const perceptionMode=body.perceptionMode??'image';if(!['image','qwen'].includes(perceptionMode))throw Error('Modo de visión inválido');if(perceptionMode==='qwen'&&engine!=='pi')throw Error('Qwen local requiere el motor Pi');
  const resumeFile=body.resumeSessionFile?path.resolve(String(body.resumeSessionFile)):undefined;const persistentSession=body.persistentSession===true||perceptionMode==='qwen';if(persistentSession&&engine!=='pi')throw Error('La sesión persistente usa Pi');
  return {spec,workers:persistentSession?1:workers,engine,reasoning,imageWidth,pauseSeconds,perceptionMode,persistentSession,resumeFile,model:'gpt-6-luna'};
 }
 function runReports(){return store.db.prepare('SELECT id,created FROM runs ORDER BY created DESC LIMIT 100').all().map(r=>({...r,...store.report(r.id)}));}
 async function snapshot(){
  await discover();for(const [id,file] of files){try{cache.set(id,await readJson(file));}catch{}}
  const reports=runReports(),taskMap=new Map(reports.flatMap(r=>r.tasks.map(t=>[t.job_id,{...t,calls:r.calls.filter(c=>c.task_id===t.id)}])));
  const jobs=[...cache.values()].sort((a,b)=>b.created-a.created).slice(0,120).map(j=>{
   const task=taskMap.get(j.id),calls=task?.calls||[],extra=analysis.filter(a=>a.jobId===j.id);const game=j.spec.games[0];
   return {id:j.id,title:title(game),gameId:game.id,url:game.url,status:j.status,created:j.created,heartbeat:j.heartbeat,live:owned(j.id)&&!mcp?.failure&&liveStates.has(j.status)&&(j.status==='queued'||Date.now()-(j.heartbeat||0)<60000),owned:owned(j.id),automatic:!!active&&task?.run_id===active.runId,
    observation:j.observation?{id:j.observation.id,state:j.observation.state,phase:j.observation.phase,reason:j.observation.reason,progress:j.observation.progress,initialFunds:j.observation.initialFunds,funds:j.observation.funds,capturedAt:j.observation.capturedAt,hasImage:!!j.observation.imageKey}:null,
    result:j.result,error:j.error,actions:j.actions.length,endpoints:j.endpoints.length,requestCount:j.endpoints.reduce((n,e)=>n+(e.count||0),0),taskState:task?.state,taskError:task?.result?.reason||task?.result?.error,
    tokens:task||extra.length?{input:calls.reduce((n,c)=>n+(c.usage?.input||0),0)+extra.reduce((n,a)=>n+(a.call?.usage?.input||0),0),output:calls.reduce((n,c)=>n+(c.usage?.output||0),0)+extra.reduce((n,a)=>n+(a.call?.usage?.output||0),0),calls:calls.length+extra.length,unknown:calls.filter(c=>!c.usage).length+extra.filter(c=>!c.call?.usage).length}:null,
    analysis:extra.at(-1)?.decision||null};
  });
  const calls=reports.flatMap(r=>r.calls).concat(analysis.map(a=>a.call));
  let automaticActions=0;for(const id of taskMap.keys())for(const a of cache.get(id)?.actions||[])if(['completed','intro-dismissed'].includes(a.outcome)&&!a.id.startsWith('decision-')&&a.purpose!=='manual'&&a.category!=='load')automaticActions+=1+(a.continuations?.length||0);
  const optimization={mode:'visual',automaticActions,modelCalls:reports.reduce((n,r)=>n+r.calls.length,0),duplicateScreensBlocked:reports.reduce((n,r)=>n+r.tasks.reduce((m,t)=>m+(t.result?.efficiency?.duplicateScreensBlocked||0),0),0)};
  return {token,optimization,active:active?{runId:active.runId,stopping:active.controller.signal.aborted,engine:active.engine,reasoning:active.reasoning,mode:'visual'}:null,jobs,reports:reports.map(r=>({runId:r.runId,created:r.created,counts:r.counts,usage:r.usage})),logs,pi:await piStatus(),tokens:{cachedInput:calls.reduce((n,c)=>n+(c.usage?.cachedInput||0),0),input:calls.reduce((n,c)=>n+(c.usage?.input||0),0),output:calls.reduce((n,c)=>n+(c.usage?.output||0),0),calls:calls.length,unknown:calls.filter(c=>!c.usage).length},storage:root};
 }
 async function start(body){
  if(active)throw Error('Ya hay un recorrido en ejecución');let resumeId=null;
  if(body.continueRunId){const saved=store.db.prepare('SELECT id,manifest FROM runs WHERE id=?').get(String(body.continueRunId));if(!saved)throw Error('Recorrido no encontrado');const prior=JSON.parse(saved.manifest);body={...body,games:prior.games,links:undefined,...prior.spec};resumeId=saved.id;}
  const o=options(body);if(o.resumeFile){const base=await fs.realpath(path.join(root,'pi-persistent')),file=await fs.realpath(o.resumeFile);if(!inside(base,file)||!file.endsWith('.jsonl'))throw Error('Sesión ajena al panel');o.resumeFile=file;}await modelReady(o.engine);
  await discover(true);if([...cache.values()].some(j=>owned(j.id)&&liveStates.has(j.status)))throw Error('Hay demos cargadas para control manual. Continuá su plan desde la captura o detenelas antes de iniciar otro recorrido.');
  const runId=resumeId||store.batch({...o.spec,requestedRun:randomUUID()});store.recover(runId);const controller=new AbortController(),agent=new (o.persistentSession?PersistentPiAgent:VisualAgent)({engine:o.engine,model:o.model,reasoning:o.reasoning,repo,root,imageWidth:o.imageWidth,resumeFile:o.resumeFile,schema:simpleVisualSchema,validator:simpleDecision});await agent.prepare();
  const current={runId,controller,agent,engine:o.engine,reasoning:o.reasoning};active=current;log({event:'batch_started',runId,games:o.spec.games.length});
  current.done=(async()=>{
   try{const c=new VisualCoordinator({store,agent,root,repo,runId,spec:o.spec.spec,workers:o.workers,imageWidth:o.imageWidth,pauseSeconds:o.pauseSeconds,perceptionMode:o.perceptionMode,signal:controller.signal,log,onReady:value=>{visualStorage=value;scannedAt=0;}});current.visual=c;const report=await c.run();await fs.writeFile(path.join(root,'report-'+runId+'.json'),JSON.stringify(report,null,2));log({event:'batch_finished',runId,counts:report.counts});}
   catch(e){log({event:'error',reason:e.message});}finally{try{await agent.close();}catch(e){log({event:'error',reason:'Cierre de Pi: '+e.message});}finally{if(active===current)active=null;scannedAt=0;}}
  })();return {runId};
 }
 async function prepare(body){
  if(active)throw Error('Detené el recorrido antes de cargar sesiones manuales');const o=options(body);if(o.spec.games.length>o.workers)throw Error('Para control manual cargá como máximo '+o.workers+' enlaces a la vez');await ensureMcp();
  const {data:service}=await mcp.call('service_status');if(service.sessions.length+o.spec.games.length>8)throw Error('Hay sesiones abiertas. Detené alguna antes de cargar más demos.');
  await discover(true);const urls=new Set([...cache.values()].filter(j=>owned(j.id)&&liveStates.has(j.status)).map(j=>j.spec.games[0].url));if(o.spec.games.some(g=>urls.has(g.url)))throw Error('Esa demo ya está cargada. Seleccioná su captura para continuar el plan.');
  const {data}=await mcp.call('prepare_games',{...o.spec.spec,games:o.spec.games});scannedAt=0;log({event:'prepared',games:data.jobs.length});return data;
 }
 async function stopOwned(){
  if(!mcp||mcp.failure)return;await discover(true);
  for(const j of cache.values())if(owned(j.id)&&liveStates.has(j.status)){
   try{let current=j;const deadline=Date.now()+12000;
    while(current.status==='queued'&&!current.heartbeat&&Date.now()<deadline){await new Promise(r=>setTimeout(r,250));current=(await mcp.call('status',{jobId:j.id})).data;}
    if(liveStates.has(current.status))await mcp.call('act',{jobId:j.id,kind:'stop',commandId:'ui-stop-all-'+j.id});
   }catch(e){log({event:'error',reason:e.message});}
  }
 }
 async function command(id,body){
  const j=await job(id);if(active?.visual?.active.has(id)){if(body.kind!=='stop')throw Error('El recorrido decide cada clic visualmente');active.visual.stopJob(id);return {stopping:true};}if(!owned(id)||!mcp)throw Error('Esta es una captura histórica, sin sesión viva');
  if(body.kind==='resume')throw Error('Usá Iniciar recorrido para procesar con imágenes; el plan por nombres está desactivado');if(active&&body.kind!=='stop')throw Error('Detené el recorrido para usar el control manual');
  if(!['click','resume','stop','restart'].includes(body.kind))throw Error('Acción inválida');
  if(!idPattern.test(body.commandId||''))throw Error('Falta identificador de la acción');
  if(body.kind==='click'&&j.observation?.id!==body.observationId)throw Error('La captura cambió; actualizá antes de hacer clic');
  const {data}=await mcp.call(body.kind==='restart'?'restart_session':'act',{...body,jobId:id});log({event:'manual_action',jobId:id,kind:body.kind});return data;
 }
 async function analyze(id,body){
  if(!['pi','codex'].includes(body.engine||'pi')||!['minimal','low','medium','high','xhigh'].includes(body.reasoning||'low'))throw Error('Motor o razonamiento inválido');
  if(active)throw Error('Esperá o detené el recorrido antes de analizar manualmente');
  const j=await job(id),rel=j.observation?.imageKey?.split('/').slice(1).join(path.sep);if(!rel)throw Error('Todavía no hay captura');
  const cached=cachedAnalysis(analysis,{jobId:id,imageHash:j.observation.imageSha256,engine:body.engine||'pi',reasoning:body.reasoning||'low'});if(cached)return {...cached,cached:true};
  await modelReady(body.engine||'pi');
  const imageFile=await evidence(id,rel),agent=new VisualAgent({engine:body.engine||'pi',model:'gpt-6-luna',reasoning:body.reasoning||'low',repo,root});
  analysisAgents.add(agent);
  let reply;try{reply=await agent.decide({imageFile,prompt:decisionPrompt({game:j.spec.games[0],observation:j.observation})+'\nAnalysis only. Return kind=hold, x=null, y=null, category=null. Describe screen state, bet, and controls. Write reason in Spanish. No actions will be executed.'});}
  catch(e){if(e.call){const row={id:randomUUID(),jobId:id,at:Date.now(),call:e.call,error:e.message};analysis.push(row);await fs.mkdir(path.join(root,'analysis'),{recursive:true});await fs.writeFile(path.join(root,'analysis',row.id+'.json'),JSON.stringify(row,null,2));}throw e;}finally{agent.close();analysisAgents.delete(agent);analysisJobs.delete(id);}
  const row={id:randomUUID(),jobId:id,imageHash:j.observation.imageSha256,reasoning:body.reasoning||'low',at:Date.now(),...reply};analysis.push(row);await fs.mkdir(path.join(root,'analysis'),{recursive:true});await fs.writeFile(path.join(root,'analysis',row.id+'.json'),JSON.stringify(row,null,2));return row;
 }
 try{for(const f of await fs.readdir(path.join(root,'analysis')))if(f.endsWith('.json'))try{analysis.push(await readJson(path.join(root,'analysis',f)));}catch{}}catch{}
 // Interrupted tasks keep their evidence and never replay on server startup.
 for(const r of store.db.prepare('SELECT id FROM runs').all())store.recover(r.id);
 const json=(res,value,status=200)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
 async function body(req){let text='';for await(const chunk of req){text+=chunk;if(Buffer.byteLength(text)>262144)throw Error('La carga es demasiado grande');}return JSON.parse(text||'{}');}
 const server=http.createServer(async(req,res)=>{
  res.setHeader('cache-control','no-store');res.setHeader('x-content-type-options','nosniff');res.setHeader('referrer-policy','no-referrer');res.setHeader('content-security-policy',"default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  const actualPort=server.address()?.port,hosts=new Set(['127.0.0.1:'+actualPort,'localhost:'+actualPort]);
  if(!hosts.has(req.headers.host)){json(res,{error:'Acceso local únicamente'},403);return;}
  const origin=req.headers.origin;if(origin&&!['http://127.0.0.1:'+actualPort,'http://localhost:'+actualPort].includes(origin)){json(res,{error:'Origen no permitido'},403);return;}
  try{
   const u=new URL(req.url,'http://127.0.0.1:'+actualPort),parts=u.pathname.split('/').filter(Boolean);
   if(req.method==='POST'){
    const supplied=Buffer.from(String(req.headers['x-fuzzer-token']||'')),expected=Buffer.from(token);
    if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected)){json(res,{error:'Actualizá la página para continuar'},403);return;}
    if(!String(req.headers['content-type']||'').startsWith('application/json'))throw Error('Se esperaba JSON');
    const b=await body(req);
    if(['/api/run','/api/prepare'].includes(u.pathname)){
     if(launching||analysisJobs.size)throw Error('Esperá a que termine la operación actual');launching=true;
     try{return json(res,await(u.pathname==='/api/run'?start(b):prepare(b)));}finally{launching=false;}
    }
    if(u.pathname==='/api/stop'){
     for(const agent of analysisAgents)agent.close();
     if(active){const current=active;current.controller.abort();current.agent.close();await current.done;}
     await stopOwned();
     return json(res,{stopping:true});
    }
    if(u.pathname==='/api/connection')return json(res,await piStatus(true));
    if(parts[0]==='api'&&parts[1]==='jobs'&&parts.length===4){
     if(parts[3]==='action')return json(res,await command(parts[2],b));
     if(parts[3]==='analyze'){if(launching||analysisJobs.size)throw Error('Ya hay una operación del modelo en curso');analysisJobs.add(parts[2]);try{return json(res,await analyze(parts[2],b));}finally{analysisJobs.delete(parts[2]);}}
    }
    return json(res,{error:'Ruta no encontrada'},404);
   }
   if(req.method!=='GET')return json(res,{error:'Método no permitido'},405);
   if(u.pathname==='/api/state')return json(res,await snapshot());
   if(parts[0]==='api'&&parts[1]==='jobs'){
    const j=await job(parts[2]);
    if(parts.length===3)return json(res,j);
    if(parts[3]==='image'){
     let key=j.observation?.imageKey;if(!key)throw Error('Todavía no hay captura');const requested=u.searchParams.get('v');if(requested){if(!idPattern.test(requested))throw Error('Captura inválida');const wanted=j.id+'/images/'+requested+'.jpg';if(!j.evidence?.[wanted]&&j.observation.id!==requested)throw Error('Captura no encontrada');key=wanted;}if(!u.searchParams.has('raw')){const marked=key.replace(/\.jpg$/,'-marked.jpg');if(j.evidence?.[marked])key=marked;}const f=await evidence(j.id,key.split('/').slice(1).join(path.sep));res.writeHead(200,{'content-type':'image/jpeg'});return res.end(await fs.readFile(f));
    }
    if(parts[3]==='trace'&&parts.length===5){const actionId=parts[4];if(!j.actions.some(a=>a.id===actionId)||!idPattern.test(actionId))throw Error('Acción no encontrada');const f=await evidence(j.id,path.join('traces',actionId+'.json'));if(u.searchParams.has('download'))res.setHeader('content-disposition','attachment; filename="trace-'+actionId+'.json"');return json(res,await readJson(f));}
    if(parts[3]==='export'){res.setHeader('content-disposition','attachment; filename="capture-'+j.id+'.json"');return json(res,j);}
    if(parts[3]==='bundle'){
     res.writeHead(200,{'content-type':'application/json; charset=utf-8','content-disposition':'attachment; filename="evidence-'+j.id+'.json"'});res.write('{"job":'+JSON.stringify(j)+',"traces":[');
     for(let i=0;i<j.actions.length;i++){if(i)res.write(',');const a=j.actions[i];try{if(!idPattern.test(a.id))throw Error('ID inválido');const f=await evidence(j.id,path.join('traces',a.id+'.json'));res.write(JSON.stringify(await readJson(f)));}catch(e){res.write(JSON.stringify({actionId:a.id,error:'Traza no disponible'}));}}
     return res.end(']}');
    }
   }
   const staticFiles={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8']};
   const f=staticFiles[u.pathname];if(!f)return json(res,{error:'Ruta no encontrada'},404);res.writeHead(200,{'content-type':f[1]});res.end(await fs.readFile(path.join(publicDir,f[0])));
  }catch(e){if(res.headersSent)res.destroy();else json(res,{error:e.message},400);}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
 async function close(){if(closing)return;closing=true;for(const a of analysisAgents)a.close();if(active){active.controller.abort();active.agent.close();await active.done;}if(mcp)await mcp.close();await new Promise(resolve=>server.close(resolve));store.close();await release();}
 return {server,close,url:'http://127.0.0.1:'+server.address().port,root};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const app=await createDashboard({root:process.env.FUZZER_UI_ROOT,port:Number(process.env.FUZZER_UI_PORT||8788)});
 console.log('Fuzzer Local: '+app.url);for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>app.close().then(()=>process.exit(0)));
}
