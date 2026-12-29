// Inspect the same controller in isolated demo contexts. Read-only except verified intro Continue.
import fs from 'node:fs/promises';import path from 'node:path';import {createRequire} from 'node:module';import {chromium} from 'playwright';import {foregroundArgs} from '../runner/foreground.js';
const require=createRequire(import.meta.url),{BrowserController}=require('../vendor/button-browser/browser.cjs'),{installProbe}=require('../vendor/button-browser/dom-probe.cjs');
const root=path.resolve(process.argv[2]||'work/control-family-diagnostics');await fs.mkdir(root,{recursive:true});const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:foregroundArgs});
try{await Promise.all((process.argv[3]||'bookofdead,towerruntreasuresteps').split(',').map(async gid=>{
 const context=await browser.newContext({viewport:{width:1280,height:720}});await context.addInitScript(installProbe);const page=await context.newPage(),c=new BrowserController({artifactDir:path.join(root,gid),allowAnimatedControls:true});c.browser=browser;c.context=context;c.adoptPage(page);const report={game:gid};
 try{
  await page.goto('https://released.playngonetwork.com/casino/ContainerLauncher?pid=2&gid='+gid+'&practice=1&lang=en_GB&channel=desktop&demo=2',{waitUntil:'domcontentloaded'});await page.waitForTimeout(30000);
  let intro=await c.verify();report.intro={stability:intro.stability,buttons:intro.buttons};
  if(intro.stability.status!=='stable'){await page.waitForTimeout(15000);intro=await c.verify();report.introRetry={stability:intro.stability,buttons:intro.buttons};}
  const next=intro.buttons.find(b=>b.label==='continueBtn');if(next){await c.execute({action:'click',id:next.id,observationId:intro.observationId});await page.waitForTimeout(30000);}
  const sample=await c.collectVerificationSample(page);report.candidates=[];
  for(const b of sample.candidates){const {_target,...data}=b;if(_target?.type==='dom')data.dom=await _target.frame.evaluate(key=>{const e=globalThis.__buttonBrowserProbe.targets.get(key);const describe=x=>x?{tag:x.tagName,attributes:Object.fromEntries([...x.attributes].map(a=>[a.name,a.value.slice(0,200)])),text:x.textContent?.slice(0,80),ownProperties:Object.getOwnPropertyNames(x).slice(0,25)}:null;return {element:describe(e),parent:describe(e?.parentElement)};},_target.key);report.candidates.push(data);}
  report.warnings=sample.warnings;await fs.writeFile(path.join(root,gid+'-full.png'),sample.png);
 }catch(e){report.error=e.message;}finally{await fs.writeFile(path.join(root,gid+'.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({game:gid,intro:report.intro?.stability,retry:report.introRetry?.stability,candidates:report.candidates?.length,error:report.error}));await context.close();}
 }));}finally{await browser.close();}
