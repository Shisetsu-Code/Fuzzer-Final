import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {VisualAgent} from '../coordinator/agent.mjs';
import {decisionPrompt} from '../coordinator/decision.mjs';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),root=path.join(repo,'work','coordinator-agent-test');
await fs.mkdir(root,{recursive:true});
const prior=JSON.parse(await fs.readFile(path.join(repo,'work','local-recovery-result.json'),'utf8'));
const jobId=prior.jobs[0],job=JSON.parse(await fs.readFile(path.join(prior.storage,'jobs',jobId,'job.json'),'utf8'));
const imageFile=path.join(prior.storage,'jobs',jobId,'evidence',...job.observation.imageKey.split('/').slice(1));
const agent=new VisualAgent({engine:'codex',model:'gpt-6-luna',repo,root});
try{
 const result=await agent.decide({imageFile,prompt:decisionPrompt({game:job.spec.games[0],observation:{...job.observation,status:'needs_input',reason:'Classify the visible base screen. Suggest one next action only; nothing will be clicked during this classifier test.'}})});
 await fs.writeFile(path.join(root,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
 if(!result.call.usage)throw Error('Provider usage was unavailable; token measurement not verified');
}catch(error){if(error.call)await fs.writeFile(path.join(root,'result.json'),JSON.stringify(error.call,null,2));throw error;}finally{agent.close();}
