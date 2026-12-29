import {compactButtonObservation,cropObservationRegion} from './local-buttons.mjs';
import {presentButtons,renderButtonSheet} from './button-presentation.mjs';
export async function localObservationResult(job,cloud,args={}){
 const raw=job.observation,o=presentButtons(raw,args),command=job.commands.at(-1),mode=args.imageMode||(args.includeImage===false?'none':args.includeImage===true?'full':'elements');
 if(!['elements','full','none'].includes(mode))throw Error('Invalid imageMode');
 const summary={id:job.id,status:job.status,backend:'local-playwright-button-browser',observation:compactButtonObservation(o),presentation:{mode,...(o?{elementFilter:o.elementFilter}:{}),...(mode==='elements'&&!(o?.stability?.status==='stable'&&o.buttons.length)?{next:'No current stable elements. Use buttons verify, a requested crop, or imageMode full for context.'}:{})},lastCommand:command?{id:command.id,status:command.status,error:command.error}:null,...(job.buttonResult?{buttonResult:{commandId:job.buttonResult.commandId,action:job.buttonResult.result?.action,id:job.buttonResult.result?.button?.id,name:job.buttonResult.result?.button?.name,status:job.buttonResult.result?.status,count:job.buttonResult.result?.count,warning:job.buttonResult.result?.warning}}:{}),error:job.error};
 const content=[{type:'text',text:JSON.stringify(summary)}];
 if(args.region&&args.buttonId)throw Error('Choose a button crop or a region, not both');
 if(args.region){
  if(!raw)throw Error('No current observation');const png=await cloud.readEvidence(job.id,job.id+'/buttons/'+raw.id+'/screenshot.png');content.push({type:'image',mimeType:'image/png',data:(await cropObservationRegion(png,raw.viewport,args.region)).toString('base64')});
 }else if(args.buttonId){
  const b=raw?.buttons?.find(b=>b.id===args.buttonId),key=b?.cropKey||(args.buttonId.startsWith('f')?job.id+'/fixed/'+args.buttonId+'.png':null);if(!key)throw Error('Button not in current observation');content.push({type:'image',mimeType:'image/png',data:(await cloud.readEvidence(job.id,key)).toString('base64')});
 }else if(mode==='full'&&raw?.imageKey){
  content.push({type:'image',mimeType:'image/jpeg',data:(await cloud.readEvidence(job.id,raw.imageKey)).toString('base64')});
 }else if(mode==='elements'&&o?.stability?.status==='stable'&&o.buttons.length){
  const key=job.id+'/presentations/'+o.id+(args.includeAuxiliary?'-all':'-gameplay')+'.png';let image;
  if(job.evidence?.[key])image=await cloud.readEvidence(job.id,key);
  else{image=await renderButtonSheet(o.buttons,b=>cloud.readEvidence(job.id,b.cropKey));await cloud.upload(job.id,job.runner,key,image,'image/png');}
  content.push({type:'image',mimeType:'image/png',data:image.toString('base64')});
 }
 return {content};
}
