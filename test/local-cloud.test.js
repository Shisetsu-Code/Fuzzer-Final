import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {LocalCloud} from '../runner/local-cloud.js';

test('local runner slots claim separate queued jobs and persist their records',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'fuzzer-local-'));
 try{
  const cloud=await new LocalCloud({root}).init();
  const first=await cloud.createJob({games:[{id:'game-a',url:'https://www.pragmaticplay.com/en/games/game-a/'}]});
  const second=await cloud.createJob({games:[{id:'game-b',url:'https://www.pragmaticplay.com/en/games/game-b/'}]});
  const a=await cloud.post('/runner/claim',{runnerId:'local-test-slot0',supportsPreparation:true});
  const b=await cloud.post('/runner/claim',{runnerId:'local-test-slot1',supportsPreparation:true});
  assert.equal(a.job.id,first.id);
  assert.equal(b.job.id,second.id);
  assert.notEqual(cloud.getJob(a.job.id).runner,cloud.getJob(b.job.id).runner);
  const stored=JSON.parse(await readFile(path.join(root,'jobs',first.id,'job.json'),'utf8'));
  assert.equal(stored.runner,'local-test-slot0');
  assert.equal(stored.status,'running');
 }finally{await rm(root,{recursive:true,force:true});}
});

test('local evidence stays under its job and refuses path traversal',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'fuzzer-local-'));
 try{
  const cloud=await new LocalCloud({root}).init();
  const job=await cloud.createJob({games:[{id:'game-a',url:'https://www.pragmaticplay.com/en/games/game-a/'}]});
  const claimed=await cloud.post('/runner/claim',{runnerId:'local-test-slot0',supportsPreparation:true});
  assert.equal(claimed.job.id,job.id);
  await cloud.upload(job.id,'local-test-slot0',`${job.id}/traces/action.json`,Buffer.from('{"ok":true}'),'application/json');
  assert.equal((await cloud.readEvidence(job.id,`${job.id}/traces/action.json`)).toString(),'{"ok":true}');
  await assert.rejects(()=>cloud.upload(job.id,'local-test-slot0',`${job.id}/../outside`,Buffer.from('bad'),'text/plain'),/invalid evidence key/);
 }finally{await rm(root,{recursive:true,force:true});}
});
