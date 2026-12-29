import fs from 'node:fs/promises';
import sharp from 'sharp';
export async function annotateImage(bytes,marks,{width,height,crop=null,sourceWidth=width,sourceHeight=height}={}){
 const boxes=marks.map(m=>{let r=m.rect||{x:m.x-.012,y:m.y-.018,w:.024,h:.036};let x=r.x*sourceWidth,y=r.y*sourceHeight,w=r.w*sourceWidth,h=r.h*sourceHeight;const region=crop||{left:0,top:0,width:sourceWidth,height:sourceHeight};x=(x-region.left)/region.width*width;y=(y-region.top)/region.height*height;w=w/region.width*width;h=h/region.height*height;if(x+w<0||y+h<0||x>width||y>height)return '';x=Math.max(0,x);y=Math.max(0,y);w=Math.min(w,width-x);h=Math.min(h,height-y);const color=m.ignored?'#889099':m.tried?'#f6b73c':'#24d58a',id=String(m.id).replace(/[^0-9×]/g,'').slice(0,3);return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${color}" stroke-width="1.5" ${m.ignored?'stroke-dasharray="3 3" opacity="0.55"':''}/>${m.ignored?'':`<rect x="${x}" y="${y}" width="24" height="18" rx="3" fill="#14241d"/><text x="${x+3}" y="${y+14}" fill="${color}" font-family="sans-serif" font-size="14" font-weight="bold">${id}</text>`}`;}).join('');
 return sharp(bytes).composite([{input:Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${boxes}</svg>`)}]).jpeg({quality:85}).toBuffer();
}
export async function visualImage(source,destination,width=768,crop=null,marks=[]){
 if(!Number.isSafeInteger(width)||width<384||width>1280)throw Error('Classifier image width must be 384..1280');
 const bytes=await fs.readFile(source);const original=await sharp(bytes).metadata();
 let pipeline=sharp(bytes),region=null;
 if(crop){const left=Math.max(0,Math.floor(crop.x)),top=Math.max(0,Math.floor(crop.y)),w=Math.min(original.width-left,Math.floor(crop.width)),h=Math.min(original.height-top,Math.floor(crop.height));if(![left,top,w,h].every(Number.isFinite)||w<64||h<64)throw Error('Invalid game crop');region={left,top,width:w,height:h};pipeline=pipeline.extract(region);}
 let output=pipeline.resize({width,withoutEnlargement:true});output=marks.length?output.png():output.jpeg({quality:82});let {data,info:result}=await output.toBuffer({resolveWithObject:true});if(marks.length)data=await annotateImage(data,marks,{width:result.width,height:result.height,crop:region,sourceWidth:original.width,sourceHeight:original.height});await fs.writeFile(destination,data);
 return {sourceWidth:original.width,sourceHeight:original.height,width:result.width,height:result.height,crop:region};
}
