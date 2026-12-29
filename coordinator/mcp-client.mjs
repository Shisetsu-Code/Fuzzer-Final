import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export class LocalMcp{
 constructor({repo,root,workers=3,onLog=()=>{}}){
  this.pending=new Map();this.sequence=0;this.buffer='';
  this.log=fs.createWriteStream(path.join(root,'runner.log'),{flags:'a'});
  this.child=spawn(process.execPath,[path.join(repo,'runner','local-mcp.mjs')],{cwd:repo,env:{...process.env,PRELOAD_SLOTS:String(workers),FUZZER_LOCAL_DATA_DIR:path.join(root,'browser-data')},windowsHide:true,stdio:['pipe','pipe','pipe']});
  this.exited=new Promise(resolve=>this.child.once('exit',(code,signal)=>{this.fail(Error(`Local MCP exited (${code??signal})`));resolve();}));
  this.child.on('error',e=>this.fail(e));
  this.child.stderr.on('data',b=>{this.log.write(b);onLog(b.toString());});
  this.child.stdout.setEncoding('utf8');this.child.stdout.on('data',chunk=>{
   this.buffer+=chunk;let nl;
   while((nl=this.buffer.indexOf('\n'))>=0){const line=this.buffer.slice(0,nl);this.buffer=this.buffer.slice(nl+1);if(!line.trim())continue;
    let rpc;try{rpc=JSON.parse(line);}catch{this.fail(Error('Invalid MCP stdout'));continue;}
    const request=this.pending.get(rpc.id);if(!request)continue;this.pending.delete(rpc.id);clearTimeout(request.timer);
    if(rpc.error)request.reject(Error(rpc.error.message));else request.resolve(rpc.result);
   }
  });
 }
 fail(error){this.failure=error;for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(error);}this.pending.clear();}
 rpc(method,params={}){
  if(this.failure)return Promise.reject(this.failure);
  return new Promise((resolve,reject)=>{const id=++this.sequence,timer=setTimeout(()=>{this.pending.delete(id);reject(Error('MCP transport timeout; do not replay uncertain actions'));},60000);this.pending.set(id,{resolve,reject,timer});this.child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n',e=>{if(e){clearTimeout(timer);this.pending.delete(id);reject(e);}});});
 }
 async init(){await this.rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'fuzzer-local-coordinator',version:'1'}});const result=await this.call('service_status');if(!result.data.local||!result.data.ready)throw Error('Local browser is not ready');return result.data;}
 async call(name,args={}){if(['run_games','prepare_games'].includes(name))args={visualOnly:false,...args};const result=await this.rpc('tools/call',{name,arguments:args});if(result.isError)throw Error(result.content?.find(c=>c.type==='text')?.text||'MCP tool failed');return {data:JSON.parse(result.content.find(c=>c.type==='text').text),image:result.content.find(c=>c.type==='image')};}
 async close(){
  this.child.stdin.end();let timer;
  await Promise.race([this.exited,new Promise(resolve=>{timer=setTimeout(()=>{this.child.kill();resolve();},15000);})]);clearTimeout(timer);this.log.end();
 }
}
