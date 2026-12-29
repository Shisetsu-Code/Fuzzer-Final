// Read-only public-demo compatibility probe through the real local MCP. No spins or purchases.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {LocalMcp} from '../coordinator/mcp-client.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const root=path.resolve(process.argv[2]||'work/provider-buttons-probe');await fs.mkdir(root,{recursive:true});
const games=JSON.parse(await fs.readFile(path.join(repo,'shared/button-probe-games.json'),'utf8'));
const client=new LocalMcp({repo,root,workers:4}),results=[];
const save=()=>fs.writeFile(path.join(root,'results.json'),JSON.stringify({at:new Date().toISOString(),scope:'startup and detector compatibility only; no gameplay',results},null,2));
try{
 await client.init();
 for(let offset=0;offset<games.length;offset+=4){
  await Promise.all(games.slice(offset,offset+4).map(async game=>{
   const r={...game,startedAt:new Date().toISOString()};results.push(r);
   try{
    const prepared=await client.call('prepare_games',{visualOnly:true,games:[{id:game.id,url:game.url}],speed:1});r.jobId=prepared.data.jobs[0].id;
    const deadline=Date.now()+90000;let state;
    do{state=(await client.call('status',{jobId:r.jobId})).data;if(state.status==='needs_input'||['error','completed'].includes(state.status))break;await new Promise(t=>setTimeout(t,1500));}while(Date.now()<deadline);
    r.status=state.status;r.error=state.error;
    if(state.status==='needs_input'){
     await new Promise(t=>setTimeout(t,20000));
     const result=await client.call('buttons',{jobId:r.jobId,commandId:'probe-verify',action:'verify'});r.observation=result.data.observation;r.presentation=result.data.presentation;
     if(result.image){r.sheet=game.provider+'-elements.png';await fs.writeFile(path.join(root,r.sheet),Buffer.from(result.image.data,'base64'));}
     const full=await client.call('observe',{jobId:r.jobId,imageMode:'full',includeAuxiliary:true});r.allButtons=full.data.observation?.buttons;
     if(full.image){r.full=game.provider+'-full.jpg';await fs.writeFile(path.join(root,r.full),Buffer.from(full.image.data,'base64'));}
    }
   }catch(e){r.error=e.message;}
   finally{if(r.jobId)try{await client.call('act',{jobId:r.jobId,kind:'stop',commandId:'probe-stop',imageMode:'none'});}catch{}r.finishedAt=new Date().toISOString();await save();console.log(JSON.stringify({provider:r.provider,status:r.status,error:r.error,stability:r.observation?.stability,buttons:r.observation?.buttons,sheet:r.sheet}));}
  }));
 }
}finally{await save();await client.close();}
