import fs from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(process.argv[2]);
const read=async f=>JSON.parse(await fs.readFile(f,'utf8'));
const lines=async f=>(await fs.readFile(f,'utf8')).trim().split('\n').filter(Boolean).map(s=>JSON.parse(s));
const report={createdAt:new Date().toISOString(),root,arms:[],limitations:['Three games per arm is a pilot, not a statistically reliable general comparison.','Game outcomes are random; bonuses and time can differ even with identical settings.','Native system prompts and context management differ.','Model completion is audited against local receipts and screenshots, not accepted as independent verification.','Token totals cover these measured agent processes, not the coordinating desktop conversation.']};
for(const arm of ['pi','codex']){
 const dir=path.join(root,arm);let result;try{result=await read(path.join(dir,'result.json'));}catch{continue;}
 const events=await lines(path.join(dir,'events.jsonl')).catch(()=>[]),progress=await read(path.join(dir,'browser','progress.json')).catch(()=>({results:[],actions:[]}));
 let usage=result.usage,nativeCalls=[];
 if(arm==='codex'){
  const walk=async dir=>(await Promise.all((await fs.readdir(dir,{withFileTypes:true})).map(async d=>d.isDirectory()?walk(path.join(dir,d.name)):[path.join(dir,d.name)]))).flat();
  const files=await walk(path.join(dir,'home','sessions')).catch(()=>[]);let previous={input_tokens:0,cached_input_tokens:0,output_tokens:0};
  for(const file of files.filter(f=>f.endsWith('.jsonl')))for(const e of await lines(file)){
   const u=e.payload?.type==='token_count'?e.payload.info?.total_token_usage:null;if(!u||u.input_tokens===previous.input_tokens&&u.output_tokens===previous.output_tokens)continue;
   nativeCalls.push({at:e.timestamp,input:u.input_tokens-previous.input_tokens,cachedInput:u.cached_input_tokens-previous.cached_input_tokens,output:u.output_tokens-previous.output_tokens});previous=u;
  }
  if(!usage&&nativeCalls.length)usage=previous;
 }
 if(arm==='pi')usage=events.filter(e=>e.type==='message_end'&&e.message?.role==='assistant'&&e.message.usage).reduce((s,e)=>{const u=e.message.usage;return {input:s.input+(u.input||0)+(u.cacheRead||0)+(u.cacheWrite||0),cachedInput:s.cachedInput+(u.cacheRead||0),output:s.output+(u.output||0)};},{input:0,cachedInput:0,output:0});
 else if(usage)usage={input:usage.input_tokens,cachedInput:usage.cached_input_tokens||0,output:usage.output_tokens};
 if(usage){usage.newInput=usage.input-usage.cachedInput;usage.total=usage.input+usage.output;}
 const games=[];
 for(const g of progress.results){
  const dir=path.join(root,arm,'browser',g.id),traces=(await fs.readdir(dir)).filter(f=>f.endsWith('-trace.json')).sort(),requests=[],responses=[],endpoints=new Set();let dropped=0,unavailableBodies=0;
  for(const f of traces){const trace=await read(path.join(dir,f));dropped+=trace.dropped||0;for(const e of trace.events||[]){if(e.url){const u=new URL(e.url);endpoints.add((e.transport||'http')+' '+u.origin+u.pathname);}for(const b of [e.request?.body,e.response?.body,e.payload])if(b&&(b.unavailable||b.omitted||b.truncated))unavailableBodies++;
    if(e.transport!=='http'||!e.url?.includes('gameService')||!e.request?.body)continue;
    const b=e.request.body,p=new URLSearchParams(Buffer.from(b.data,b.encoding==='base64'?'base64':'utf8').toString());if(p.get('action')!=='doSpin')continue;
    const item={at:e.at,actionId:e.actionId,purchase:p.has('pur')&&p.get('pur')!=='-1'?p.get('pur'):null,anteFlag:p.get('bl'),coin:p.get('c'),lines:p.get('l'),requestIndex:p.get('index'),httpStatus:e.response?.status??null};
    if(e.stage==='request')requests.push(item);else if(e.stage==='response')responses.push(item);
  }}
  const files=(await fs.readdir(dir)).filter(f=>/^\d+\.jpg$/.test(f)).sort();
  games.push({id:g.id,modelReport:g.report,coverage:g.coverage,durationSeconds:(Date.parse(g.endedAt)-Date.parse(g.startedAt))/1000,clicks:progress.actions.filter(a=>a.game===g.id).length,spinRequests:requests,spinResponses:responses,purchaseRequests:requests.filter(r=>r.purchase!==null).length,stakeParameterSets:[...new Set(requests.map(r=>JSON.stringify({coin:r.coin,lines:r.lines})))],uniqueEndpoints:endpoints.size,dropped,unavailableBodies,lastScreenshot:files.length?path.join(dir,files.at(-1)):null,audit:'pending visual review'});
 }
 report.arms.push({arm,startedAt:result.startedAt,endedAt:result.endedAt??null,durationSeconds:result.endedAt?(Date.parse(result.endedAt)-Date.parse(result.startedAt))/1000:null,sessionId:result.threadId||result.session?.sessionId,usage,modelCalls:arm==='pi'?events.filter(e=>e.type==='message_end'&&e.message?.role==='assistant'&&e.message.usage).length:nativeCalls.length,errors:result.errors,operatorGameplayInterventions:0,modelReportedComplete:games.filter(g=>g.modelReport.status==='complete').length,unfinishedCurrent:progress.current??null,games});
}
const previous=await read(path.join(root,'comparison.json')).catch(()=>null);
if(previous){
 for(const arm of report.arms){const prior=previous.arms?.find(a=>a.arm===arm.arm);for(const game of arm.games){const p=prior?.games.find(g=>g.id===game.id);if(p?.audit&&typeof p.audit==='object'){game.audit=p.audit;game.gameplayBodyIssues=p.gameplayBodyIssues;}}if(arm.games.every(g=>typeof g.audit==='object'))arm.auditedComplete=arm.games.filter(g=>g.audit.status==='passed').length;}
 for(const key of ['preparation','postBenchmarkChanges','nextRunGuidance'])if(previous[key])report[key]=previous[key];
 if(report.preparation){report.fullMeasuredUsage=report.arms.reduce((s,a)=>({input:s.input+(a.usage?.input||0),cachedInput:s.cachedInput+(a.usage?.cachedInput||0),output:s.output+(a.usage?.output||0)}),{input:report.preparation.input,cachedInput:report.preparation.cachedInput,output:report.preparation.output});report.fullMeasuredUsage.newInput=report.fullMeasuredUsage.input-report.fullMeasuredUsage.cachedInput;report.fullMeasuredUsage.total=report.fullMeasuredUsage.input+report.fullMeasuredUsage.output;}
}
await fs.writeFile(path.join(root,'comparison.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report.arms.map(a=>({arm:a.arm,endedAt:a.endedAt,usage:a.usage,complete:a.modelReportedComplete,current:a.unfinishedCurrent,games:a.games.map(g=>({id:g.id,clicks:g.clicks,spinRequests:g.spinRequests.length,purchases:g.purchaseRequests,stakeSets:g.stakeParameterSets.length}))})),null,2));
