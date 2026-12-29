// Amount controls are never feature purchases, even inside an Ante/Buy window.
export function isStakeControl(c){
 const s=String(c.path||'')+' '+String(c.label||'');
 return /bet[_ -]?(?:up|down|plus|minus|increase|decrease)\b|(?:BetUp|BetDown)(?:_|\/|\b)|\/BetButtons\/|\b(?:Increment|Decrement)\b|(?:bet|stake)[_ -]?(?:size|amount|settings|selection|selector|adjust)|coin[_ -]?(?:value|size|up|down)|\b(?:increase|decrease)\s+(?:bet|stake)\b/i.test(s);
}
export function assertNoStakeAdjustment(control,controls=[]){
 const hit=controls.find(c=>{
  if(!isStakeControl(c))return false;
  const frame=c.frameRect,v=c.viewport||{width:1280,height:720},r=c.rect;
  if(frame&&r){const x=(frame.x+r.x*frame.width)/v.width,y=(frame.y+r.y*frame.height)/v.height,w=r.w*frame.width/v.width,h=r.h*frame.height/v.height;return control.x>=x&&control.x<=x+w&&control.y>=y&&control.y<=y+h;}
  return Math.abs(control.x-c.x)<.012&&Math.abs(control.y-c.y)<.012;
 });
 if(isStakeControl(control)||hit)throw Error('Ajuste de importe bloqueado: se conserva la apuesta inicial');
}
