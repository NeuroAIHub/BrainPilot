import type {AtlasCitation} from "../../chat/atlasCitationState";
import {locateSteps,matchesReference,quotePoint,sampleText as sampleValue} from "./locate";
import {networkKey,type NetworkData} from "./networks";
import {useEffect,useId,useLayoutEffect,useRef,useState} from "react";
import {Download,RotateCcw,ChevronDown,Minus,Plus,Move,Scan,Maximize2,Minimize2,X} from "lucide-react";
import {paint,palette,missing,prepareSurface,validateValues,views,type Mesh,type Surface,type Values,type View} from "./surface";
import {byline,type RecordInfo,type T} from "./records";

import {fitted,maxZoom,panBy,pick,relocate,zoomAround,type Frame,type Pin,type Viewport} from "./viewport";
import "./viewport.css";

export type Assets={reference:NetworkData;mesh:()=>Promise<Mesh>;values:(id:string)=>Promise<Values>};
type Loaded={geometry:Surface;values:Values};
type Select=(text:string,vertex?:number,value?:number|null)=>void;
type Controls={focusMode?:boolean; onFocusMode?:()=>void; resetPick?:number;locate?:AtlasCitation;onLocated?:(ok:boolean)=>void};
type Picture=Controls & {reference:NetworkData;data:Loaded;map:RecordInfo;t:T;select:Select;unavailable:(reason:"load"|"hidden")=>void};
const num=(n:number)=>Number(n.toPrecision(4)).toString();

function wrap(ctx:CanvasRenderingContext2D,text:string,x:number,y:number,width:number,line:number) {
 let buffer="";
 for(const word of text.split(/(?<=[\s\u200b])|(?=[\u3400-\u9fff])/u)){
    if(buffer&&ctx.measureText(buffer+word).width>width){ctx.fillText(buffer,x,y);y+=line;buffer="";}
    buffer+=word;
 }
 if(buffer)ctx.fillText(buffer,x,y,width);
 return y;
}

function exportPNG(canvas:HTMLCanvasElement,map:RecordInfo,view:string,metric:string,extent:number,reference:NetworkData,network:boolean,oneSided:boolean,t:T){
 const image=document.createElement("canvas");
 image.width=1550;image.height=1390;
 const ctx=image.getContext("2d");
 if(!ctx)throw Error();
 ctx.fillStyle="#ffffff";ctx.fillRect(0,0,image.width,image.height);
 ctx.fillStyle="#202126";ctx.font="600 34px sans-serif";
 const subject=t(map.titleZh||map.title,map.title);
 ctx.fillText(network?t(reference.nameZh,reference.name):subject,48,60,1450);
 ctx.font="24px sans-serif";
 ctx.fillText(network?subject:t(map.descriptionZh,map.description),48,105,1450);
 ctx.font="26px sans-serif";
 ctx.fillText(view+"    ·    "+(network?t("网络标签，不代表激活强度","Network labels, not activation")+" · "+reference.credit:metric)+(!network&&map.id==="787866"?t(" · 原始标签不符，T 图或偏相关"," · Source labels differ: t / partial correlation"):""),48,151,1450);
 const r=Math.min(1470/canvas.width,780/canvas.height);
 ctx.drawImage(canvas,(image.width-canvas.width*r)/2,174+(780-canvas.height*r)/2,canvas.width*r,canvas.height*r);
 ctx.font="23px sans-serif";
 if(network){
   networkKey.forEach(([,cn,label,color],i)=>{
    const x=45+(i%4)*378,y=952+Math.floor(i/4)*43;
    ctx.fillStyle="rgb("+color.join(",")+")";ctx.fillRect(x,y,21,21);
    ctx.fillStyle="#262632";ctx.fillText(t(cn,label),x+33,y+20,330);
   });
   ctx.fillText(t("灰色 · 未标注","Gray · Unlabelled"),1212,1015);
 }else{
   const g=ctx.createLinearGradient(433,0,1117,0);
   for(let i=0;i<=4;i++)g.addColorStop(i/4,"rgb("+palette(oneSided?i/4:i/2-1).join(",")+")");
   ctx.fillStyle=g;ctx.fillRect(433,970,684,21);
   ctx.fillStyle="#262632";ctx.textAlign="center";
   for(const i of [-1,0,1])ctx.fillText(num(extent*(oneSided?(i+1)/2:i)),775+i*342,1025);
 }
 ctx.textAlign="left";
 const source="NeuroVault "+map.id+(map.doi?"    ·    DOI "+map.doi:t(" · 未列出论文 DOI"," · No paper DOI supplied"));
 ctx.fillText(network?t("分区 DOI ","Reference DOI ")+reference.doi+"   ·   "+reference.license:source,48,1070,1450);
 ctx.fillText(network?t("参照的研究图 · ","Aligned study · ")+source:byline(map),48,1117,1450);
 ctx.font="21px sans-serif";
 ctx.fillText((map.provider?"":"Brain Atlas · Gustavo Marcelino (MedHub)   /   ")+t("BrainPilot · fsaverage5 皮层表面（无选点标记）","BrainPilot · fsaverage5 cortical view (no point markers)"),48,1163,1450);
 ctx.fillText((map.license||"")+"   ·   "+(map.provider?map.url:map.sourceUrl),48,1205,1450);
 if(network){
   ctx.fillText("CBIG · "+reference.sourceUrl.split("/tree/")[1].slice(0,8)+" · fsaverage5 · "+reference.id,48,1254,1450);
   ctx.fillText(t(map.descriptionZh,map.description)+" · "+metric,48,1301,1450);
 }
 else {
   ctx.font="20px sans-serif";
   wrap(ctx,t(map.limitZh,map.limit),48,1243,1450,25);
   if(map.provider)ctx.fillText(t("原始集合 · ","Collection · ")+map.sourceUrl,48,1354,1430);
   if(map.coverage!=null&&map.coverage<1){
     ctx.fillStyle="rgb("+missing.join(",")+")";ctx.fillRect(48,1296,17,17);ctx.fillStyle="#262632";
     ctx.fillText(t("无读数","No reading"),78,1312);
   }
 }
 const link=document.createElement("a");
 link.download=(network?"Schaefer100-":map.provider?"":"BrainAtlas-")+"NeuroVault-"+map.id+".png";link.href=image.toDataURL("image/png");link.click();
}

