import type { AtlasCitation } from "../../chat/atlasCitationState";
import type { NetworkData } from "./networks";
import { draftCitation, type RecordInfo, type T } from "./records";
import { paint, views, type Surface, type Values, type View } from "./surface";
import { limitViewport, pick } from "./viewport";

export function sampleText(index:number, geometry:Surface, values:Values, map:RecordInfo, t:T){
  const metric=t(map.metricZh,map.metric);
  const left=index<geometry.leftCount;
  const value=values.values[index];
  const read=value==null?metric+" · "+t("这里没有可用读数","No reading here"):
    (metric+(value===0?" 0"+(map.provider?"":t("（近零或未映射）"," (near-zero or unmapped)")):" ≈ "+value));
  return "fsaverage5 · "+(left?t("左半球","Left"):t("右半球","Right"))+
    t("顶点 "," vertex ")+(left?index:index-geometry.leftCount)+t("（从 0 起）"," (zero-based)")+" · "+read;
}

export function quotePoint(index:number, geometry:Surface, values:Values, map:RecordInfo, reference:NetworkData, t:T){
  const parcel=reference.parcel(index);
  return sampleText(index,geometry,values,map,t)+(values.values[index]==null?"":t("（表面近似值）"," (surface estimate)"))+"\n"+
    reference.label(index,t)+(parcel?" · "+parcel.name:"")+" · Schaefer 2018 · DOI "+reference.doi+
    t("（功能参照，不代表激活）"," (functional reference, not activation)");
}

// The receipt locates an already confirmed citation. Never guess a location
// by scanning a message or by interpreting a rounded display value.
export function matchesReference(card:AtlasCitation,map:RecordInfo,geometry:Surface,values:Values,reference:NetworkData){
  const source=card.source;
  if(!source||!map.available||source.id!==map.id||typeof source.zh!=="boolean")return false;
  const {vertex,zh}=source;
  if(vertex!==null && (!Number.isSafeInteger(vertex)||vertex<0||vertex>=values.values.length||
     reference.leftCount!==geometry.leftCount||reference.labels.length!==values.values.length))return false;
  const quoted=vertex===null?"":quotePoint(vertex,geometry,values,map,reference,(cn,en)=>zh?cn:en);
  return card.text===draftCitation(map,quoted,zh);
}

type Vec = [number,number,number];
type Block = {lo:Vec;hi:Vec;faces:number[]};
const blocks = new WeakMap<Surface, [Block[],Block[]]>();

// Cull whole groups of nearby triangles before testing sight lines. The
// groups only accelerate the search. They never supply a displayed hit.
function partition(s:Surface){
  const cached=blocks.get(s);
  if(cached)return cached;
  const groups=[new Map<string,Block>(),new Map<string,Block>()];
  const p=s.vertices,f=s.faces;
  for(let i=0;i<f.length;i+=3){
    const a=f[i]*3;
    const g=groups[f[i]<s.leftCount?0:1];
    const key=Math.floor(p[a]/16)+","+Math.floor(p[a+1]/16)+","+Math.floor(p[a+2]/16);
    let block=g.get(key);
    if(!block){
      block={lo:[Infinity,Infinity,Infinity],hi:[-Infinity,-Infinity,-Infinity],faces:[]};
      g.set(key,block);
    }
    block.faces.push(i);
    for(let j=i;j<i+3;j++)for(let k=0;k<3;k++){
      const value=p[3*f[j]+k];
      block.lo[k]=Math.min(block.lo[k],value);
      block.hi[k]=Math.max(block.hi[k],value);
    }
  }
  const result:[Block[],Block[]]=[Array.from(groups[0].values()),Array.from(groups[1].values())];
  blocks.set(s,result);
  return result;
}

function visible(s:Surface,parts:Block[],origin:Vec,direction:Vec){
  const [x,y,z]=origin,[dx,dy,dz]=direction;
  const p=s.vertices,f=s.faces;
  for(const block of parts){
    let near=0,far=Infinity;
    for(let k=0;k<3;k++){
      const delta=direction[k],q=origin[k];
      if(Math.abs(delta)<1e-10){
        if(q<block.lo[k]||q>block.hi[k]){far=-1;break;}
      }else{
        const a=(block.lo[k]-q)/delta,b=(block.hi[k]-q)/delta;
        near=Math.max(near,Math.min(a,b));
        far=Math.min(far,Math.max(a,b));
      }
    }
    if(far<near)continue;
    // Two-sided ray/triangle intersection. Ignore only the origin surface.
    for(const i of block.faces){
      const a=f[i]*3,b=f[i+1]*3,c=f[i+2]*3;
      const ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2];
      const vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2];
      const hx=dy*vz-dz*vy,hy=dz*vx-dx*vz,hz=dx*vy-dy*vx;
      const det=ux*hx+uy*hy+uz*hz;
      if(Math.abs(det)<1e-9)continue;
      const sx=x-p[a],sy=y-p[a+1],sz=z-p[a+2];
      const u=(sx*hx+sy*hy+sz*hz)/det;
      if(u<0||u>1)continue;
      const qx=sy*uz-sz*uy,qy=sz*ux-sx*uz,qz=sx*uy-sy*ux;
      const v=(dx*qx+dy*qy+dz*qz)/det;
      if(v>=0&&u+v<=1&&(vx*qx+vy*qy+vz*qz)/det>1e-6)return false;
    }
  }
  return true;
}

