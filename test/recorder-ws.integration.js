import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import {WebSocketServer} from 'ws';
import {chromium} from 'playwright';
import {Recorder} from '../runner/recorder.js';
const server=http.createServer((req,res)=>{res.setHeader('content-type','text/html');res.end(`<button id="spin" onclick="socket.send('demo-spin')">Spin</button><script>window.socket=new WebSocket('ws://'+location.host);socket.onopen=()=>window.ready=true;socket.onmessage=e=>window.reply=e.data;</script>`);});
const ws=new WebSocketServer({server});ws.on('connection',s=>s.on('message',()=>s.send(Buffer.from([0,255,1]))));
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true,executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'});
try{
 const context=await browser.newContext(),page=await context.newPage(),recorder=new Recorder(page,{captureContext:true});
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready===true);recorder.actionId='demo-ws-spin';
 await page.locator('#spin').click();await page.waitForFunction(()=>window.reply!==undefined);const trace=await recorder.snapshot('demo-ws-spin');
 const sent=trace.events.find(e=>e.transport==='ws'&&e.direction==='sent'),received=trace.events.find(e=>e.transport==='ws'&&e.direction==='received');
 assert.equal(sent.payload.data,'demo-spin');assert.equal(received.payload.encoding,'base64');assert.equal(received.payload.data,'AP8B');assert.equal(trace.complete,true);
 await fs.mkdir('work',{recursive:true});await fs.writeFile('work/button-browser-ws-check.json',JSON.stringify({passed:true,actualWsFrames:2,binaryPayloadLossless:true,trace},null,2));
 console.log(JSON.stringify({passed:true,actualWsFrames:2,binaryPayloadLossless:true,modelCalls:0}));
}finally{await browser.close();await new Promise(r=>ws.close(r));await new Promise(r=>server.close(r));}
