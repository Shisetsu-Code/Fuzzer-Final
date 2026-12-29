import test from 'node:test';
import assert from 'node:assert/strict';
import {openDemoPage,captureAfterNavigation,compactButtonObservation,localVisualAction,assertRestartSafe,ManualBrowserSession,cropObservationRegion} from '../runner/local-buttons.mjs';
test('a requested UI region returns only that crop, in viewport CSS pixels',async()=>{
 const sharp=(await import('sharp')).default,png=await sharp({create:{width:320,height:180,channels:3,background:'white'}}).png().toBuffer();
 const crop=await cropObservationRegion(png,{width:320,height:180},{x:10,y:20,width:40,height:30});
 const m=await sharp(crop).metadata();assert.equal(m.width,40);assert.equal(m.height,30);
 await assert.rejects(()=>cropObservationRegion(png,{width:320,height:180},{x:300,y:20,width:40,height:30}),/region/i);
});
test('manual sessions update the authoritative job rather than overwriting it with the claim projection',()=>{
 const job={id:'j',spec:{},actions:[{id:'already-recorded'}],evidence:{existing:{}}},claim={id:'j',spec:{}};
 const session=new ManualBrowserSession({cloud:{getJob:()=>job},job:claim,game:{id:'g'}});
 assert.equal(session.job,job);assert.equal(session.job.actions.length,1);
});
test('compact observations retain labels, points and guards without full geometry or images',()=>{
 const value=compactButtonObservation({id:'o',viewport:{width:1280,height:720},buttons:[{id:'b1',label:'Spin',source:'pixi',actionable:true,bbox:{x:1,y:2,width:3,height:4},clickPoint:{x:500,y:600},cropKey:'crop'}],fixedButtons:[{id:'f1',name:'Giro',available:true}],stability:{status:'stable'},imageKey:'full',secret:'do not send'});
 assert.equal(value.buttons[0].id,'b1');assert.equal(value.buttons[0].x,500);assert.equal(value.buttons[0].label,'Spin');assert.equal(value.fixedButtons[0].id,'f1');assert.equal(value.secret,undefined);assert.equal(value.buttons[0].bbox,undefined);
});
test('ID clicks require current observation, fixed IDs use current context, coordinate mode remains compatible',()=>{
 assert.throws(()=>localVisualAction({kind:'click',commandId:'c',targetId:'b1'},{id:'o'}),/observationId/);
 const a=localVisualAction({kind:'click',commandId:'c',targetId:'b1',observationId:'o'},{id:'o'});assert.equal(a.targetId,'b1');
 assert.equal(localVisualAction({kind:'click',commandId:'f',targetId:'f1'},{id:'o'}).observationId,'o');
 assert.throws(()=>localVisualAction({kind:'click',commandId:'x',targetId:'bad',observationId:'o'},{id:'o'}));
 assert.equal(localVisualAction({kind:'click',commandId:'p',observationId:'o',category:'spin',x:.5,y:.5},{id:'o'}).x,.5);
});
test('manual restart never silently discards an unresolved operator action',()=>{
 assert.throws(()=>assertRestartSafe(true,false),/unresolved/i);assert.doesNotThrow(()=>assertRestartSafe(true,true));assert.doesNotThrow(()=>assertRestartSafe(false,false));
});

test('capture retries only transient navigation reads, never actions or arbitrary failures',async()=>{
 let reads=0,pauses=0;const capture=async()=>{if(++reads<3)throw Object.assign(Error('navigation'),{code:'CAPTURE_CONTEXT_CHANGED'});return {id:'fresh'};};
 assert.deepEqual(await captureAfterNavigation(capture,async()=>{pauses++;}),{id:'fresh'});assert.equal(reads,3);assert.equal(pauses,2);
 reads=0;await assert.rejects(()=>captureAfterNavigation(async()=>{reads++;throw Error('disk failure');},async()=>{}),/disk failure/);assert.equal(reads,1);
 reads=0;await assert.rejects(()=>captureAfterNavigation(async()=>{reads++;throw Object.assign(Error('navigation'),{code:'CAPTURE_CONTEXT_CHANGED'});},async()=>{}),/navigation/);assert.equal(reads,3);
});

test('ELK catalog resolves its verified demo locally without exposing launcher tokens in the job URL',async()=>{
 const visited=[],launch='https://gamelauncher-stage.contentmedia.eu/1.0/game/?gameid=555&operatorid=44&mode=demo&token=public-demo-marker';
 const page={goto:async url=>{visited.push(url);},locator:()=>({first:()=>({getAttribute:async()=>launch})})};
 await openDemoPage(page,'https://www.elk-studios.com/games/fixture/');assert.deepEqual(visited,['https://www.elk-studios.com/games/fixture/',launch]);
 await assert.rejects(()=>openDemoPage({...page,locator:()=>({first:()=>({getAttribute:async()=>launch.replace('mode=demo','mode=real')})})},'https://www.elk-studios.com/games/fixture/'),/demo|Unsupported/i);
});
