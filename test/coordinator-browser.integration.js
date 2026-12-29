import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),root=path.join(repo,'work','coordinator-browser-test-'+Date.now());await fs.mkdir(root,{recursive:true});
const input=path.join(root,'games.json');
await fs.writeFile(input,JSON.stringify({games:[{id:'gates',url:'https://www.pragmaticplay.com/en/games/gates-of-olympus/'},{id:'sweet',url:'https://www.pragmaticplay.com/en/games/sweet-bonanza/'}],spec:{normalSpins:1,anteSpins:0,buyAll:false,speed:1}}));
async function run(){
 const child=spawn(process.execPath,['coordinator/main.mjs','--input',input,'--workers','2','--root',root],{cwd:repo,stdio:['ignore','pipe','pipe'],windowsHide:true});
 let output='',error='';child.stdout.on('data',b=>{output+=b;process.stdout.write(b);});child.stderr.on('data',b=>{error+=b;});
 const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});assert.equal(code,0,error);
 const done=output.trim().split('\n').map(line=>JSON.parse(line)).find(e=>e.event==='batch_finished');assert.ok(done);return JSON.parse(await fs.readFile(done.reportFile,'utf8'));
}
const first=await run();assert.equal(first.counts.completed,2);assert.equal(first.calls.length,0);assert.notEqual(first.tasks[0].worker,first.tasks[1].worker);
const second=await run();assert.deepEqual(second.tasks.map(t=>t.job_id),first.tasks.map(t=>t.job_id));assert.equal(second.calls.length,0);
await fs.writeFile(path.join(root,'verified.json'),JSON.stringify({passed:true,runId:first.runId,completed:2,modelCalls:0,rerunDidNotReplay:true,root},null,2));
console.log(JSON.stringify({passed:true,completed:2,modelCalls:0,rerunDidNotReplay:true,root}));
