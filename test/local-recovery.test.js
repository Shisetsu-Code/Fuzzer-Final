import test from 'node:test';
import assert from 'node:assert/strict';
import {GameSession} from '../runner/session.js';

function fixture(state={state:'BASE',phase:'idle',controls:[]}){
 const session=new GameSession({game:{id:'gates',url:'https://www.pragmaticplay.com/en/games/gates-of-olympus/'},job:{spec:{localRecovery:true,sessionIdleSeconds:300}},inspectGame:async()=>state});
 session.page={};session.context={close:async()=>{session.oldClosed=true;}};
 session.open=async()=>{session.newOpened=true;session.lastActivityAt=Date.now();};
 session.prepare=async()=>{session.preparationComplete=true;};
 session.lastActivityAt=Date.now()-301000;
 return session;
}

test('idle recovery creates a fresh context and preserves completed coverage',async()=>{
 const s=fixture();s.planner.normal=1;s.planner.ante=1;s.planner.anteOn=true;s.planner.bought.add('purchase');
 s.actions=[{networkActionObserved:true,outcome:'completed'}];
 assert.equal(await s.recoverSession('idle'),true);
 assert.equal(s.oldClosed,true);assert.equal(s.newOpened,true);assert.equal(s.sessionGeneration,1);
 assert.deepEqual(s.planner.summary(),{normalSpins:1,anteSpins:1,purchases:1,unavailable:[]});
 assert.equal(s.planner.anteOn,false);
 assert.equal(await s.recoverSession('still fresh'),false);
});

test('restart refuses pending or uncertain operations before closing any context',async()=>{
 for(const state of [{state:'BONUS',phase:'awaiting_start'},{state:'BASE',phase:'spinning'},{state:'CONFIRM',phase:'awaiting_confirmation'}]){
  const s=fixture(state);await assert.rejects(()=>s.recoverSession('manual',{force:true}),/still pending/);assert.equal(s.oldClosed,undefined);
 }
 for(const outcome of ['uncertain','vision','next']){
  const s=fixture();s.actions=[{networkActionObserved:true,outcome}];
  await assert.rejects(()=>s.recoverSession('manual',{force:true}),/unresolved/);assert.equal(s.oldClosed,undefined);
 }
 const s=fixture();s.pendingAuto={purpose:'normal'};
 await assert.rejects(()=>s.recoverSession('manual',{force:true}),/unresolved/);
});

test('expired direct demo session is reopened through a new public launch page',async()=>{
 const s=fixture();s.game.url='https://demogamesfree.pragmaticplay.net/gs2c/html5Game.do?gname=Gates%20of%20Olympus&mgckey=SESSION@expired';
 await s.recoverSession('expired');assert.equal(s.game.url,'https://www.pragmaticplay.com/en/games/gates-of-olympus/');
});

test('resume arriving during preparation is deferred until the new context is ready',async()=>{
 const s=fixture();s.job.spec.prepareOnly=true;
 const sent=[];let received=false;
 s.post=async(route,body)=>{sent.push({route,body});if(route==='/runner/command'&&!received){received=true;return {command:{kind:'resume',commandId:'activation'}};}return {command:null};};
 await s.checkStop();assert.equal(s.deferredCommands.length,1);
 assert.equal(sent.some(x=>x.route==='/runner/ack'),false);
 s.preparationComplete=true;s.lastActivityAt=Date.now();
 assert.equal(await s.waitPrepared(),'start');
 assert.equal(s.operationStarted,true);assert.equal(s.deferredCommands.length,0);
 assert.equal(sent.filter(x=>x.route==='/runner/ack'&&x.body.commandId==='activation').length,1);
});

test('stop during renewal propagates instead of parking a stopped session',async()=>{
 const s=fixture(),acks=[];
 s.recoverSession=async()=>{s.stopped=true;throw Error('stopped by operator');};
 s.post=async(route,body)=>acks.push({route,body});s.snapshot=async()=>assert.fail('must not park after stop');
 await assert.rejects(()=>s.restartCommand({commandId:'restart'}),/stopped by operator/);
 assert.equal(acks[0].body.error,'stopped by operator');
});

test('an idle input wait renews without needing another chat command',async()=>{
 const s=fixture(),controller=new AbortController();s.signal=controller.signal;
 s.snapshot=async()=>({});s.post=async()=>({command:null});let renewals=0;
 s.recoverSession=async reason=>{assert.equal(reason,'idle while awaiting input');renewals++;controller.abort();};
 await assert.rejects(()=>s.waitForInput('unknown-screen'),/shutting down/);assert.equal(renewals,1);
});