type Gesture = {id:number; x:number; y:number; view:View; viewport:Viewport; pan:boolean; moved:boolean};

function Rendered({data,map,t,select,unavailable,reference,focusMode,onFocusMode,resetPick,locate:target,onLocated}:Picture){
 // One request per keyed view, even when the size or layer changes later.
 const request=useRef(target);
 const [locating,searching]=useState(!!target);
 const lastReset=useRef(resetPick);
 const drawn=useRef<{view:View;viewport:Viewport;network:boolean}>();
 const [network,showNetwork]=useState(false);
 const [view,setView]=useState<View>(views[0]);
 const [viewport,setViewport]=useState(fitted);
 const [move,setMove]=useState(false);
 const [picked,point]=useState<Pin>();
 const [cleared,notify]=useState(false);
 const [exportError,report]=useState(false);
 const canvas=useRef<HTMLCanvasElement>(null);
 const field=useRef<{frame:Frame;index:Int32Array}>();
 const gesture=useRef<Gesture>();
 const pending=useRef<number>();
 const pin=useRef<Pin>();
 const onSelect=useRef(select);
 const hint=useId();
 const {geometry,values}=data;
 const extent=Math.max(Math.abs(values.min),Math.abs(values.max));
 const oneSided=values.min>=0;
 const metric=t(map.metricZh,map.metric);
 const names=[t("左外侧","Left lateral"),t("右外侧","Right lateral"),t("顶面","Superior"),t("左内侧","Left medial"),t("右内侧","Right medial")];
 const preset=views.indexOf(view);
 const current=names[preset]??(view.side==="left"?t("左半球","Left hemisphere"):view.side==="right"?t("右半球","Right hemisphere"):t("双侧","Both hemispheres"))+
   " · "+Math.round(view.yaw)+"° / "+Math.round(view.pitch)+"°";
 const zoomed=viewport.zoom>1;
 const moving=move&&zoomed;
 const percent=Math.round(100*viewport.zoom)+"%";
 const pngTitle=zoomed?current+" · "+t("局部 ","Detail ")+percent:current;
 const focusLabel=focusMode?t("恢复侧栏","Show panels"):t("专注看图","Focus view");
 const controls=t("拖动旋转，滚轮缩放，按住 Shift 拖动平移。方向键旋转，Shift 加方向键平移，+ 和 − 缩放，Enter 选中心点，Home 重置。",
   "Drag or use arrows to rotate. Scroll or use + and − to zoom. Hold Shift to pan. Enter picks the centre. Home resets.");
 function sampleText(index:number){
   return sampleValue(index,geometry,values,map,t);
 }
 function quote(index:number){
   return quotePoint(index,geometry,values,map,reference,t);
 }
 function locate(next?:Pin){
   pin.current=next;
   point(next);
 }
 function publish(next?:Pin){
   notify(false);
   locate(next);
   if(next)onSelect.current(quote(next.vertex),next.vertex,values.values[next.vertex]);
   else onSelect.current("");
 }
 function stop(){
   if(pending.current!==undefined)cancelAnimationFrame(pending.current);
   pending.current=undefined;
   const active=gesture.current;
   if(canvas.current)delete canvas.current.dataset.gesture;
   gesture.current=undefined;
   if(active&&canvas.current?.hasPointerCapture(active.id))canvas.current.releasePointerCapture(active.id);
 }
 useLayoutEffect(()=>{onSelect.current=select;});
 useLayoutEffect(()=>{
   if(lastReset.current===resetPick)return;
   lastReset.current=resetPick;
   request.current=undefined;
   locate();notify(false);
 },[resetPick]);
 useEffect(()=>{
   if(!cleared)return;
   const timer=window.setTimeout(()=>notify(false),2600);
   return ()=>window.clearTimeout(timer);
 },[cleared]);
 useEffect(()=>{
   window.addEventListener("blur",stop);
   return ()=>{window.removeEventListener("blur",stop);stop();};
 },[]);
 useLayoutEffect(()=>{
   const el=canvas.current!;
   let scheduled:number|undefined;
   let search:ReturnType<typeof locateSteps>|undefined;
   let searchWidth=0,searchHeight=0;
   let active=true;
   function draw(){
     if(!active)return;
     const rect=el.getBoundingClientRect();
     if(!rect.width||!rect.height)return;
     const factor=Math.min(2,1250/rect.width,1000/rect.height);
     const w=Math.max(1,Math.round(rect.width*factor)),h=Math.max(1,Math.round(rect.height*factor));
     try{
       const ctx=el.getContext("2d");
       if(!ctx)throw Error("Canvas unavailable");
       const previousDraw=drawn.current;
       if(previousDraw?.view===view&&previousDraw.viewport===viewport&&previousDraw.network===network&&
          w===el.width&&h===el.height)return;
       const opening=request.current;
       const vertex=opening?.source?.vertex;
       if(!opening&&locating)searching(false);
       if(vertex!=null&&(!search||searchWidth!==w||searchHeight!==h)){
         search=locateSteps(geometry,values,vertex,w,h);
         searchWidth=w;searchHeight=h;
       }
       const step=search?.next();
       if(step&&!step.done){scheduled=requestAnimationFrame(draw);return;}
       const hit=step?.value;
       if(vertex!=null&&!hit){unavailable("hidden");return;}
       request.current=undefined;
       const angle=hit?.view??view;
       const crop=hit?.viewport??viewport;
       const result=hit?.field??paint(geometry,values,angle,w,h,network?reference.colors:undefined,crop);
       // Recover even on an unusual mesh/aspect ratio with no painted pixels.
       if(crop.zoom>1&&!result.index.some(i=>i>=0)){
         setViewport(fitted);setMove(false);return;
       }
       const rendered=result.frame;
       const nextCrop=rendered.panX===crop.panX&&rendered.panY===crop.panY?crop:
         {zoom:rendered.zoom,panX:rendered.panX,panY:rendered.panY};
       if(nextCrop!==viewport)setViewport(nextCrop);
       if(angle!==view)setView(angle);
       drawn.current={view:angle,viewport:nextCrop,network};
       Object.assign(el.dataset,{side:angle.side,yaw:angle.yaw,pitch:angle.pitch,zoom:rendered.zoom,
         panX:rendered.panX,panY:rendered.panY});
       const prev=field.current;
       field.current={frame:result.frame,index:result.index};
       if(w!==el.width)el.width=w;
       if(h!==el.height)el.height=h;
       const image=ctx.createImageData(w,h);image.data.set(result.pixels);
       ctx.putImageData(image,0,0);
       if(opening){
         searching(false);
         if(hit)publish(hit.pin);
         onLocated?.(true);
       }else if(prev&&pin.current){
         const next=relocate(pin.current,prev.frame,result);
         locate(next);
         if(!next){notify(true);onSelect.current("");}
       }
     }catch{field.current=undefined;onSelect.current("");unavailable("load");}
   }
   draw();
   const observer=new ResizeObserver(()=>{
     const r=el.getBoundingClientRect(),f=Math.min(2,1250/r.width,1000/r.height);
     if(r.width>0&&r.height>0&&(Math.round(r.width*f)!==el.width||Math.round(r.height*f)!==el.height)){
       if(scheduled!==undefined)cancelAnimationFrame(scheduled);
       stop();draw();
     }
   });
   observer.observe(el);
   return ()=>{
     active=false;
     if(scheduled!==undefined)cancelAnimationFrame(scheduled);
     observer.disconnect();
   };
 },[geometry,values,view,viewport,network,reference]);
 function zoom(factor:number,x=.5,y=.5){
   const f=field.current?.frame;
   if(!f||gesture.current||request.current)return;
   setViewport(v=>zoomAround(v,f,factor,x,y));
   if(factor<1&&viewport.zoom*factor<=1)setMove(false);
 }
 useLayoutEffect(()=>{
   const el=canvas.current!;
   function wheel(e:WheelEvent){
     if(e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||!e.deltaY||gesture.current)return;
     const r=el.getBoundingClientRect();
     if(!r.width||!r.height)return;
     e.preventDefault();
     const pixels=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?r.height:1);
     zoom(Math.exp(-Math.max(-160,Math.min(160,pixels))*.0025),
          (e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height);
   }
   el.addEventListener("wheel",wheel,{passive:false});
   return ()=>el.removeEventListener("wheel",wheel);
 });
 function restore(v:View){
   stop();publish();setViewport(fitted);setView(v);setMove(false);report(false);
 }
 function turn(v:View,dx:number,dy:number){
   setView({...v,yaw:((v.yaw+dx)%360+360)%360,pitch:Math.max(-90,Math.min(90,v.pitch+dy))});
 }
 function drag(g:Gesture,dx:number,dy:number){
   const f=field.current?.frame, rect=canvas.current?.getBoundingClientRect();
   if(!f||!rect?.width||!rect.height)return;
   if(g.pan)setViewport(panBy(g.viewport,f,dx/rect.width,dy/rect.height));
   else turn(g.view,dx*.48,dy*.48);
 }
 function handlePointer(e:React.PointerEvent<HTMLCanvasElement>,finish:boolean){
   const g=gesture.current;
   if(!g||g.id!==e.pointerId)return;
   const dx=e.clientX-g.x,dy=e.clientY-g.y;
   if(!g.moved&&Math.hypot(dx,dy)>4){
     g.moved=true;
     if(!g.pan)publish();
   }
   if(finish){
     stop();
     if(g.moved){drag(g,dx,dy);return;}
     const rect=e.currentTarget.getBoundingClientRect();
     if(field.current)publish(pick(field.current,(e.clientX-rect.x)/rect.width,(e.clientY-rect.y)/rect.height));
   }else if(g.moved){
     if(pending.current!==undefined)cancelAnimationFrame(pending.current);
     pending.current=requestAnimationFrame(()=>{pending.current=undefined;drag(g,dx,dy);});
   }
 }
 function keyDown(e:React.KeyboardEvent<HTMLCanvasElement>){
   if(e.nativeEvent.isComposing||e.ctrlKey||e.metaKey||e.altKey)return;
   const key=e.key,f=field.current;
   if(key==="Escape"&&gesture.current){stop();e.preventDefault();e.stopPropagation();return;}
   if(!f||gesture.current||request.current)return;
   if(key==="Home")restore(views[0]);
   else if(key==="0"){setViewport(fitted);setMove(false);}
   else if(key==="+"||key==="="||key==="-")zoom(key==="-" ? .8 : 1.25,picked?.x,picked?.y);
   else if(key==="Enter"||key===" ")publish(pick(f,.5,.5));
   else if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(key)){
     const x=key==="ArrowLeft"?-1:key==="ArrowRight"?1:0;
     const y=key==="ArrowUp"?-1:key==="ArrowDown"?1:0;
     if(moving||e.shiftKey)setViewport(panBy(viewport,f.frame,x*.06,y*.06));
     else {publish();turn(view,x*10,-y*10);}
   }else return;
   e.preventDefault();e.stopPropagation();
 }
 const moveLabel=t("移动","Move");
 const clearLabel=t("清除选点","Clear point");
 const zoomOut=t("缩小","Zoom out"),zoomIn=t("放大","Zoom in"),fitLabel=t("适配画面","Fit to view");
 return <>
   <div className="map-layers" style={locating?{visibility:"hidden"}:undefined}>
    <div role="group" aria-label={t("显示图层","Display layer")}>
     {[false,true].map(v=><button key={String(v)} type="button" aria-pressed={network===v}
       onClick={()=>{if(v!==network){stop();showNetwork(v);publish(pin.current);}}}>
       {v?t("功能分区","Parcels"):t("研究图","Study map")}</button>)}
    </div>
    <div className="map-view-choice"><select aria-label={t("视角","View")} value={preset} onChange={e=>restore(views[Number(e.target.value)])}>
      {preset===-1&&<option value={-1} disabled>{t("自定视角","Custom view")}</option>}
      {names.map((name,i)=><option key={i} value={i}>{name}</option>)}
    </select><ChevronDown aria-hidden="true" size={14}/></div>
    <button className="map-focus-toggle" type="button" aria-label={focusLabel} title={focusLabel}
      aria-pressed={focusMode} onClick={()=>{stop();onFocusMode?.();}}>
      {focusMode?<Minimize2 size={16}/>:<Maximize2 size={16}/>}<span>{focusLabel}</span>
    </button>
   </div>
   <div className="map-canvas-area" data-moving={moving}>
    <span className="map-keys" id={hint}>{controls}</span>
    {locating&&<p className="map-locating" role="status">{t("正在定位原图…","Locating the cited map…")}</p>}
    <canvas style={locating?{visibility:"hidden"}:undefined} data-atlas={map.id} data-layer={network?"parcels":"study"} tabIndex={0} ref={canvas} role="img" aria-label={(network?reference.name:map.title)+" · "+current+" · "+percent}
      aria-describedby={hint} onKeyDown={keyDown} onBlur={stop}
      onPointerDown={e=>{
        if(e.button!==0||!e.isPrimary||gesture.current)return;
        e.currentTarget.focus({preventScroll:true});
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.dataset.gesture="1";
        gesture.current={id:e.pointerId,x:e.clientX,y:e.clientY,view,viewport,pan:moving||e.shiftKey,moved:false};
      }}
      onPointerMove={e=>handlePointer(e,false)} onPointerUp={e=>handlePointer(e,true)}
      onLostPointerCapture={e=>{if(gesture.current?.id===e.pointerId)stop();}}
      onPointerCancel={e=>{if(gesture.current?.id===e.pointerId)stop();}}/>
    <i className="map-crosshair" aria-hidden="true"/>
    {picked&&<i className="map-pin" data-vertex={picked.vertex} aria-hidden="true" style={{left:picked.x*100+"%",top:picked.y*100+"%"}}/>}
    {cleared&&<span className="map-cleared" role="status">{t("选点已移出视图，已清除","Point no longer visible. Selection cleared.")}</span>}
   </div>
   <div className="map-navigation" style={locating?{visibility:"hidden"}:undefined}>
     <div className="map-zoom" role="group" aria-label={t("缩放与移动","Zoom and pan")}>
      <button type="button" aria-label={zoomOut} title={zoomOut} disabled={!zoomed} onClick={()=>zoom(.8,picked?.x,picked?.y)}><Minus size={16}/></button>
      <span>{percent}</span>
      <button type="button" aria-label={zoomIn} title={zoomIn} disabled={viewport.zoom>=maxZoom} onClick={()=>zoom(1.25,picked?.x,picked?.y)}><Plus size={16}/></button>
      <button type="button" aria-label={moveLabel} aria-pressed={moving} disabled={!zoomed}
       title={zoomed?t("移动图像，可按住 Shift 拖动","Move the map or hold Shift and drag"):t("放大后可以移动","Zoom in to move")}
       onClick={()=>setMove(!moving)}><Move size={16}/></button>
      <button type="button" aria-label={fitLabel} title={fitLabel} disabled={!zoomed}
       onClick={()=>{setViewport(fitted);setMove(false);}}><Scan size={16}/></button>
      <button type="button" className="map-home" title={t("回到左外侧","Reset to left lateral")} aria-label={t("重置视角","Reset view")}
       onClick={()=>restore(views[0])}><RotateCcw size={15}/></button>
     </div>
     {focusMode&&picked?<div className="map-focus-pick" role="status"><span>
       <b>{reference.label(picked.vertex,t)}</b> · {sampleText(picked.vertex)}</span>
       <button type="button" aria-label={clearLabel} title={clearLabel} onClick={()=>publish()}><X size={16}/></button></div>
      :<small className="map-gesture-hint" title={controls}>
        <span aria-hidden="true">{t("点击取值 · 拖动旋转","Click to sample · Drag to rotate")}</span>
        {picked?(moving?t("拖动平移","Drag to pan"):t("拖动旋转","Drag to rotate")):
         (moving?t("点击取值 · 拖动平移","Click to sample · Drag to pan"):t("点击取值 · 拖动旋转","Click to sample · Drag to rotate"))}
       </small>}
   </div>
   <div className="map-scale" style={locating?{visibility:"hidden"}:undefined}>
     <div><span>{network?t("功能参照 · 颜色不表示强度","Reference only · Not a score"):metric}</span>
     {!network&&map.coverage!=null&&map.coverage<1&&<small className="map-missing"><i style={{backgroundColor:"rgb("+missing.join(",")+")"}}/>{t("无读数","No reading")}</small>}
     <button type="button" onClick={()=>{
       try{exportPNG(canvas.current!,map,pngTitle,metric,extent,reference,network,oneSided,t);}catch{report(true);}
     }}><Download size={14}/>{picked?t("导出 PNG（无标记）","Save PNG (no marker)"):t("导出 PNG","Save PNG")}</button></div>
     {network?<section className="map-networks">
       {networkKey.map(([code,cn,en,color])=><span key={code}>
        <i style={{backgroundColor:"rgb("+color.join(",")+")"}}/>{t(cn,en)}</span>)}
       <span><i style={{backgroundColor:"rgb(202,205,209)"}}/>{t("未标注","Unlabelled")}</span></section>:<>
    <div className="map-ramp" style={{backgroundImage:"linear-gradient(90deg,"+(oneSided?[0,.25,.5,.75,1]:[-1,-.5,0,.5,1]).map(x=>"rgb("+palette(x).join(",")+")").join(",")+")"}}/>
     <div className="map-ticks"><span>{oneSided?0:num(-extent)}</span><span>{oneSided?num(extent/2):0}</span><span>{oneSided?"":"+"}{num(extent)}</span></div></> }
     {exportError&&<p role="alert">{t("未能导出，请重试。","Could not save. Please retry.")}</p>}
   </div>
 </>;
}

