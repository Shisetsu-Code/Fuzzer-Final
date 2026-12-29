import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {presentButtons,renderButtonSheet} from '../runner/button-presentation.mjs';
import {localObservationResult} from '../runner/local-observation.mjs';
const viewport={width:1280,height:720};
const button=(id,label)=>({id,label,source:'pixi',actionable:true,bbox:{x:100,y:100,width:50,height:40},clickPoint:{x:125,y:120},cropKey:'j/buttons/o/'+id+'.png'});
test('default output hides known auxiliary UI, preserves features and unknown options without renumbering IDs',()=>{
 const original={viewport,buttons:[button('b1','PAYTABLE'),button('b2','spinBtn'),button('b3','BET_1ST'),button('b4','ANTE BET'),button('b5','BUY BONUS'),button('b6','Botón Pixi'),button('b7','SPECIAL BETS'),button('b8','autospin-toggle-button')],fixedButtons:[]};
 const p=presentButtons(original);assert.deepEqual(p.buttons.map(b=>b.id),['b2','b4','b5','b6','b7']);assert.equal(p.elementFilter.hidden,3);assert.equal(original.buttons.length,8);assert.equal(presentButtons(original,{includeAuxiliary:true}).buttons.length,8);
});
test('large valid tap surfaces retain their ID but never read or embed a full-screen crop in the sheet',async()=>{
 const p=presentButtons({viewport,buttons:[{...button('b1','Tap anywhere to continue'),bbox:{x:0,y:0,width:1280,height:720}}]});
 const bytes=await renderButtonSheet(p.buttons,async()=>assert.fail('Must not read full-screen crop'));assert.ok(bytes.length>0);assert.equal(p.buttons[0].id,'b1');assert.equal(p.buttons[0].largeSurface,true);
});
test('MCP returns the filtered crop sheet by default; full screen and text-only remain explicit options',async()=>{
 const icon=await sharp({create:{width:50,height:40,channels:3,background:'red'}}).png().toBuffer(),full=await sharp({create:{width:1280,height:720,channels:3,background:'blue'}}).jpeg().toBuffer();
 const job={id:'j',runner:'r',status:'needs_input',commands:[],spec:{visualOnly:true},observation:{id:'o',viewport,stability:{status:'stable'},buttons:[button('b1','spinBtn'),button('b2','PAYTABLE')],fixedButtons:[],imageKey:'j/images/o.jpg'}};
 const stored=new Map([['j/images/o.jpg',full],['j/buttons/o/b1.png',icon],['j/buttons/o/b2.png',icon]]),reads=[];
 const cloud={async readEvidence(id,key){reads.push(key);if(!stored.has(key))throw Error('No evidence '+key);return stored.get(key);},async upload(id,runner,key,data){stored.set(key,data);}};
 const normal=await localObservationResult(job,cloud);assert.equal(normal.content[1].mimeType,'image/png');assert.ok(!reads.includes('j/images/o.jpg'));assert.deepEqual(JSON.parse(normal.content[0].text).observation.buttons.map(b=>b.id),['b1']);assert.equal(JSON.parse(normal.content[0].text).presentation.mode,'elements');
 const all=await localObservationResult(job,cloud,{includeAuxiliary:true});assert.equal(JSON.parse(all.content[0].text).observation.buttons.length,2);
 const complete=await localObservationResult(job,cloud,{imageMode:'full'});assert.equal(complete.content[1].data,full.toString('base64'));
 assert.equal((await localObservationResult(job,cloud,{imageMode:'none'})).content.length,1);assert.equal((await localObservationResult(job,cloud,{includeImage:false})).content.length,1);
 job.observation.stability.status='unverified';job.observation.buttons=[];reads.length=0;assert.equal((await localObservationResult(job,cloud)).content.length,1);assert.ok(!reads.includes('j/images/o.jpg'));
});

test('data-control namespaces do not hide feature modes or retain known auxiliary actions',()=>{
 const o={viewport,buttons:[{...button('b1','different-spin'),labelSource:'data-attribute'},{...button('b2','different-settings'),labelSource:'data-attribute'},{...button('b3','different-toggle-audio'),labelSource:'data-attribute'},{...button('b4','different-special-mode'),labelSource:'data-attribute'}]};assert.deepEqual(presentButtons(o).buttons.map(b=>b.id),['b1','b4']);
});
