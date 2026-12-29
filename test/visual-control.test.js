import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {VisualLedger,wagerKinds,restoreCoordinates,repeatedVisualClick} from '../coordinator/visual-state.mjs';
import {visualImage} from '../coordinator/image.mjs';
import {category} from '../runner/adapter.js';
import {assertNoStakeAdjustment} from '../runner/control-policy.js';
const assessment={scene:'base',ante:'absent',purchases:'absent',options:[],exhausted:true,balanceText:'100.00',betText:'1.00'};
const decision=(category,purpose,extra={})=>({kind:'click',category,purpose,label:'Spin',assessment,...extra});
const spin=kind=>({events:[{stage:'request',url:'https://demo/gameService',request:{body:{encoding:'utf8',data:'action=doSpin&'+(kind==='purchase'?'pur=0':kind==='ante'?'bl=1':'bl=0')}}}]});
const base={state:'BASE',phase:'idle'};
test('Bubble Up stake controls remain ignored inside Ante and purchase menus',()=>{
 for(const label of ['buy_bet_up','buy_bet_down','ante_bet_up','ante_bet_down','Increment','Decrement']){assert.equal(category({path:'/PurchaseWindow/BetButtons/BetUp/Collider',label}),'ignore');assert.throws(()=>assertNoStakeAdjustment({path:'',label}),/importe/);}
 assert.equal(category({path:'/FeaturePurchase/MainButton/ColliderBuy',label:'BUY FEATURE'}),'buy');
 assert.throws(()=>assertNoStakeAdjustment({x:.5,y:.5,label:'buy'},[{path:'/BetButtons/BetUp',x:.5,y:.5}]),/importe/);
});
test('normal-only completion requires network evidence and visual absence of optional features',()=>{
 const ledger=new VisualLedger();ledger.assess(assessment);const d=decision('spin','normal');ledger.intent(d);assert.match(ledger.check({kind:'complete',assessment}),/pendiente/);ledger.observe(spin('normal'),base,d);assert.equal(ledger.check({kind:'complete',assessment}),null);assert.match(ledger.check(d),/repetir/);ledger.assess({...assessment,ante:'unknown',purchases:'unknown'});assert.equal(ledger.buy,'absent');
});
test('purchase opener does not create a pending bet; all visually listed options must complete',()=>{
 const ledger=new VisualLedger();ledger.assess({...assessment,purchases:'present',options:['regular','super']});ledger.normalSpins=1;ledger.intent(decision('buy','navigation'));assert.equal(ledger.pending,null);
 for(const key of ['regular','super']){const d=decision('buy','purchase',{purchaseKey:key});ledger.intent(d);ledger.observe(spin('purchase'),base,d);if(key==='regular')assert.match(ledger.check({kind:'complete',assessment}),/Faltan/);}
 assert.equal(ledger.purchases,2);assert.equal(ledger.check({kind:'complete',assessment}),null);assert.match(ledger.check(decision('buy','purchase',{purchaseKey:'regular'})),/completada/);
});
test('wager decoding supports captured base64 HTTP and preserves Ante meaning',()=>{const t=spin('ante');t.events[0].request.body={encoding:'base64',data:Buffer.from('action=doSpin&bl=1').toString('base64')};assert.deepEqual(wagerKinds(t),['ante']);});
test('cropped thumbnails preserve source evidence and restore click coordinates',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'fuzzer-crop-'));try{const src=path.join(dir,'src.png');await sharp({create:{width:1280,height:720,channels:3,background:'red'}}).png().toFile(src);const before=await fs.readFile(src);const image=await visualImage(src,path.join(dir,'input.jpg'),640,{x:160,y:90,width:960,height:540});assert.equal(image.width,640);assert.equal(image.height,360);assert.deepEqual(restoreCoordinates({kind:'click',x:160,y:270},image),{kind:'click',x:400/1280,y:495/720});assert.deepEqual(await fs.readFile(src),before);}finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('Windows long evidence paths are read as buffers for image decoding',async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'fuzzer-long-'));try{const dir=path.join(root,'a'.repeat(90),'b'.repeat(90),'c'.repeat(90));await fs.mkdir(dir,{recursive:true});const src=path.join(dir,'source.jpg');await fs.writeFile(src,await sharp({create:{width:960,height:540,channels:3,background:'blue'}}).jpeg().toBuffer());const info=await visualImage(src,path.join(dir,'small.jpg'),640);assert.equal(info.width,640);assert.ok((await fs.stat(path.join(dir,'small.jpg'))).size>0);}finally{await fs.rm(root,{recursive:true,force:true});}});

test('Ante spin requires ON in the current image and cannot trust an earlier toggle intention',()=>{const l=new VisualLedger();l.assess({...assessment,ante:'present',anteEnabled:false});l.normalSpins=1;const on=decision('ante','navigation',{label:'ante-on'});l.intent(on);assert.equal(l.anteOn,null);assert.match(l.check(decision('spin','ante',{assessment:{...assessment,anteEnabled:false}})),/ON/);l.assess({...assessment,ante:'present',anteEnabled:true});assert.match(l.check(decision('ante','navigation',{label:'Desactivar',assessment:{...assessment,anteEnabled:true}})),/falta/);assert.equal(l.check(decision('spin','ante',{assessment:{...assessment,anteEnabled:true}})),null);});

test('Ante accepts ordinary visual labels instead of requiring a naming template',()=>{const l=new VisualLedger();l.normalSpins=1;l.anteSpins=1;l.assess({...assessment,ante:'present',anteEnabled:true});assert.equal(l.check(decision('ante','navigation',{label:'Click the green ON toggle',assessment:{...assessment,anteEnabled:true}})),null);});

test('visual pixel coordinates map without asking the model to normalize fractions',()=>{assert.deepEqual(restoreCoordinates({kind:'click',x:384,y:216},{width:768,height:432}),{kind:'click',x:.5,y:.5});assert.throws(()=>restoreCoordinates({kind:'click',x:900,y:10},{width:640,height:360}),/exceed/);});

test('visual loop guard permits one return after cancel but blocks repeated two-screen cycles',()=>{const a={key:'base-buy-round1',x:.2,y:.3},b={key:'confirm-round1',x:.5,y:.6};assert.equal(repeatedVisualClick([a],{...a,x:.205}),true);assert.equal(repeatedVisualClick([a,b],a),false);assert.equal(repeatedVisualClick([a,b,a,b],a),true);assert.equal(repeatedVisualClick([a,b,a,b],{...a,key:'base-buy-round2'}),false);});

test('completed-round spin position cannot be misclassified as a continuation',()=>{const l=new VisualLedger();l.assess(assessment);const d=decision('spin','normal',{x:.7,y:.83});l.intent(d);l.observe(spin('normal'),base,d);assert.match(l.check(decision('continue','navigation',{x:.705,y:.82})),/SPIN/);assert.equal(l.check(decision('continue','navigation',{x:.5,y:.5})),null);});
