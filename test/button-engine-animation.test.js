import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{compareSamples}=require('../vendor/button-browser/stability.cjs'),{BrowserController}=require('../vendor/button-browser/browser.cjs');
const candidate={source:'pixi',targetKey:'engine:spin',label:'spinBtn',kind:'button',actionable:true,bbox:{x:10,y:10,width:40,height:40},clickPoint:{x:30,y:30}};
async function samples(source='pixi'){return Promise.all(['red','green','blue'].map(async color=>({complete:true,timestamp:new Date().toISOString(),url:'https://demo.test/',epoch:1,viewport:{width:100,height:100},png:await sharp({create:{width:100,height:100,channels:3,background:color}}).png().toBuffer(),candidates:[{...candidate,source}]})));}
test('Playngo engine animation policy accepts texture changes but still rejects moved or disabled objects',async()=>{
 const s=await samples();assert.equal((await compareSamples(s)).stable,false);assert.equal((await compareSamples(s,{allowAnimatedControls:true})).stable,true);
 s[2].candidates[0]={...candidate,bbox:{...candidate.bbox,x:30}};assert.equal((await compareSamples(s,{allowAnimatedControls:true})).stable,false);
 const d=await samples();d[2].candidates[0].actionable=false;assert.equal((await compareSamples(d,{allowAnimatedControls:true})).stable,false);
 assert.equal((await compareSamples(await samples('dom'),{allowAnimatedControls:true})).stable,true);assert.equal((await compareSamples(await samples('vision'),{allowAnimatedControls:true})).stable,false);
});
test('animated engine clicks recheck the exact live object before input; moved/missing/disabled targets reject',async()=>{
 for(const change of ['same','moved','missing','disabled']){
  const c=new BrowserController({allowAnimatedControls:true});let clicks=0,checks=0;
  const page={viewportSize:()=>({width:100,height:100}),mouse:{click:async()=>{clicks++;}}};
  c.verifiedTarget=()=>({snapshot:{viewport:{width:100,height:100}},button:{id:'b1',...candidate},candidate});c.isSampleCurrent=()=>true;c.invalidate=async()=>{};
  c.collectVerificationSample=async()=>{checks++;return {complete:true,candidates:change==='missing'?[]:[{...candidate,...(change==='moved'?{bbox:{...candidate.bbox,x:40}}:{}),...(change==='disabled'?{actionable:false}:{})}]};};
  if(change==='same')await c.clickTarget({id:'b1'},page);else await assert.rejects(()=>c.clickTarget({id:'b1'},page),/motor|engine/i);
  assert.equal(clicks,change==='same'?1:0);assert.equal(checks,1);
 }
});
