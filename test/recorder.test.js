import test from 'node:test';
import assert from 'node:assert/strict';
import {encodePayload, summarizeTrace,Recorder} from '../runner/recorder.js';
import {EventEmitter} from 'node:events';
test('a demo opened in a popup retains HTTP and WebSocket evidence in the same action',async()=>{
 const page=new EventEmitter(),popup=new EventEmitter(),r=new Recorder(page);r.actionId='open-demo';page.emit('popup',popup);
 popup.emit('request',{resourceType:()=> 'fetch',method:()=> 'POST',url:()=> 'https://demo.example/spin',headers:()=>({}),postDataBuffer:()=>Buffer.from('demo=1')});
 const socket=new EventEmitter();socket.url=()=> 'wss://demo.example/socket';popup.emit('websocket',socket);socket.emit('framesent',{payload:'spin'});
 const t=await r.snapshot('open-demo');assert.equal(t.events.filter(e=>e.transport==='http').length,1);assert.equal(t.events.filter(e=>e.transport==='ws'&&e.direction==='sent').length,1);
});
test('binary WebSocket payloads remain lossless and action endpoints have transport and method',()=>{
 assert.deepEqual(encodePayload(Buffer.from([0,255,1])),{encoding:'base64',data:'AP8B',bytes:3,truncated:false});
 const rows=summarizeTrace({events:[{transport:'http',method:'POST',url:'https://demo.example/game?session=1'},{transport:'ws',direction:'sent',url:'wss://demo.example/socket',payload:{data:'spin'}},{transport:'http',method:'POST',url:'https://demo.example/game?session=2'}]});
 assert.equal(rows.find(x=>x.transport==='http').count,2);
 assert.equal(rows.find(x=>x.transport==='ws').method,'sent');
});
test('truncated payload or unavailable body makes evidence explicitly incomplete',async()=>{
 const r=new Recorder(new EventEmitter());r.add({actionId:'a',transport:'ws',payload:encodePayload(Buffer.from('123456'),2)});
 assert.equal((await r.snapshot('a')).complete,false);
});

test('continuous visual capture retains traffic between decisions and late events after a snapshot',async()=>{const r=new Recorder(new EventEmitter());const prior={actionId:'previous',transport:'ws',payload:encodePayload('heartbeat')};r.add(prior);r.add({actionId:'current',transport:'http',stage:'request',method:'POST',url:'https://demo/gameService'});const trace=await r.snapshot('current',{all:true});assert.equal(trace.events.length,2);r.add({actionId:'late',transport:'ws',payload:encodePayload('result')});r.drain(trace);assert.equal(r.events.length,1);assert.equal(r.events[0].actionId,'late');assert.equal((await r.snapshot('next',{all:true})).events.length,1);});
