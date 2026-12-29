import test from 'node:test';
import assert from 'node:assert/strict';
import {ButtonDetector} from '../coordinator/button-detector.mjs';
const control=(id,label,category,x=.5,y=.5)=>({id,label,category,x,y,path:id,source:'runtime',rect:{x:.4,y:.4,w:.2,h:.2},frameRect:{x:0,y:0,width:1280,height:720}});
test('detector excludes host navigation and separates known irrelevant controls',()=>{
 const d=new ButtonDetector();d.update({state:'UNKNOWN',phase:'unknown',frameUrl:'https://www.pragmaticplay.com/en/games/test/',controls:[{...control('home','Home','other'),source:'dom'}]});assert.equal(d.brief().available,false);assert.equal(d.brief().targets.length,0);
 d.update({state:'BASE',phase:'idle',controls:[control('spin','Spin','spin'),control('help','Help','ignore')]});assert.deepEqual(d.brief().targets.map(c=>c.role),['spin']);assert.equal(d.brief().ignored.length,1);assert.equal(d.resolve('1').x,640);assert.throws(()=>d.resolve('2'),/current detected/);
});
test('tried is scoped to the exact screen and never removes reusable gameplay controls',()=>{
 const d=new ButtonDetector(),base={state:'BASE',phase:'idle',controls:[control('spin','Spin','spin')]};d.update(base);d.record(d.resolve('1'));d.update(base);assert.equal(d.brief().targets[0].tried,1);
 d.update({state:'BONUS',phase:'choice',controls:[control('spin','Continue bonus','spin')]});assert.equal(d.brief().targets[0].tried,0);assert.equal(d.brief().targets.length,1);d.update(base);assert.equal(d.brief().targets[0].tried,1);
});
test('cancel remains available and an empty automatic-bonus screen is not completion',()=>{
 const d=new ButtonDetector();d.update({state:'CONFIRM',phase:'awaiting_confirmation',controls:[control('ButtonNo','Cancel','ignore')]});assert.equal(d.brief().targets[0].role,'close');d.update({state:'BONUS',phase:'active',frameUrl:'https://demogamesfree.pragmaticplay.net/game',controls:[]});assert.equal(d.brief().available,true);assert.equal(d.brief().targets.length,0);assert.match(d.brief().note,/do not prove/);
});
test('only a confirmed base normal spin satisfies normal, never a bonus, purchase or late response',()=>{
 const d=new ButtonDetector(),event={actionId:'a',stage:'response',url:'https://demo/gameService',request:{body:{encoding:'utf8',data:'action=doSpin&bl=0'}},response:{status:200,body:{encoding:'utf8',data:'balance=99,998'}}};
 d.outcome({events:[event]},'b',{category:'spin',state:'BASE',phase:'idle'});assert.equal(d.normalConfirmed,false);
 d.outcome({events:[event]},'a',{category:'spin',state:'BONUS',phase:'active'});assert.equal(d.normalConfirmed,false);
 d.outcome({events:[{...event,request:{body:{encoding:'utf8',data:'action=doSpin&bl=0&pur=0'}}}]},'a',{category:'buy',state:'BASE',phase:'idle'});assert.equal(d.normalConfirmed,false);assert.deepEqual([...d.purchases],['0']);
 d.outcome({events:[event]},'a',{category:'spin',state:'BASE',phase:'idle'});assert.equal(d.normalConfirmed,true);
});

test('presentation and speed controls are ignored by their paths, not by generic collider labels',async()=>{const {category}=await import('../runner/adapter.js');assert.equal(category({path:'GUI/TopBar/Information/MoneyAndCoinsSwitcher',label:'DynamicCollider'}),'ignore');assert.equal(category({path:'GUI/BottomBar/Elements/GameSpeed/Normal',label:'CombinedLeft1'}),'ignore');assert.notEqual(category({path:'Game/Bonus/Choice',label:'DynamicCollider'}),'ignore');});
test('transient controls are discarded until the same screen remains stable',async()=>{
 let time=0,reads=0;const base={state:'BASE',phase:'idle',controls:[control('spin','Spin','spin')]},flash={state:'BUY_MENU',phase:'unknown',controls:[control('buy','Temporary Buy','buy')]};
 const d=new ButtonDetector({reader:async()=>++reads===1?flash:base,settleMs:600,pollMs:100,maxWaitMs:1500,now:()=>time,sleep:async ms=>{time+=ms;}});
 await d.observe({});assert.ok(time>=700);assert.equal(d.brief().stable,true);assert.deepEqual(d.brief().targets.map(c=>c.label),['Spin']);assert.ok(!d.brief().targets.some(c=>c.label==='Temporary Buy'));
});
test('a transition that never stabilizes exposes no clickable IDs after the deadline',async()=>{
 let time=0,reads=0;const d=new ButtonDetector({reader:async()=>({state:'BASE',phase:'idle',controls:[control('b'+reads++,'Moving','buy')]}),settleMs:600,pollMs:100,maxWaitMs:1000,now:()=>time,sleep:async ms=>{time+=ms;}});
 await d.observe({});assert.equal(time,1000);assert.equal(d.brief().stable,false);assert.equal(d.brief().targets.length,0);assert.deepEqual(d.marks(),[]);assert.throws(()=>d.resolve('1'),/current detected/);
});
test('stabilization respects cancellation',async()=>{
 const controller=new AbortController(),d=new ButtonDetector({reader:async()=>({state:'UNKNOWN',controls:[]}),settleMs:800});controller.abort();await assert.rejects(d.observe({},{signal:controller.signal}),/abort/i);
});

