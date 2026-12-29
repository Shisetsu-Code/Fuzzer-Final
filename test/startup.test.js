import test from 'node:test';import assert from 'node:assert/strict';import {introControl,prepareDemoStartup} from '../coordinator/startup.mjs';
const c={id:'intro',path:'Root/IntroScreen/PlayButtonIntro',category:'continue',x:.5,y:.4};const empty={or(){return this;},async count(){return 0;}};
test('other providers pass startup to visual interpretation without Pragmatic inspection or a loading loop',async()=>{
 const page={getByRole:()=>empty,frames:()=>[],mouse:{click:async()=>assert.fail('No wager from startup')}};
 const r=await prepareDemoStartup(page,{provider:'rubyplay',inspectGame:async()=>assert.fail('No Pragmatic runtime inspection'),budgetMs:10000});
 assert.equal(r.ready,false);assert.match(r.reason,/visual/i);assert.equal(r.actions.length,0);
});
test('startup only selects initial intro controls, never spins, buys, or bonus continuation',()=>{assert.equal(introControl({state:'INTRO',controls:[c]}),c);for(const state of ['BASE','BONUS','UNKNOWN'])assert.equal(introControl({state,controls:[c]}),null);assert.equal(introControl({state:'INTRO',controls:[{...c,path:'FreeSpins/Start/ButtonContinue'}]}),null);assert.equal(introControl({state:'INTRO',controls:[{...c,category:'spin'}]}),null);});
test('known intro reaches base without invoking a model or starting a bonus',async()=>{let state={state:'INTRO',controls:[c]},clicks=[];const page={getByRole:()=>empty,frames:()=>[],mouse:{async click(x,y){clicks.push([x,y]);state={state:'BASE',phase:'idle',controls:[{category:'spin'}]};}}};const r=await prepareDemoStartup(page,{inspectGame:async()=>state,pollMs:1,budgetMs:100,settleMs:0});assert.equal(r.ready,true);assert.deepEqual(clicks,[[640,288]]);assert.equal(r.actions.length,1);});
test('unknown startup falls back once instead of looping clicks',async()=>{let clicks=0;const page={getByRole:()=>empty,frames:()=>[],mouse:{click:async()=>clicks++}};const r=await prepareDemoStartup(page,{inspectGame:async()=>({state:'UNKNOWN'}),budgetMs:10,pollMs:1});assert.equal(r.ready,false);assert.equal(clicks,0);});

test('base without loaded game controls is not declared ready',async()=>{const page={getByRole:()=>empty,frames:()=>[],mouse:{click:async()=>assert.fail('No click expected')}};const r=await prepareDemoStartup(page,{inspectGame:async()=>({state:'BASE',phase:'idle',controls:[]}),budgetMs:10,pollMs:1,settleMs:0});assert.equal(r.ready,false);});
