import {describe,it,expect} from "vitest";
import {assets} from "../components/shell/public-atlas/catalog";
import {paint,prepareSurface,views} from "../components/shell/public-atlas/surface";
import {fitted,frameFor,limitViewport,panBy,pick,relocate,zoomAround} from "../components/shell/public-atlas/viewport";

const frame=frameFor(200,100,170,90,fitted);

describe("cortical viewport",()=>{
 it("scales around the pointer, returns to fit, and bounds extreme drags",()=>{
  const enlarged=zoomAround(fitted,frame,2,.6,.4);
  expect(enlarged.zoom).toBe(2);
  expect(enlarged.panX*170).toBeCloseTo(-20);
  expect(enlarged.panY*90).toBeCloseTo(10);
  expect(zoomAround(enlarged,frame,.5,.6,.4)).toEqual(fitted);
  const diagonal=panBy(enlarged,frame,500,-500);
  expect(diagonal.panX).toBeGreaterThan(0);
  expect(diagonal.panY).toBeLessThan(0);
  expect(diagonal).toEqual({zoom:2,panX:.5,panY:-.5});
  expect(panBy(fitted,frame,1,1)).toEqual(fitted);
  expect(zoomAround(fitted,frame,300).zoom).toBe(4);
  expect(limitViewport({zoom:NaN,panX:0,panY:1})).toEqual(fitted);
 });
 it("rejects points beyond each edge without wrapping into another scanline",()=>{
  const field={frame:frameFor(4,2,3,2,fitted),index:Int32Array.from([1,2,3,4,5,-1,7,8])};
  for(const [x,y] of [[1,0],[-.01,.75],[.5,1],[.5,-1],[NaN,0],[.26,.51]]){
   expect(pick(field,x,y)).toBeUndefined();
  }
  expect(pick(field,.999,.999)?.vertex).toBe(8);
  expect(pick(field,0,0)?.vertex).toBe(1);
 });
 it("does not use the old pixel or a neighbouring vertex after cropping",()=>{
  const f=frameFor(4,2,3,2,fitted);
  const initial=pick({frame:f,index:Int32Array.from([5,2,3,4,5,6,7,8])},.3,.1)!;
  const field={frame:f,index:Int32Array.from([5,3,2,4,5,6,7,8])};
  const next=relocate(initial,f,field)!;
  expect(pick(field,next.x,next.y)?.vertex).toBe(2);
  field.index[2]=4;
  expect(relocate(initial,f,field)).toBeUndefined();
 });
 it("matches a true crop of the same geometry rendered on a twice-sized grid",async()=>{
  const surface=prepareSurface(await assets.mesh()), m=await assets.values("50291");
  const tiny=paint(surface,m,views[0],180,130,undefined,{zoom:2,panX:0,panY:0});
  const large=paint(surface,m,views[0],360,260);
  let hits=0,disagree=0;
  for(let y=0;y<130;y++)for(let x=0;x<180;x++){
   const v=tiny.index[y*180+x];
   if(v>=0)hits++;
   if(v!==large.index[(y+65)*360+x+90])disagree++;
  }
  expect(hits).toBeGreaterThan(20000);
  // Floating-point rounding of projected triangle edges can change a boundary pixel.
  expect(disagree).toBeLessThan(5);
 });
 it("preserves the selected vertex through zoom, focus resize and layer switch",async()=>{
  const surface=prepareSurface(await assets.mesh()), m=await assets.values("50291");
  const layer=assets.reference.colors;
  const original=paint(surface,m,views[0],610,400);
  const i=original.index.indexOf(7295);
  expect(i).toBeGreaterThanOrEqual(0);
  let marker=pick(original,(i%610+.5)/610,(Math.floor(i/610)+.5)/400)!;
  let prev=original;
  const zoom=zoomAround(fitted,original.frame,2,marker.x,marker.y);
  for(const [w,h,colors] of [[610,400,undefined],[1080,520,undefined],[1080,520,layer],[610,400,layer]] as const){
   const next=paint(surface,m,views[0],w,h,colors,zoom);
   marker=relocate(marker,prev.frame,next)!;
   expect(pick(next,marker.x,marker.y)?.vertex).toBe(7295);
   expect(m.values[marker.vertex]).toBe(-20.271724);
   expect(assets.reference.parcel(marker.vertex)?.id).toBe(12);
   prev=next;
  }
 });
 it.each(views.map((view,i)=>({view,i})))("keeps a visible surface after extreme pans at preset $i",async({view})=>{
  const surface=prepareSurface(await assets.mesh()), m=await assets.values("65133");
  for(const panX of [-300,300])for(const panY of [-300,300]){
   const p=paint(surface,m,view,180,140,undefined,{zoom:4,panX,panY});
   expect(p.index.filter(v=>v>=0).length).toBeGreaterThanOrEqual(p.index.length*.08);
   expect(p.index.every(v=>v<0||view.side==="both"||((v<10242)===(view.side==="left")))).toBe(true);
  }
 });
 it("does not lose the cortex at a rotated corner during a 4x diagonal pan",async()=>{
  const surface=prepareSurface(await assets.mesh()),m=await assets.values("50291");
  for(const [w,h] of [[355,340],[1000,873]]){
   const p=paint(surface,m,{side:"left",yaw:119,pitch:32},w,h,undefined,{zoom:4,panX:1.5,panY:-1.5});
   expect(p.index.filter(v=>v>=0).length).toBeGreaterThanOrEqual(p.index.length*.08);
  }
 });
 it("keeps real edge vertices reachable with pointer-anchored zoom",async()=>{
  const surf=prepareSurface(await assets.mesh()),m=await assets.values("50291");
  const w=520,h=390;
  for(const view of views){
   const fit=paint(surf,m,view,w,h);
   const edges=[-1,-1,-1,-1];
   fit.index.forEach((v,i)=>{
    if(v<0)return;
    if(edges[0]<0||i%w<edges[0]%w)edges[0]=i;
    if(edges[1]<0||i%w>edges[1]%w)edges[1]=i;
    if(edges[2]<0)edges[2]=i;
    edges[3]=i;
   });
   for(const cell of edges){
    const p=pick(fit,(cell%w+.5)/w,(Math.floor(cell/w)+.5)/h)!;
    const zoom=zoomAround(fitted,fit.frame,4,p.x,p.y);
    const detail=paint(surf,m,view,w,h,undefined,zoom);
    const next=relocate(p,fit.frame,detail);
    expect(next?.vertex).toBe(p.vertex);
   }
  }
 });
});
