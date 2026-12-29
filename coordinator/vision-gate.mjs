import {createHash} from 'node:crypto';

// Ignore screenshot IDs, timestamps and decorative pixel animation. Prefer
// runtime state, controls and verified round progress over image changes.
export function progressKey(o){
 const controls=(o.controls||[]).map(c=>({id:c.id,label:c.label,category:c.category,checked:c.checked,x:Math.round((c.x||0)*1000),y:Math.round((c.y||0)*1000)}));
 return createHash('sha256').update(JSON.stringify({state:o.state,phase:o.phase,generation:o.sessionGeneration||0,progress:o.progress,round:o.roundSignature,network:o.networkRevision,controls})).digest('hex');
}
export function screenKey(o){const structural=progressKey(o);return o.state==='UNKNOWN'&&!o.controls?.length?structural+'|'+(o.imageSha256||o.id):structural;}
export class VisionGate{
 constructor({stableMs=1000,stallMs=45000,now=Date.now}={}){Object.assign(this,{stableMs,stallMs,now});this.used=new Set();this.current=null;}
 inspect(o){
  const key=screenKey(o),now=this.now();if(this.current?.key!==key)this.current={key,since:now};
  const elapsed=now-this.current.since,animating=['active','spinning','loading'].includes(o.phase)||o.state==='LOADING';
  if(animating&&elapsed<this.stallMs)return {kind:'wait',key,reason:'round-in-progress'};
  if(elapsed<this.stableMs)return {kind:'wait',key,reason:'screen-not-stable'};
  if(this.used.has(key))return {kind:'duplicate',key};
  return {kind:'ready',key};
 }
 mark(key){this.used.add(key);}
}
