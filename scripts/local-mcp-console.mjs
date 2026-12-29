// An auditable JSON-lines console for testing the real stdio MCP, with no LLM.
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
import {LocalMcp} from '../coordinator/mcp-client.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),root=path.resolve(process.argv[2]||path.join(repo,'work','button-browser-live-'+Date.now()));
await fs.mkdir(root,{recursive:true});const client=new LocalMcp({repo,root,workers:Number(process.argv[3]||1)});await client.init();
const {tools}=await client.rpc('tools/list');console.log(JSON.stringify({ready:true,root,tools:tools.map(t=>t.name)}));
const lines=readline.createInterface({input:process.stdin});let n=0;
try{for await(const line of lines){
 if(!line.trim())continue;
 let request;try{request=JSON.parse(line);if(request.close)break;const start=Date.now(),reply=await client.call(request.tool,request.args||{}),image=reply.image;let imageFile=null;
  if(image){imageFile=path.join(root,'response-'+(++n)+(image.mimeType==='image/png'?'.png':'.jpg'));await fs.writeFile(imageFile,Buffer.from(image.data,'base64'));}
  const record={at:new Date().toISOString(),request,data:reply.data,imageFile,imageBytes:image?Buffer.from(image.data,'base64').length:0,textCharacters:JSON.stringify(reply.data).length,durationMs:Date.now()-start};
  await fs.appendFile(path.join(root,'history.jsonl'),JSON.stringify(record)+'\n');console.log(JSON.stringify(request.brief?{at:record.at,tool:request.tool,status:reply.data.status,lastCommand:reply.data.lastCommand,id:reply.data.id,jobs:reply.data.jobs,observationId:reply.data.observation?.id,stability:reply.data.observation?.stability,buttons:reply.data.observation?.buttons?.map(b=>({id:b.id,label:b.label,x:b.x,y:b.y})),fixed:reply.data.observation?.fixedButtons,imageFile,imageBytes:record.imageBytes,textCharacters:record.textCharacters,durationMs:record.durationMs}:record));
 }catch(e){console.log(JSON.stringify({error:e.message,request}));}
}}finally{lines.close();process.stdin.pause();await client.close();}
