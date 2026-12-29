import {frameFor,fitted,type Viewport} from "./viewport";
// Orthographic software renderer. Its input is one indexed cortical surface,
// not a subject volume. Picking always returns a recorded vertex, not an ROI.
export type Mesh = {vertices:number[];faces:number[];leftCount:number};
export type Values = {values:(number|null)[];min:number;max:number};
export type View = {yaw:number; pitch:number; side:"both"|"left"|"right"};
export const views:View[]=[
 {yaw:0,pitch:0,side:"left"},
 {yaw:180,pitch:0,side:"right"},
 {yaw:270,pitch:90,side:"both"},
 {yaw:180,pitch:0,side:"left"},
 {yaw:0,pitch:0,side:"right"},
];

function invalid():never { throw new Error("Invalid map data"); }
export function prepareSurface(mesh:Mesh){
 const {vertices:v,faces:f,leftCount}=mesh;
 if(!Array.isArray(v)||!Array.isArray(f)||!v.length||!f.length||v.length%3||f.length%3||
   !Number.isSafeInteger(leftCount)||leftCount<1||leftCount>=v.length/3||
   v.length>450000||f.length>900000||!v.every(x=>Number.isFinite(x)&&Math.abs(x)<1000)||
   !f.every(x=>Number.isSafeInteger(x)&&x>=0&&x<v.length/3))invalid();
 const normals=new Float32Array(v.length);
 for(let i=0;i<f.length;i+=3){
   const a=f[i]*3,b=f[i+1]*3,c=f[i+2]*3;
   if ((a<3*leftCount)!==(b<3*leftCount)||(b<3*leftCount)!==(c<3*leftCount))invalid();
   const x=v[b]-v[a],y=v[b+1]-v[a+1],z=v[b+2]-v[a+2];
   const X=v[c]-v[a],Y=v[c+1]-v[a+1],Z=v[c+2]-v[a+2];
   for(const k of [a,b,c]){
     normals[k]+=y*Z-z*Y;normals[k+1]+=z*X-x*Z;normals[k+2]+=x*Y-y*X;
   }
 }
 for(let i=0;i<v.length;i+=3){
   const d=Math.hypot(normals[i],normals[i+1],normals[i+2])||1;
   normals[i]/=d;normals[i+1]/=d;normals[i+2]/=d;
 }
 return {...mesh,normals};
}
export type Surface=ReturnType<typeof prepareSurface>;
export function validateValues(data:Values,size:number){
 if(!Array.isArray(data.values)||data.values.length!==size)invalid();
 let lo=Infinity,hi=-Infinity;
 for(const x of data.values)if(x!==null){
   if(!Number.isFinite(x))invalid();
   lo=Math.min(lo,x);hi=Math.max(hi,x);
 }
 if(!Number.isFinite(data.min)||!Number.isFinite(data.max)||Math.abs(lo-data.min)>0.00001||
  Math.abs(hi-data.max)>0.00001||Math.max(Math.abs(lo),Math.abs(hi))===0)invalid();
 return data;
}
// Divergent data colours are separate from the app theme. Near zero is neutral.
export const missing=[133,138,145];
export const negative=[24,82,167], positive=[185,42,29], neutral=[221,223,225];
export function palette(value:number){
 const a=Math.min(1,Math.abs(value));
 const end=value<0?negative:positive;
 const mid=value<0?[59,159,206]:[246,153,55];
 const from=a<.5?neutral:mid, to=a<.5?mid:end;
 const amount=a<.5?2*a:2*(a-.5);
 return from.map((n,i)=>Math.round(n+(to[i]-n)*amount));
}
const colors=Array.from({length:1025},(_,i)=>palette((i-512)/512));
const rad=Math.PI/180;
export function paint(surface:Surface,map:Values,view:View,w:number,h:number,categories?:readonly (readonly number[])[],viewport:Viewport=fitted){
 const {vertices,faces,normals,leftCount}=surface;
 const max=Math.max(Math.abs(map.min),Math.abs(map.max));
 const count=vertices.length/3;
 const u=new Float32Array(count),v=new Float32Array(count),d=new Float32Array(count),light=new Float32Array(count);
 const ca=Math.cos(view.yaw*rad),sa=Math.sin(view.yaw*rad),cp=Math.cos(view.pitch*rad),sp=Math.sin(view.pitch*rad);
 const start=view.side==="right"?leftCount:0,end=view.side==="left"?leftCount:count;
 let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
 for(let i=start;i<end;i++){
   const j=i*3,x=vertices[j],y=vertices[j+1],z=vertices[j+2],a=-ca*x+sa*y;
   u[i]=-sa*x-ca*y; v[i]=sp*a-cp*z; d[i]=cp*a+sp*z;
   left=Math.min(left,u[i]);right=Math.max(right,u[i]);top=Math.min(top,v[i]);bottom=Math.max(bottom,v[i]);
   const nx=normals[j],ny=normals[j+1],nz=normals[j+2],dn=-ca*nx+sa*ny;
   const front=cp*dn+sp*nz;
   const shade=(.3*(sa*nx+ca*ny)+.43*(cp*nz-sp*dn)+.83*front)*Math.sign(front);
   light[i]=.6+.44*Math.max(0,shade);
 }
 if(!(right>left&&bottom>top))invalid();
 const base=.94*Math.min(w/(right-left),h/(bottom-top));
 // An oblique brain is not rectangular. Preserve the requested axes and
 // zoom unless a real raster leaves less than 8% of the viewport painted.
 // Move a sparse patch toward the centre before retreating along the pan.
 const projectedWidth=(right-left)*base, projectedHeight=(bottom-top)*base;
 const pixels=new Uint8ClampedArray(w*h*4),index=new Int32Array(w*h);
 const depth=new Float32Array(w*h);
 const frame=frameFor(w,h,projectedWidth,projectedHeight,viewport);
 const scale=base*frame.zoom;
 for(let i=start;i<end;i++){
   u[i]=(u[i]-(left+right)/2)*scale+frame.centerX;
   v[i]=(v[i]-(top+bottom)/2)*scale+frame.centerY;
 }
 function raster(shiftX:number,shiftY:number){
   index.fill(-1);depth.fill(-Infinity);
   let filled=0;

   for(let i=0;i<faces.length;i+=3){
     const a=faces[i],b=faces[i+1],c=faces[i+2];
     if(a<start||a>=end)continue;
     const x=u[a]+shiftX,y=v[a]+shiftY,bx=u[b]-u[a],by=v[b]-v[a],cx=u[c]-u[a],cy=v[c]-v[a];
     const area=bx*cy-by*cx;
     if(Math.abs(area)<1e-7)continue;
     const minX=Math.max(0,Math.ceil(Math.min(x,u[b]+shiftX,u[c]+shiftX))),maxX=Math.min(w-1,Math.floor(Math.max(x,u[b]+shiftX,u[c]+shiftX)));
     const minY=Math.max(0,Math.ceil(Math.min(y,v[b]+shiftY,v[c]+shiftY))),maxY=Math.min(h-1,Math.floor(Math.max(y,v[b]+shiftY,v[c]+shiftY)));
     for(let row=minY;row<=maxY;row++){
       for(let col=minX;col<=maxX;col++){
         const j=(col+row*w),s=((col-x)*cy-(row-y)*cx)/area,t=((row-y)*bx-(col-x)*by)/area;
         const r=1-s-t;if(Math.min(r,s,t)<-1e-6)continue;
         const z=d[a]*r+d[b]*s+d[c]*t;if(z<=depth[j])continue;
         depth[j]=z;
         const k=r>=s&&r>=t?a:s>=t?b:c;
         if(index[j]===-1)filled++;
         index[j]=k;
         const A=map.values[a],B=map.values[b],C=map.values[c];
         const value=A===null||B===null||C===null?map.values[k]:r*A+s*B+t*C;
         const tone=categories?.[k]??(value===null?missing:colors[Math.min(1024,Math.max(0,Math.round(512+512*value/max)))]);
         const l=light[a]*r+light[b]*s+light[c]*t;
         const offset=4*j;
         pixels[offset]=tone[0]*l;pixels[offset+1]=tone[1]*l;pixels[offset+2]=tone[2]*l;pixels[offset+3]=255;
       }
     }
   }
   return filled;
 }
 let actual=frame;
 let filled=raster(0,0);
 for(let attempt=0;filled<w*h*.08&&(actual.panX||actual.panY);attempt++){
   let panX=actual.panX*.7,panY=actual.panY*.7;
   if(attempt===0&&filled){
     let x=0,y=0;
     for(let j=0;j<index.length;j++)if(index[j]>=0){x+=j%w;y+=Math.floor(j/w);}
     panX=actual.panX+(w/2-x/filled)/projectedWidth;
     panY=actual.panY+(h/2-y/filled)/projectedHeight;
   }
   if(attempt>=3){panX=0;panY=0;}
   actual=frameFor(w,h,projectedWidth,projectedHeight,{zoom:frame.zoom,panX,panY});
   pixels.fill(0);
   filled=raster(actual.centerX-frame.centerX,actual.centerY-frame.centerY);
 }
 return {pixels,index,frame:actual};
}
