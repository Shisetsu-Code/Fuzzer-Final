import sharp from 'sharp';
const normalize=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const auxiliary=new Set(['paytable','paytablebutton','minipaytableopen','help','helpbutton','ayuda','info','information','informationbutton','infobutton','informacion','settings','settingsbutton','configuracion','menu','menubutton','sound','soundbutton','sonido','mutebuttonon','mutebuttonoff','volume','music','toggleaudio','soundsonoff','fastspin','betlevel','fastplay','turbo','turbomode','gamespeed','autoplay','autoplaybutton','autospin','autospintogglebutton','autostart','betinc','betdec','betupbutton','betdownbutton','betplus','betminus','openbetslistbutton','home','contact','contactus','privacy','terms','backtogames']);
export function isAuxiliaryButton(b){const raw=b.label||b.name,label=normalize(b.labelSource==='data-attribute'?String(raw).replace(/^[^:_-]+[:_-]/,''):raw);return auxiliary.has(label)||/^bet\d+(?:st|nd|rd|th)$/.test(label);}
export function presentButtons(o,{includeAuxiliary=false}={}){
 if(!o)return null;
 const controls=o.buttons||[],buttons=controls.filter(b=>includeAuxiliary||!isAuxiliaryButton(b)).map(b=>({...b,largeSurface:!!b.bbox&&b.bbox.width>=(o.viewport?.width||1280)*.75&&b.bbox.height>=(o.viewport?.height||720)*.75}));
 return {...o,buttons,fixedButtons:(o.fixedButtons||[]).filter(b=>includeAuxiliary||b.available!==false&&!isAuxiliaryButton(b)),elementFilter:{enabled:!includeAuxiliary,visible:buttons.length,hidden:controls.length-buttons.length,unknownControls:'kept'}};
}
const xml=s=>String(s||'').toWellFormed().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
export async function renderButtonSheet(buttons,readCrop){
 if(!buttons.length)return null;
 const cellW=220,cellH=128,cols=Math.min(3,buttons.length),width=cols*cellW,height=Math.ceil(buttons.length/cols)*cellH,pieces=[];
 for(let i=0;i<buttons.length;i++){
  const b=buttons[i],left=i%cols*cellW,top=Math.floor(i/cols)*cellH;
  if(!b.largeSurface){
   const image=await sharp(await readCrop(b)).resize({width:cellW-16,height:78,fit:'inside',withoutEnlargement:true}).png().toBuffer(),meta=await sharp(image).metadata();
   pieces.push({input:image,left:left+Math.floor((cellW-meta.width)/2),top:top+30+Math.floor((78-meta.height)/2)});
  }
  const label=xml((b.id+' · '+(b.label||'Sin etiqueta')).slice(0,32)),footer=xml(b.largeSurface?'Superficie amplia; sin fondo':b.actionable===false?'Deshabilitado':b.family||b.source||'control');
  pieces.push({input:Buffer.from(`<svg width="${cellW}" height="${cellH}" xmlns="http://www.w3.org/2000/svg"><rect x="2" y="2" width="216" height="124" rx="7" fill="none" stroke="#506070"/><text x="10" y="20" fill="#eef5ff" font-size="13" font-family="sans-serif">${label}</text><text x="10" y="118" fill="#a9c2d4" font-size="11" font-family="sans-serif">${footer}</text></svg>`),left,top});
 }
 return sharp({create:{width,height,channels:3,background:'#101923'}}).composite(pieces).png().toBuffer();
}
