import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import {setTimeout as sleep} from 'node:timers/promises';
import {chromium} from 'playwright';
import {Recorder,summarizeTrace} from './recorder.js';
import {foregroundArgs,keepPageActive} from './foreground.js';
import {prepareDemoStartup} from '../coordinator/startup.mjs';
import {visualImage} from '../coordinator/image.mjs';
import {addNetworkFeedback,feedbackBrief} from '../coordinator/browser-feedback.mjs';

// This MCP owns only its dedicated headless browser. It never attaches to desktop tabs.
const root=path.resolve(process.env.BROWSER_BENCH_ROOT||'work/native-browser-benchmark');
const manifest=JSON.parse(await fs.readFile(process.env.BROWSER_BENCH_MANIFEST,'utf8'));
await fs.mkdir(root,{recursive:true});
let browser,context,page,recorder,current,feedback,index=-1,sequence=0;
const results=[],actions=[];
const object=properties=>({type:'object',properties,additionalProperties:false});
const tools=[
 {name:'next_game',description:'Open the next assigned public demo in a fresh isolated browser. Known startup overlays are handled automatically. Returns a 768x432 screenshot and local evidence receipts.',inputSchema:object({})},
 {name:'click',description:'Click pixels in the latest supplied screenshot. Saves the coordinate map and network, waits at least 15 seconds, then returns the new screen. Never repeat an uncertain wager.',inputSchema:{...object({x:{type:'number'},y:{type:'number'},note:{type:'string'},pauseSeconds:{type:'number',minimum:15,maximum:120}}),required:['x','y','note']}},
 {name:'wait',description:'Wait during animation or automatic bonuses, then return the screen. Prefer 30 seconds for an automatic bonus.',inputSchema:object({seconds:{type:'number',minimum:15,maximum:120}})},
 {name:'detail',description:'Get the current screen at 960x540 when text is too small. Subsequent clicks use pixels of this image.',inputSchema:object({})},
 {name:'finish_game',description:'Save your result and close this game. Your report is retained separately from observed network evidence. Then call next_game.',inputSchema:{...object({status:{type:'string',enum:['complete','incomplete']},summary:{type:'string'},normalSpins:{type:'integer',minimum:0},anteSpins:{type:'integer',minimum:0},purchases:{type:'integer',minimum:0}}),required:['status','summary','normalSpins','anteSpins','purchases']}}
];
let imageSize={width:768,height:432};
async function save(){await fs.writeFile(path.join(root,'progress.json'),JSON.stringify({updatedAt:new Date().toISOString(),pid:process.pid,current:current?.id??null,index,results,actions},null,2));}
async function capture(width=768){
 const id=String(++sequence).padStart(4,'0'),dir=path.join(root,current.id);await fs.mkdir(dir,{recursive:true});
 const trace=await recorder.snapshot(id,{all:true});await fs.writeFile(path.join(dir,id+'-trace.json'),JSON.stringify(trace));
 await fs.writeFile(path.join(dir,id+'-endpoints.json'),JSON.stringify(summarizeTrace(trace)));
 addNetworkFeedback(feedback,trace);recorder.drain(trace);
 const png=path.join(dir,id+'.png'),jpg=path.join(dir,id+'.jpg');await page.screenshot({path:png});imageSize=await visualImage(png,jpg,width);
 const brief=feedbackBrief(feedback);if(brief.lastClick)brief.lastClick={note:brief.lastClick.note,pixels:brief.lastClick.pixels,status:brief.lastClick.status};
 await save();return {content:[{type:'text',text:JSON.stringify({game:current.id,image:{width:imageSize.width,height:imageSize.height},observations:brief,trace:{file:current.id+'/'+id+'-trace.json',dropped:trace.dropped,pendingBodies:trace.pendingBodies}})},{type:'image',mimeType:'image/jpeg',data:(await fs.readFile(jpg)).toString('base64')}]};
}
async function call(name,a){
 if(name==='next_game'){
  if(current)throw Error('Finish the current game before opening another.');
  if(index+1>=manifest.games.length)return {content:[{type:'text',text:'All assigned games have been processed. Return your final summary.'}]};
  current={...manifest.games[++index],startedAt:new Date().toISOString()};
  const u=new URL(current.url);if(u.protocol!=='https:'||u.hostname!=='www.pragmaticplay.com'||!u.pathname.startsWith('/en/games/'))throw Error('Only assigned official public demo pages are supported.');
  browser??=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',args:foregroundArgs});
  context=await browser.newContext({viewport:{width:1280,height:720}});page=await context.newPage();await keepPageActive(context,page);
  feedback={seen:new Set(),purchases:[],recentRequests:[],lastClick:null};recorder=new Recorder(page,{maxBytes:80000000,maxEvents:15000});
  await page.goto(current.url,{waitUntil:'domcontentloaded',timeout:60000});
  await sleep(15000);current.startup=await prepareDemoStartup(page);return capture();
 }
 if(!current)throw Error('Call next_game first.');
 if(name==='click'){
  if(![a.x,a.y].every(Number.isFinite)||a.x<0||a.y<0||a.x>=imageSize.width||a.y>=imageSize.height)throw Error('Coordinates must be inside the latest screenshot.');
  const point={x:a.x/imageSize.width*1280,y:a.y/imageSize.height*720};
  const action={game:current.id,at:new Date().toISOString(),note:a.note,pixels:{x:a.x,y:a.y,width:imageSize.width,height:imageSize.height},browser:point,normalized:{x:point.x/1280,y:point.y/720},status:'started'};
  actions.push(action);await save();recorder.actionId='click-'+actions.length;feedback.lastClick=action;
  // Persist started before sending the click; crashes leave an uncertain operation, never a success.
  try{await page.mouse.click(point.x,point.y);action.status='sent';}catch(e){action.status='uncertain';await save();throw e;}
  await sleep(Math.max(15,Math.min(120,a.pauseSeconds||15))*1000);return capture();
 }
 if(name==='wait'){await sleep(Math.max(15,Math.min(120,a.seconds||30))*1000);return capture();}
 if(name==='detail')return capture(960);
 if(name==='finish_game'){
  await capture();results.push({...current,endedAt:new Date().toISOString(),report:a,coverage:'model-reported',observations:feedbackBrief(feedback)});
  await context.close();current=null;await save();return {content:[{type:'text',text:JSON.stringify({saved:true,remaining:manifest.games.length-index-1})}]};
 }
 throw Error('Unknown tool');
}
const send=(id,result)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\n');
let queue=Promise.resolve();const handled=new Map();
for await(const line of readline.createInterface({input:process.stdin})){
 let r;try{r=JSON.parse(line);}catch{continue;}if(r.id===undefined)continue;
 if(r.method==='initialize'){send(r.id,{protocolVersion:r.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'isolated-demo-browser',version:'1.0.0'},instructions:'Isolated local public-demo browser. No desktop access. Screenshots are 768x432 or detail 960x540. Click in current image pixels. Tools wait after actions and save HTTP/WS payloads and coordinates locally. Completion is your report, not independently verified.'});continue;}
 if(r.method==='tools/list'){send(r.id,{tools});continue;}
 if(r.method==='ping'){send(r.id,{});continue;}
 queue=queue.then(async()=>{if(handled.has(r.id))return send(r.id,handled.get(r.id));let result;try{if(r.method!=='tools/call')throw Error('Unsupported method');result=await call(r.params.name,r.params.arguments||{});}catch(e){result={isError:true,content:[{type:'text',text:e.message}]};}handled.set(r.id,result);send(r.id,result);});
}
await queue;await browser?.close();