type SurfaceProps=Controls & {map:RecordInfo;t:T;assets:Assets;select:Select};
type Failure="load"|"different"|"hidden";

function SurfaceRequest({map,t,assets,select,...controls}:SurfaceProps){
 const [data,setData]=useState<Loaded>();
 const [failed,fail]=useState<Failure>();
 const [attempt,retry]=useState(0);
 const initial=useRef(controls.locate);
 const callback=useRef(controls.onLocated);
 useLayoutEffect(()=>{callback.current=controls.onLocated;});
 useEffect(()=>{
   if(failed&&initial.current)callback.current?.(false);
 },[failed]);
 useEffect(()=>{
   if(!map.available)return;
   let active=true;
   const card=initial.current;
   if(card&&card.source?.id!==map.id){fail("different");return;}
   Promise.all([assets.mesh(),assets.values(map.id)]).then(([mesh,record])=>{
     if(!active)return;
     const geometry=prepareSurface(mesh);
     const values=validateValues(record,geometry.vertices.length/3);
     if(card&&!matchesReference(card,map,geometry,values,assets.reference)){
       fail("different");return;
     }
     setData({geometry,values});
   }).catch(()=>{if(active)fail("load");});
   return ()=>{active=false;};
 },[attempt,assets,map]);
 if(!map.available)return <div className="map-state">{t("这张图只收录了出处。请从来源查看原图。","Only the citation is available here. Open the source to see the map.")}</div>;
 if(failed)return <div className="map-state" role="alert">
    <p>{failed==="different"?t("这条引用与当前图源或读数不符，无法核对原位置。","The source or reading has changed. This location could not be verified."):
       failed==="hidden"?t("当前视角未能显示原顶点。请调整窗口后重试，或返回对话。","The original vertex is not visible. Resize and retry, or return to chat."):
       t("图像无法读取，出处仍可查阅。","Map unavailable. The citation is still available.")}</p>
    <button type="button" onClick={()=>{fail(undefined);setData(undefined);retry(x=>x+1);}}>{t("重试","Retry")}</button></div>;
 if(!data)return <div className="map-state" role="status">{t("正在载入表面图…","Loading the cortical surface…")}</div>;
 return <Rendered {...controls} locate={initial.current} onLocated={ok=>{
    initial.current=undefined;callback.current?.(ok);
 }} reference={assets.reference} {...{data,map,t,select}} unavailable={fail}/>;
}

export function AtlasSurface(props:SurfaceProps){
 return <SurfaceRequest key={props.map.id} {...props}/>;
}
