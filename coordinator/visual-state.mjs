const nullableString={type:['string','null']};
export const visualSchema={type:'object',additionalProperties:false,required:['kind','category','purpose','purchaseKey','x','y','label','confidence','reason','assessment'],properties:{
 kind:{type:'string',enum:['click','wait','detail','complete','stop']},category:{type:['string','null'],enum:['spin','ante','buy','confirm','continue','choice','other',null]},purpose:{type:['string','null'],enum:['normal','ante','purchase','navigation',null]},purchaseKey:nullableString,x:{type:['number','null'],minimum:0,maximum:1280},y:{type:['number','null'],minimum:0,maximum:1280},label:{type:'string'},confidence:{type:'number'},reason:{type:'string'},
 assessment:{type:'object',additionalProperties:false,required:['scene','ante','purchases','options','exhausted','balanceText','betText','anteEnabled'],properties:{scene:{type:'string',enum:['overlay','intro','base','buy-menu','confirm','bonus','animating','unknown']},ante:{type:'string',enum:['present','absent','unknown']},purchases:{type:'string',enum:['present','absent','unknown']},options:{type:'array',items:{type:'string'}},exhausted:{type:'boolean'},balanceText:nullableString,betText:nullableString,anteEnabled:{type:['boolean','null']}}}
}};
export function validateVisualDecision(d){
 if(!d||!['click','wait','detail','complete','stop'].includes(d.kind)||!d.assessment||typeof d.reason!=='string'||!Number.isFinite(d.confidence)||d.confidence<0||d.confidence>1)throw Error('Invalid visual decision');
 const a=d.assessment;if(!['present','absent','unknown'].includes(a.ante)||!['present','absent','unknown'].includes(a.purchases)||!Array.isArray(a.options)||typeof a.exhausted!=='boolean')throw Error('Invalid visual feature assessment');
 if(d.kind==='click'&&(![d.x,d.y].every(n=>Number.isFinite(n)&&n>=0&&n<=1280)||!['spin','ante','buy','confirm','continue','choice','other'].includes(d.category)))throw Error('Invalid visual click');
 return {...d,label:String(d.label||'').slice(0,100),reason:d.reason.slice(0,300),purchaseKey:d.purchaseKey?String(d.purchaseKey).trim().toLowerCase().slice(0,100):null,assessment:{...a,options:a.options.slice(0,40).map(k=>String(k).trim().toLowerCase().slice(0,100))}};
}
export function wagerKinds(trace){
 const kinds=[];for(const e of trace.events||[]){if(e.stage!=='request'||!e.url?.includes('gameService')||!e.request?.body)continue;const b=e.request.body,p=new URLSearchParams(b.encoding==='base64'?Buffer.from(b.data,'base64').toString():b.data);if(p.get('action')!=='doSpin')continue;kinds.push(p.has('pur')&&p.get('pur')!=='-1'?'purchase':Number(p.get('bl')||0)>0?'ante':'normal');}return kinds;
}
export class VisualLedger{
 constructor(){this.spinPoints=[];this.normalSpins=0;this.anteSpins=0;this.purchases=0;this.anteOn=false;this.pending=null;this.candidate=null;this.ante='unknown';this.buy='unknown';this.options=new Set();this.bought=new Set();this.initialFunds=null;this.funds=null;this.exhausted=false;}
 assess(a){
  if(a.ante!=='unknown'&&(a.ante==='present'||this.ante!=='present'))this.ante=a.ante;
  if(a.purchases!=='unknown'&&(a.purchases==='present'||this.buy!=='present'))this.buy=a.purchases;
  if(typeof a.anteEnabled==='boolean')this.anteOn=a.anteEnabled;
  for(const k of a.options)this.options.add(k);this.exhausted=a.exhausted;
  if(!this.normalSpins&&!this.anteSpins&&!this.pending&&a.scene==='base'&&(a.balanceText||a.betText))this.initialFunds??={balanceText:a.balanceText,betText:a.betText};
  if(a.balanceText||a.betText)this.funds={balanceText:a.balanceText,betText:a.betText};
 }
 check(d){
  if(d.kind==='complete'){
   if(this.pending)return 'Una ronda sigue pendiente.';
   if(this.normalSpins<1)return 'Falta verificar una tirada normal.';
   if(!this.anteSpins&&this.ante!=='absent')return 'Falta probar Ante o confirmar visualmente que no existe.';
   if(this.buy==='unknown')return 'Todavía no se determinó si existen compras.';
   if(this.buy==='present'&&(!this.purchases||!this.exhausted||[...this.options].some(k=>!this.bought.has(k))))return 'Faltan opciones de compra o confirmar visualmente que el menú está agotado.';
   if(d.assessment.scene!=='base')return 'La pantalla todavía no volvió a la base.';
  }
  if(d.kind!=='click')return null;
  if(!this.pending&&d.category!=='spin'&&this.spinPoints.some(p=>Math.abs(p.x-d.x)<.055&&Math.abs(p.y-d.y)<.075))return 'Ese punto ya fue verificado como SPIN. No es un botón de continuar. La ronda anterior ya está cerrada; no iniciar otra tirada.';
  if(this.pending&&['spin','buy','ante'].includes(d.category))return 'Hay una ronda pendiente. No iniciar otra apuesta ni cambiar Ante.';
  if(['spin','buy'].includes(d.category)&&d.purpose!=='navigation'&&(!this.initialFunds?.balanceText||!this.initialFunds?.betText))return 'Leer el saldo y la apuesta base en una imagen detallada antes de apostar.';
  if(d.category==='spin'){
   if(!['normal','ante'].includes(d.purpose))return 'Identificar la tirada como normal o Ante.';
   if(d.purpose==='ante'&&d.assessment.anteEnabled!==true)return 'La imagen actual debe mostrar Ante ON para una tirada Ante. Si está OFF, activar Ante primero.';
   if(d.purpose==='normal'&&d.assessment.anteEnabled===true)return 'La normal requiere Ante OFF en la imagen actual.';
   if(d.purpose==='normal'&&this.normalSpins)return 'La normal ya está completada; no repetir.';
   if(d.purpose==='ante'&&this.anteSpins)return 'Ante ya está completado; no repetir.';
  }
  if(d.category==='ante'&&typeof d.assessment.anteEnabled!=='boolean')return 'Leer el estado ON/OFF del interruptor en la imagen actual antes de cambiarlo.';
  if(d.category==='ante'&&d.assessment.anteEnabled===false&&this.anteSpins)return 'Ante ya está OFF; no volver a activarlo.';
  if(d.category==='ante'&&!this.anteSpins&&d.assessment.anteEnabled===true)return 'Ante ya está ON: falta la tirada Ante; no desactivarlo todavía.';
  if(d.category==='ante'&&!this.normalSpins)return 'Completar primero la tirada normal con Ante desactivado.';
  if(['buy','confirm'].includes(d.category)&&d.purpose==='purchase'){
   if(!this.normalSpins||(!this.anteSpins&&this.ante!=='absent'))return 'Completar normal y Ante, si existe, antes de comprar.';
   if(!d.purchaseKey)return 'Indicar una clave estable para esta opción de compra.';
   if(this.bought.has(d.purchaseKey))return 'Esa compra ya está completada.';
   if(this.anteOn)return 'Desactivar Ante antes de comprar; conservar la apuesta base.';
  }
  return null;
 }
 intent(d){if(d.category==='ante')this.anteOn=null;if(d.category==='spin')this.pending={kind:d.purpose,committed:false};if(d.purchaseKey&&['buy','confirm'].includes(d.category))this.candidate=d.purchaseKey;}
 observe(trace,s,d){
  const wagers=wagerKinds(trace);
  if(!this.pending&&wagers.length){if(wagers[0]!=='purchase'||!this.candidate)throw Error('Apuesta inesperada sin intención visual verificada');this.pending={kind:'purchase',key:this.candidate,committed:false};}
  if(this.pending&&!this.pending.committed&&wagers.length){if(wagers[0]!==this.pending.kind)throw Error('La petición de apuesta no coincide con la intención de Pi');this.pending.committed=true;this.anteOn=wagers[0]==='ante';if(d.category==='spin')this.spinPoints.push({x:d.x,y:d.y});}
  if(d.category==='spin'&&this.pending&&!this.pending.committed)throw Error('No se verificó la tirada; no se repetirá automáticamente');
  if(this.pending?.committed&&s.state==='BASE'&&s.phase==='idle'){
   if(this.pending.kind==='normal')this.normalSpins++;else if(this.pending.kind==='ante')this.anteSpins++;else{this.purchases++;this.bought.add(this.pending.key);this.options.add(this.pending.key);}this.pending=null;
  }

 }
 nextGoal(){if(this.pending)return 'Finish the pending round using visible continuation/result controls only.';if(!this.normalSpins)return 'One NORMAL spin with Ante OFF.';if(!this.anteSpins&&this.ante!=='absent')return 'One ANTE spin: visually check current toggle, enable ON if OFF, spin while ON, then disable OFF only AFTER the Ante spin is verified.';if(this.anteOn!==false&&this.ante!=='absent')return 'Restore Ante OFF before purchases.';if(this.purchases&&[...this.options].every(k=>this.bought.has(k)))return 'All discovered purchases and rounds are already verified complete. Inspect whether any DISTINCT untested purchase exists. If none, return kind=complete with scene=base and exhausted=true. A persistent completed-bonus label is not itself a pending round or modal. Never click spin to dismiss it.';return 'Discover and execute every available purchase variant, then confirm menu exhaustion and return to base.';}
 summary(){return {normalSpins:this.normalSpins,anteSpins:this.anteSpins,purchases:this.purchases,unavailable:[...(this.ante==='absent'?['ante']:[]),...(this.buy==='absent'?['buy']:[])],features:{ante:this.ante,purchases:this.buy},purchaseOptions:[...this.options],completedPurchases:[...this.bought],pending:this.pending,anteOn:this.anteOn};}
}
export function restoreCoordinates(d,image){if(d.kind!=='click')return d;if(d.x>image.width||d.y>image.height)throw Error('Visual pixel coordinates exceed supplied image');const x=d.x/image.width,y=d.y/image.height;if(!image.crop)return {...d,x,y};return {...d,x:(image.crop.left+x*image.crop.width)/image.sourceWidth,y:(image.crop.top+y*image.crop.height)/image.sourceHeight};}

export function repeatedVisualClick(history,next){const same=(a,b)=>!!a&&!!b&&a.key===b.key&&Math.abs(a.x-b.x)<.03&&Math.abs(a.y-b.y)<.03;if(same(history.at(-1),next))return true;return history.length>=4&&same(history.at(-2),next)&&same(history.at(-4),next)&&same(history.at(-1),history.at(-3));}
