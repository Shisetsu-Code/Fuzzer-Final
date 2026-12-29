import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

test('isolated browser MCP negotiates tools and serializes duplicate commands without opening a browser',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'fuzzer-mcp-protocol-'));
 const manifest=path.join(root,'manifest.json');await fs.writeFile(manifest,JSON.stringify({games:[]}));
 const child=spawn(process.execPath,['runner/benchmark-browser.mjs'],{env:{...process.env,BROWSER_BENCH_ROOT:root,BROWSER_BENCH_MANIFEST:manifest},windowsHide:true,stdio:['pipe','pipe','pipe']});
 let output='',stderr='';child.stdout.on('data',s=>output+=s);child.stderr.on('data',s=>stderr+=s);
 const messages=[{id:1,method:'initialize',params:{protocolVersion:'2025-11-25'}},{id:2,method:'tools/list'},
  {id:3,method:'tools/call',params:{name:'click',arguments:{x:0,y:0,note:'no game'}}},
  {id:4,method:'tools/call',params:{name:'next_game',arguments:{}}},
  {id:4,method:'tools/call',params:{name:'next_game',arguments:{}}}];
 child.stdin.end(messages.map(m=>JSON.stringify({jsonrpc:'2.0',...m})).join('\n')+'\n');
 const exit=await new Promise((resolve,reject)=>{child.once('close',resolve);child.once('error',reject);});assert.equal(exit,0,stderr);
 const replies=output.trim().split('\n').map(JSON.parse);assert.equal(replies.length,5);assert.equal(replies[0].result.protocolVersion,'2025-11-25');
 assert.deepEqual(replies[1].result.tools.map(t=>t.name),['next_game','click','wait','detail','finish_game']);
 assert.equal(replies[2].result.isError,true);assert.match(replies[2].result.content[0].text,/next_game first/);
 assert.deepEqual(replies[3],replies[4]);assert.match(replies[3].result.content[0].text,/All assigned/);
});
