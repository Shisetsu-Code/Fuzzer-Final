// Advisory breadth-first notebook. Only model updates change discovery/status.
const states=new Set(['pending','active','done','skipped']);
const kinds=new Set(['normal','panel','mode','purchase','rebuy']);
export class ExplorationBFS {
 constructor(){this.nodes=new Map([['normal',{id:'normal',label:'Normal spin',kind:'normal',parent:null,status:'pending'}]]);}
 apply(updates=[]){
  if(updates==null)return;if(!Array.isArray(updates))throw Error('Invalid exploration updates');
  const next=new Map(this.nodes);
  for(const u of updates){if(!u||typeof u.id!=='string'||!u.id.trim()||typeof u.label!=='string'||!states.has(u.status)||!kinds.has(u.kind)||(u.parent!==null&&typeof u.parent!=='string'))throw Error('Invalid exploration node');next.set(u.id,{id:u.id,label:u.label,kind:u.kind,parent:u.parent,status:u.status});}
  for(const n of next.values()){let id=n.id;const seen=new Set();while(id!=null&&next.has(id)){if(seen.has(id))throw Error('Exploration parent cycle');seen.add(id);id=next.get(id).parent;}}
  this.nodes=next;
 }
 depth(n){let depth=0,parent=n.parent;while(parent!=null){depth++;parent=this.nodes.get(parent)?.parent??null;}return depth;}
 pending(){return [...this.nodes.values()].filter(n=>['pending','active'].includes(n.status)).sort((a,b)=>this.depth(a)-this.depth(b));}
 next(){return [...this.nodes.values()].find(n=>n.status==='active')||this.pending()[0]||null;}
 snapshot(){return {authority:'model',advisory:true,nodes:[...this.nodes.values()].map(n=>({...n}))};}
 summary(){const rebuyAttempts={};for(const n of this.nodes.values())if(n.kind==='rebuy'&&n.parent&&['active','done'].includes(n.status))rebuyAttempts[n.parent]=(rebuyAttempts[n.parent]||0)+1;return {authority:'model',advisory:true,next:this.next(),nodes:this.snapshot().nodes,rebuyAttempts,note:'You own discovery and status. Update exploration in your normal decision. This queue suggests breadth-first order; it never decides round/bonus completion or vetoes complete.'};}
}

// Guide defects are diagnostics, never a veto on an otherwise valid decision.
export function updateModelGuide(guide,decision){try{guide.apply(decision.exploration);return {accepted:true};}catch(e){return {accepted:false,warning:e.message};}}
