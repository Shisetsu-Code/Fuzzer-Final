import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),port=Number(process.env.FUZZER_UI_PORT||8788),url='http://127.0.0.1:'+port;
async function available(){try{const r=await fetch(url,{signal:AbortSignal.timeout(2000)});const html=await r.text();if(!html.includes('<title>Fuzzer Local</title>'))throw Error('El puerto '+port+' pertenece a otra aplicación');return true;}catch(e){if(e.message.includes('pertenece'))throw e;return false;}}
if(!await available()){
 const root=path.resolve(process.env.FUZZER_UI_ROOT||path.join(repo,'work','dashboard'));await fs.mkdir(root,{recursive:true});const out=await fs.open(path.join(root,'server.out.log'),'a'),err=await fs.open(path.join(root,'server.err.log'),'a');
 const child=spawn(process.execPath,[path.join(repo,'dashboard','server.mjs')],{cwd:repo,detached:true,windowsHide:true,stdio:['ignore',out.fd,err.fd]});child.on('error',e=>console.error(e.message));child.unref();await out.close();await err.close();
 const deadline=Date.now()+15000;while(!await available()){if(Date.now()>deadline)throw Error('No se pudo iniciar el panel. Revisá work/dashboard/server.err.log');await new Promise(r=>setTimeout(r,500));}
}
console.log('Panel disponible en '+url);
if(process.env.FUZZER_UI_NO_OPEN!=='1'){const command=process.platform==='win32'?'explorer.exe':process.platform==='darwin'?'open':'xdg-open';const opener=spawn(command,[url],{windowsHide:true,stdio:'ignore'});opener.on('error',()=>console.log('Abrí este enlace en tu navegador: '+url));opener.unref();}
