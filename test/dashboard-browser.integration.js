import {chromium} from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const url=process.env.FUZZER_UI_URL||'http://127.0.0.1:8788',root=path.resolve('work/dashboard-verify');await fs.mkdir(root,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'});
const page=await browser.newPage({viewport:{width:1440,height:1100}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
const state=()=>page.evaluate(async()=>fetch('/api/state').then(r=>r.json()));
const post=(route,body)=>page.evaluate(async({route,body})=>{const s=await fetch('/api/state').then(r=>r.json());const r=await fetch(route,{method:'POST',headers:{'content-type':'application/json','x-fuzzer-token':s.token},body:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw Error(j.error);return j;},{route,body});
let jobId;
async function until(check,timeout=90000){const deadline=Date.now()+timeout;while(Date.now()<deadline){if(await check())return;await new Promise(r=>setTimeout(r,700));}throw Error('Timed out waiting for the demo state');}
try{
 await page.addInitScript(()=>localStorage.setItem('fuzzer-draft',JSON.stringify({links:'',normalSpins:9,anteSpins:0,buyAll:false,workers:1,speed:1,engine:'pi',reasoning:'low'})));
 await page.goto(url);await page.locator('#connection.connected').waitFor();
 assert.equal(await page.locator('#normal,#ante,#buys').count(),0);assert.ok(await page.getByText('Detección automática por juego').isVisible());
 await page.locator('#example').click();assert.match(await page.locator('#links').inputValue(),/gates-of-olympus/);
 await page.locator('#links').fill('https://example.com/casino');await page.locator('#start').click();await page.waitForFunction(()=>document.querySelector('#form-status').classList.contains('error'));assert.match(await page.locator('#form-status').innerText(),/demos públicas/);
 const initial=await state(),archived=initial.jobs.find(j=>j.status==='completed'&&j.endpoints>0&&j.result?.[0]?.normalSpins>0);assert.ok(archived,'Needs an archived capture from the existing local run');
 await page.locator('.job').nth(initial.jobs.findIndex(j=>j.id===archived.id)).click();await page.locator('#detail').waitFor({state:'visible'});
 await page.getByRole('tab',{name:'Red y payloads'}).click();await page.waitForFunction(()=>document.querySelectorAll('#endpoint-rows tr').length>1);await page.locator('#endpoint-rows button').first().click();await page.waitForFunction(()=>document.querySelectorAll('#trace-events button').length>0);assert.match(await page.locator('#payload').innerText(),/request|response|transport/);
 await page.getByRole('tab',{name:'Mapa de controles'}).click();assert.ok(await page.locator('#control-rows tr').count()>0);
 await page.getByRole('tab',{name:'Captura',exact:true}).click();await page.locator('#screenshot').waitFor({state:'visible'});await page.locator('#example').click();await page.locator('#links').fill('https://www.pragmaticplay.com/en/games/gates-of-olympus/');await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(root,'desktop.png'),fullPage:true});
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(root,'mobile.png'),fullPage:true});const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1);assert.equal(overflow,false,'Mobile layout must not overflow');await page.setViewportSize({width:1440,height:1100});
 const prepared=await post('/api/prepare',{links:'https://www.pragmaticplay.com/en/games/gates-of-olympus/',workers:1,normalSpins:0,anteSpins:0,buyAll:false,speed:1});jobId=prepared.jobs[0].id;
 const read=()=>page.evaluate(async id=>fetch('/api/jobs/'+id).then(r=>r.json()),jobId);let j;
 await until(async()=>{const j=await read();return j.status==='ready'&&!!j.observation;});j=await read();const generation=j.observation.sessionGeneration||0;
 assert.equal(j.operation_started,null);assert.equal(j.observation.progress.normalSpins,0);assert.equal(j.spec.normalSpins,1);assert.equal(j.spec.anteSpins,1);assert.equal(j.spec.buyAll,true);
 await post('/api/jobs/'+jobId+'/action',{kind:'restart',commandId:'dashboard-verify-restart'});
 await until(async()=>{const j=await read();return j.status==='ready'&&(j.observation?.sessionGeneration||0)>generation;});
 j=await read();assert.equal(j.operation_started,null);assert.equal(j.observation.progress.normalSpins,0);
 await post('/api/jobs/'+jobId+'/action',{kind:'stop',commandId:'dashboard-verify-stop'});
 await until(async()=>['error','completed'].includes((await read()).status),30000);
 const final=await state();assert.equal(final.tokens.calls,initial.tokens.calls);assert.deepEqual(errors,[]);
 const result={passed:true,archivedPayloadsVisible:true,mobileOverflow:false,preparedJobId:jobId,restartVerified:true,discoveryMode:true,quantityInputsRemoved:true,normalSpins:0,modelCalls:final.tokens.calls-initial.tokens.calls,browserErrors:errors};await fs.writeFile(path.join(root,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{
 if(jobId)await post('/api/jobs/'+jobId+'/action',{kind:'stop',commandId:'dashboard-verify-final-stop'}).catch(()=>{});
 await browser.close();
}