test('irrelevant balance-display resizing does not erase attempted gameplay targets',()=>{const d=new ButtonDetector(),spin=control('spin','Spin','spin'),money=control('money','Balance','ignore');const base={state:'BASE',phase:'idle',controls:[spin,money]};d.update(base);d.record(d.resolve('1'));d.update({...base,controls:[spin,{...money,x:.3,rect:{x:.2,y:.4,w:.35,h:.2}}]});assert.equal(d.brief().targets[0].tried,1);});
test('discovered mode variants persist when their panel closes; selection alone does not complete them',()=>{
 const d=new ButtonDetector(),a={...control('a','Ante / $3','ante'),path:'UI/AnteBet/WindowOptions/content/Options/Level1/content/ColliderHolder/Collider'},b={...control('b','Super Spin 1 / $40','ante'),path:'UI/AnteBet/WindowOptions/content/Options/Level2/content/ColliderHolder/Collider'};
 d.update({state:'BASE',phase:'idle',controls:[a,b]});assert.equal(d.pendingOptions().length,2);d.record(d.resolve('1'));assert.equal(d.pendingOptions().length,2);
 d.update({state:'BASE',phase:'idle',controls:[control('spin','Spin','spin')]});assert.equal(d.pendingOptions().length,2);
 const event={actionId:'a',stage:'response',url:'https://demo/gameService',request:{body:{encoding:'utf8',data:'action=doSpin&bl=1'}},response:{status:200,body:{encoding:'utf8',data:'balance=99997'}}};
 d.outcome({events:[event]},'a',{category:'spin',state:'BASE',phase:'idle'});assert.deepEqual(d.pendingOptions().map(c=>c.label),['Super Spin 1 / $40']);assert.equal(d.brief().objectives.observedOptionReceipts[0].label,'Ante / $3');
});

test('detection, clicks and receipts never change the model-owned exploration guide',()=>{const d=new ButtonDetector();d.bfs.apply([{id:'normal',kind:'normal',label:'Normal spin',parent:null,status:'done'},{id:'buy',kind:'purchase',label:'Feature',parent:null,status:'active'}]);const before=d.bfs.snapshot();d.update({state:'BASE',phase:'idle',controls:[control('RebuyWindow/Buy','Rebuy $100','buy')]});d.record(d.resolve('1'),'r');d.outcome({events:[{actionId:'r',stage:'response',url:'https://demo/gameService',request:{body:{data:'action=doSpin&pur=0'}},response:{status:200,body:{data:'balance=99900&fsend_total=1'}}}]},'r',{category:'buy',state:'BASE',phase:'idle'});assert.deepEqual(d.bfs.snapshot(),before);assert.equal(d.brief().objectives.evidenceOnly,true);assert.equal(d.brief().objectives.pendingOptions,undefined);assert.doesNotThrow(()=>d.record({x:640,y:360},'another-command'));});

test('a purchase modal blocker is not another buy button and never gets a screen-sized mark',()=>{const d=new ButtonDetector();const blocker={...control('block','BUY FREE SPINS / $200','buy'),path:'GameRoot/FeaturePurchase/FSPurchaseWindow/content/Blocker',rect:{x:0,y:0,w:1,h:1}};d.update({state:'CONFIRM',phase:'awaiting_confirmation',controls:[control('yes','Yes','confirm'),control('no','No','close'),blocker]});assert.deepEqual(d.brief().targets.map(c=>c.role),['confirm','close']);assert.equal(d.current.excludedControls[0].reason,'modal-blocker');assert.equal(d.marks().length,2);assert.throws(()=>d.resolve('3'),/current detected/);});
test('a genuine tap-anywhere continuation remains usable but gets a compact surface marker',()=>{const d=new ButtonDetector();const c={...control('continue','Tap anywhere to continue','continue'),path:'GameRoot/FSStartWindow/CloseButton',rect:{x:0,y:0,w:1,h:1}};d.update({state:'BONUS',phase:'awaiting_start',controls:[c]});assert.equal(d.brief().targets.length,1);assert.equal(d.brief().targets[0].surface,true);assert.equal(d.resolve('1').x,640);assert.ok(d.marks()[0].rect.w<.1);assert.ok(d.marks()[0].rect.h<.1);});
