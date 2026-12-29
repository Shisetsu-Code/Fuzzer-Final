import test from 'node:test';
import assert from 'node:assert/strict';
import {VisionGate,progressKey} from '../coordinator/vision-gate.mjs';
const base={id:'a',state:'BASE',phase:'idle',progress:{normalSpins:0},controls:[{id:'continue',label:'Continue',category:'continue',x:.5,y:.5}],imageSha256:'one'};
test('visual decisions wait for a stable actionable screen',()=>{
 let now=0;const gate=new VisionGate({now:()=>now,stableMs:1000});assert.equal(gate.inspect(base).kind,'wait');now=500;assert.equal(gate.inspect({...base,id:'new',imageSha256:'animated'}).kind,'wait');now=1000;assert.equal(gate.inspect(base).kind,'ready');
});
test('new capture IDs and decorative pixel changes do not permit a duplicate model call',()=>{
 const gate=new VisionGate({stableMs:0});const first=gate.inspect(base);gate.mark(first.key);assert.equal(gate.inspect({...base,id:'different',imageSha256:'different',capturedAt:999999}).kind,'duplicate');
 assert.equal(gate.inspect({...base,progress:{normalSpins:1}}).kind,'ready');
});
test('active rounds wait locally while meaningful round progress continues',()=>{
 let now=0;const gate=new VisionGate({now:()=>now,stableMs:0,stallMs:45000}),active={...base,phase:'active',roundSignature:'round-1'};
 assert.equal(gate.inspect(active).kind,'wait');now=40000;assert.equal(gate.inspect({...active,roundSignature:'round-2'}).kind,'wait');now=80000;assert.equal(gate.inspect({...active,roundSignature:'round-2'}).kind,'wait');now=86000;assert.equal(gate.inspect({...active,roundSignature:'round-2'}).kind,'ready');
});
test('a hold-wait key ignores unknown canvas pixel animation but detects controls or round progress',()=>{
 const unknown={...base,state:'UNKNOWN',controls:[]};assert.equal(progressKey(unknown),progressKey({...unknown,id:'next',imageSha256:'animated'}));assert.notEqual(progressKey(unknown),progressKey({...unknown,networkRevision:1}));assert.notEqual(progressKey(unknown),progressKey({...unknown,controls:base.controls}));
});
