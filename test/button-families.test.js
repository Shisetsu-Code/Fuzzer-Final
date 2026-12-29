import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{inspectPixiScene}=require('../vendor/button-browser/engine-detector.cjs');
function fixture(){
 const canvas={width:200,height:100},click=()=>{},scene={};
 const sprite=(x,extra)=>({children:[],interactive:true,_texture:{orig:{width:30,height:30}},transform:{worldTransform:{a:1,b:0,c:0,d:1,tx:x,ty:10}},...extra});
 const events=sprite(10,{name:'',_events:{pointertap:{fn:click}}});
 const handler=sprite(60,{name:'Feature',_buttonHandler:{_clickHandler:click}});
 const component=sprite(110,{_sceneNode:scene,_buttonHandler:{_clickHandler:click}});
 const binding={_node:scene,_name:'Extra chance',_onPress:click,_clickEvent:{type:'button_click'},_mouseDownEvent:{type:'button_mouse_down'},_mouseUpEvent:{type:'button_mouse_up'},_mouseMoveEvent:{type:'button_mouse_move'}};
 const root={children:[events,handler,component],_resourceManager:{_entityManager:{_root:{_sceneNode:{},_components:{'feature$control':binding}}}}};
 return {canvas,root,receiver:{renderer:{_lastObjectRendered:root,resolution:1},interactionDOMElement:canvas}};
}
test('families follow runtime bindings and preserve arbitrary feature names, independent of game IDs and coordinates',()=>{
 const f=fixture(),previous=globalThis.document;globalThis.document={elementFromPoint:()=>f.canvas};
 try{const r=inspectPixiScene.call(f.receiver,{content:{x:0,y:0,width:200,height:100},clip:{x:0,y:0,width:200,height:100},maxButtons:20},f.canvas);
 assert.deepEqual(r.buttons.map(b=>b.family),['pixi.events','pixi.handler','pixi.components']);assert.equal(r.buttons[2].label,'Extra chance');assert.equal(r.buttons[2].labelSource,'component');assert.equal(r.buttons[0].labelSource,'unknown');
 f.root.children[2].visible=false;const next=inspectPixiScene.call(f.receiver,{content:{x:0,y:0,width:200,height:100},clip:{x:0,y:0,width:200,height:100},maxButtons:20},f.canvas);assert.equal(next.buttons.length,2);
 }finally{globalThis.document=previous;}
});

test('explicit engine hit areas bound the control, not animated decorative children',()=>{
 const f=fixture(),node=f.root.children[0],previous=globalThis.document;node.hitArea={x:0,y:0,width:30,height:30};node.children=[{children:[],_texture:{orig:{width:150,height:70}},transform:{worldTransform:{a:1,b:0,c:0,d:1,tx:0,ty:0}}}];globalThis.document={elementFromPoint:()=>f.canvas};
 try{const r=inspectPixiScene.call(f.receiver,{content:{x:0,y:0,width:200,height:100},clip:{x:0,y:0,width:200,height:100},maxButtons:20},f.canvas);assert.equal(r.buttons[0].bbox.width,30);assert.equal(r.buttons[0].geometrySource,'hit-area');}finally{globalThis.document=previous;}
});
