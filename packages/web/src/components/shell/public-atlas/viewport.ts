// Offsets are fractions of the fitted cortical bounding box. They therefore
// remain meaningful when focus mode or a resize changes the canvas aspect.
export type Viewport = {zoom:number; panX:number; panY:number};
export const fitted:Viewport = {zoom:1, panX:0, panY:0};
export const maxZoom = 4;
export type Frame = {
  width:number; height:number; baseWidth:number; baseHeight:number;
  centerX:number; centerY:number; zoom:number; panX:number; panY:number;
};
type HitBuffer = {frame:Frame; index:Int32Array};
export type Pin = {vertex:number; x:number; y:number};
const clamp=(n:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,n));

export function limitViewport(v:Viewport):Viewport {
  if(![v.zoom,v.panX,v.panY].every(Number.isFinite))return fitted;
  const zoom=clamp(v.zoom,1,maxZoom);
  if(zoom===1)return fitted;
  // Keep both ends reachable. Actual coverage also depends on the view.
  const bound=(zoom-1)/2;
  const x=clamp(v.panX,-bound,bound),y=clamp(v.panY,-bound,bound);
  return {zoom,panX:x,panY:y};
}

export function frameFor(width:number,height:number,baseWidth:number,baseHeight:number,v:Viewport):Frame {
  const {zoom,panX,panY}=limitViewport(v);
  return {width,height,baseWidth,baseHeight,zoom,panX,panY,
    centerX:width/2+panX*baseWidth,centerY:height/2+panY*baseHeight};
}

export function zoomAround(v:Viewport,f:Frame,factor:number,x=.5,y=.5):Viewport {
  const zoom=clamp(v.zoom*factor,1,maxZoom);
  if(zoom===v.zoom)return v;
  const k=1-zoom/v.zoom;
  return limitViewport({zoom,panX:v.panX+k*((x-.5)*f.width/f.baseWidth-v.panX),
    panY:v.panY+k*((y-.5)*f.height/f.baseHeight-v.panY)});
}

export function panBy(v:Viewport,f:Frame,dx:number,dy:number):Viewport {
  return limitViewport({...v,panX:v.panX+dx*f.width/f.baseWidth,panY:v.panY+dy*f.height/f.baseHeight});
}

// x and y are fractions of the visible canvas, not CSS pixels.
export function pick(field:HitBuffer,x:number,y:number):Pin|undefined {
  if(!(x>=0&&x<1&&y>=0&&y<1))return;
  const {width,height}=field.frame;
  const col=Math.floor(x*width),row=Math.floor(y*height);
  const vertex=field.index[col+row*width];
  if(vertex>=0)return {vertex,x:(col+.5)/width,y:(row+.5)/height};
}

// Never substitute a neighbour, even if a formerly visible cortex folds
// out of view at a coarser raster resolution.
export function relocate(pin:Pin,from:Frame,to:HitBuffer):Pin|undefined {
  const {width,height,baseWidth,baseHeight,zoom,centerX,centerY}=to.frame;
  const x=centerX+(Math.floor(pin.x*from.width)-from.centerX)*zoom*baseWidth/(from.zoom*from.baseWidth);
  const y=centerY+(Math.floor(pin.y*from.height)-from.centerY)*zoom*baseHeight/(from.zoom*from.baseHeight);
  const direct=pick(to,(Math.round(x)+.5)/width,(Math.round(y)+.5)/height);
  if(direct?.vertex===pin.vertex)return direct;
  let best=Infinity,at=-1;
  for(let i=to.index.indexOf(pin.vertex);i>=0;i=to.index.indexOf(pin.vertex,i+1)){
    const score=(i%width-x)**2+(Math.floor(i/width)-y)**2;
    if(score<best){best=score;at=i;}
  }
  if(at<0)return;
  return {vertex:pin.vertex,x:(at%width+.5)/width,y:(Math.floor(at/width)+.5)/height};
}