function* angles(s:Surface,vertex:number):Generator<View>{
  const left=vertex<s.leftCount, side=left?"left":"right";
  yield views[left?0:1];
  yield views[left?3:4];
  yield {side,yaw:270,pitch:90};
  yield {side,yaw:270,pitch:-90};
  yield {side,yaw:90,pitch:0};
  yield {side,yaw:270,pitch:0};
  const [nx,ny,nz]=s.normals.slice(vertex*3,vertex*3+3);
  const unit=180/Math.PI;
  if(nx||ny||nz)yield {side,yaw:Math.atan2(ny,-nx)*unit,pitch:Math.atan2(nz,Math.hypot(nx,ny))*unit};
  // Incrementally cover the sphere, without assuming the sulcus opens
  // in the direction of a vertex's averaged normal.
  for(let i=1;i<=384;i++){
    let z=0;
    for(let n=i,b=.5;n;n>>=1,b/=2)if(n&1)z+=b;
    yield {side,yaw:(i*137.507764)%360,pitch:Math.asin(2*z-1)*unit};
  }
}

function direction(view:View):Vec{
  const rad=Math.PI/180,a=view.yaw*rad,b=view.pitch*rad;
  return [-Math.cos(a)*Math.cos(b),Math.sin(a)*Math.cos(b),Math.sin(b)];
}

// Calculate pan for a comfortable crop using the same orthographic basis as
// paint(). The final authority for selecting the point is the raster below.
function camera(s:Surface,v:View,q:Vec,zoom:number){
  const a=v.yaw*Math.PI/180,b=v.pitch*Math.PI/180;
  const ca=Math.cos(a),sa=Math.sin(a),cp=Math.cos(b),sp=Math.sin(b);
  const p=s.vertices, start=v.side==="left"?0:3*s.leftCount,end=v.side==="left"?3*s.leftCount:p.length;
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(let j=start;j<end;j+=3){
    const x=-sa*p[j]-ca*p[j+1],y=sp*(-ca*p[j]+sa*p[j+1])-cp*p[j+2];
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  const x=-sa*q[0]-ca*q[1],y=sp*(-ca*q[0]+sa*q[1])-cp*q[2];
  const dx=right-left,dy=bottom-top;
  if(!(dx>0&&dy>0))return;
  return limitViewport({zoom,panX:((left+right)/2-x)*zoom/dx,panY:((top+bottom)/2-y)*zoom/dy});
}

export function* locateSteps(s:Surface,m:Values,vertex:number,w:number,h:number){
  if(!Number.isSafeInteger(vertex)||vertex<0||vertex>=m.values.length||vertex>=s.vertices.length/3||
    !Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>1250||h>1000)return;
  const p=s.vertices,f=s.faces, a=vertex*3;
  const q:Vec=[p[a],p[a+1],p[a+2]];
  const samples:Vec[]=[q];
  // A real click may have hit the visible portion of a triangle whose
  // strongest vertex is hidden. Probe its interior with that same winner.
  for(let i=0;i<f.length;i++){
    if(f[i]!==vertex)continue;
    const j=i-i%3,b=3*f[j+(i+1)%3],c=3*f[j+(i+2)%3];
    samples.push([0,1,2].map(k=>.5*q[k]+.25*(p[b+k]+p[c+k])) as Vec);
  }
  if(samples.length===1)return;
  const parts=partition(s)[vertex<s.leftCount?0:1];
  let attempts=0,started=performance.now();
  for(const view of angles(s,vertex)){
    if(performance.now()-started>12){yield;started=performance.now();}
    const ray=direction(view);
    const candidate=samples.find(v=>visible(s,parts,v,ray));
    if(!candidate)continue;
    const viewport=camera(s,view,candidate,attempts?2.5:1.5);
    if(!viewport)continue;
    const field=paint(s,m,view,w,h,undefined,viewport);
    let best=-1,distance=Infinity;
    for(let i=field.index.indexOf(vertex);i>=0;i=field.index.indexOf(vertex,i+1)){
      const d=(i%w-w/2)**2+(Math.floor(i/w)-h/2)**2;
      if(d<distance){best=i;distance=d;}
    }
    if(best>=0){
      const pin=pick(field,(best%w+.5)/w,(Math.floor(best/w)+.5)/h);
      if(pin?.vertex===vertex)return {view,viewport,pin,field};
    }
    if(++attempts>=3)break;
    // Never schedule two full-resolution rasterizations in the same step.
    yield;
    started=performance.now();
  }
}

// Deterministic entry point for offline verification of the same search.
export function locateVertex(s:Surface,m:Values,vertex:number,w:number,h:number){
  const search=locateSteps(s,m,vertex,w,h);
  for(;;){
    const step=search.next();
    if(step.done)return step.value;
  }
}
