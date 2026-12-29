// Public Play'n GO intro + button probe. No normal spins or purchases.
import fs from 'node:fs/promises';import path from 'node:path';import {LocalMcp} from '../coordinator/mcp-client.mjs';import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),root=path.resolve(process.argv[2]||'work/playngo-animation-check');await fs.mkdir(root,{recursive:true});
const c=new LocalMcp({repo,root,workers:4}),results=[];
async function record(r,stage,result){r[stage]=result.data;if(result.image){const ext=result.image.mimeType==='image/png'?'.png':'.jpg';await fs.writeFile(path.join(root,r.game+'-'+stage+ext),Buffer.from(result.image.data,'base64'));}}
try{
 await c.init();const ids=(process.argv[3]||'riseofolympusorigins,3bladesandblessings,towerruntreasuresteps').split(',');
 const p=await c.call('prepare_games',{visualOnly:true,speed:1,games:ids.map(id=>({id,url:'https://released.playngonetwork.com/casino/ContainerLauncher?pid=2&gid='+id+'&lang=en_GB&practice=1&channel=desktop&demo=2'}))});
 await Promise.all(p.data.jobs.map(async j=>{const r={game:j.gameId,jobId:j.id};results.push(r);const jobId=j.id;
 try{
  for(let i=0;i<60;i++){const s=(await c.call('status',{jobId})).data;if(s.status==='needs_input')break;if(s.status==='error')throw Error(s.error);await new Promise(t=>setTimeout(t,1000));}
  await new Promise(t=>setTimeout(t,15000));await c.call('act',{jobId,kind:'resume',commandId:'activate',imageMode:'none'});
  const intro=await c.call('buttons',{jobId,action:'verify',commandId:'verify-intro'});await record(r,'intro',intro);
  const next=intro.data.observation.buttons.find(b=>b.label==='continueBtn');if(!next)throw Error('No verified continueBtn; no click');
  await c.call('act',{jobId,kind:'click',commandId:'continue-intro',observationId:intro.data.observation.id,targetId:next.id,category:'continue',pauseSeconds:30,imageMode:'none'});
  const base=await c.call('buttons',{jobId,action:'verify',commandId:'verify-base'});await record(r,'base',base);await record(r,'all',await c.call('observe',{jobId,includeAuxiliary:true,imageMode:'none'}));
  await record(r,'full',await c.call('observe',{jobId,imageMode:'full'}));
  r.spinDetected=base.data.observation.buttons.some(b=>/(?:^|[-_.])spin(?:btn|button)?$/i.test(b.label));console.log(JSON.stringify({game:r.game,spinDetected:r.spinDetected,buttons:base.data.observation.buttons}));
 }catch(e){r.error=e.message;console.log(JSON.stringify({game:r.game,error:r.error}));}
 finally{try{await c.call('act',{jobId,kind:'stop',commandId:'stop-probe',imageMode:'none'});}catch{}}
 }));
}finally{await fs.writeFile(path.join(root,'result.json'),JSON.stringify({at:new Date().toISOString(),scope:'intro+detector; no normal spins or purchases',results},null,2));await c.close();}
