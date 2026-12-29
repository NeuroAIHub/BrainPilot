import {useLayoutEffect,useRef,useState} from "react";
import {ArrowLeft, Check, ChevronRight, Copy, FilePlus, Crosshair, X} from "lucide-react";
import {citation,draftCitation,type RecordInfo,type T} from "./records";
import type {AtlasCitation} from "../../chat/atlasCitationState";
import type {NetworkData} from "./networks";
import {Details,Paper} from "./MapDetails";

export type Ticket={apply:(signal:AbortSignal)=>Promise<boolean>};
export type Review=((card:AtlasCitation)=>Ticket|null)&{alreadyAdded?:(text:string)=>boolean};
export type Point={text:string;vertex?:number;value?:number|null};
type Props={map:RecordInfo;t:T;review?:Review;point:Point;zh:boolean;reference:NetworkData;clear:()=>void};


// Read only the adjacent public surface. Neither the whole document nor
// another canvas (e.g. a workspace waveform) is eligible as a thumbnail.
function makeCard(props:Props,text:string,section:HTMLElement|null):AtlasCitation{
 const {map,t,point,reference}=props;
 const {vertex,value}=point;
 const title=t(map.titleZh||map.title,map.title);
 const metric=t(map.metricZh,map.metric);
 const origin=map.provider==="NeuroVault"||(!map.provider&&map.available)
   ?"NeuroVault "+map.id:map.provider||"Brain Atlas #"+map.id;
 let detail=origin+" · "+(map.available?metric:t("仅出处","Citation only"));
 if(vertex!==undefined&&value!==undefined){
   const side=vertex<reference.leftCount?t("左半球","Left"):t("右半球","Right");
   const network=reference.parcel(vertex);
   const label=network?t(network.networkZh,network.network)+t(" · 分区 "," · Parcel ")+network.id:t("未标注分区","Unlabelled");
   const stat=value===null?t("无读数","No reading"):value===0?
      metric+(map.provider?" 0":t(" 0（近零或未映射）"," 0 (near-zero or unmapped)")):metric+" ≈ "+Number(value.toPrecision(4));
   detail=[side,label,stat].join(" · ");
 }
 if(map.id==="787866")detail+=" · "+t("来源标注有分歧","Source labels differ");
 const card={title,detail,text,source:{id:map.id,zh:props.zh,vertex:point.vertex??null}};
 if(!map.available)return card;
 const container=section?.parentElement?.querySelector(".map-display .map-canvas-area");
 const surface=container?.querySelector("canvas");
 const pin=container?.querySelector<HTMLElement>(".map-pin");
 if(!surface||surface.dataset.atlas!==map.id||!surface.width||!surface.height||
   pin?.dataset.vertex!==vertex?.toString())return card;
 try{
   const icon=document.createElement("canvas");
   icon.width=160;icon.height=112;
   const ctx=icon.getContext("2d");if(!ctx)return card;
   const scale=Math.min(icon.width/surface.width,icon.height/surface.height);
   const w=surface.width*scale,h=surface.height*scale,x=(icon.width-w)/2,y=(icon.height-h)/2;
   ctx.drawImage(surface,x,y,w,h);
   if(pin){
     const u=parseFloat(pin.style.left)/100,v=parseFloat(pin.style.top)/100;
     if(!(u>=0&&u<=1&&v>=0&&v<=1))return card;
     ctx.beginPath();ctx.arc(x+u*w,y+v*h,7,0,2*Math.PI);
     ctx.strokeStyle="#17222c";ctx.lineWidth=7;ctx.stroke();
     ctx.strokeStyle="white";ctx.lineWidth=4;ctx.stroke();
   }
   return {...card,image:icon.toDataURL("image/png")};
 }catch{return card;}
}

function ReadingAt({map,t,reference,point,clear}:Props){
 const {vertex,value}=point;
 if(vertex===undefined||value===undefined)return null;
 const left=vertex<reference.leftCount;
 const parcel=reference.parcel(vertex);
 return <section className="map-measurement" role="status">
   <div>
    <h3><Crosshair size={16} aria-hidden="true"/>{t("选点读数","Selected point")}</h3>
    <button type="button" aria-label={t("清除选点","Clear point")} onClick={clear}><X size={16}/></button>
   </div>
   <p className="map-score">{value===null?<b>{t("这里没有可用读数","No reading here")}</b>:
     <><b>{value===0?"0":"≈ "+Number(value.toPrecision(4))}</b><span>{t(map.metricZh,map.metric)}</span></>}
   </p>
   {value===0&&!map.provider&&<p>{t("近零或未映射","Near zero or unmapped")}</p>}
   <p className="map-assignment">
     <strong>{parcel?t(parcel.networkZh,parcel.network):t("未标注分区","Unlabelled")}</strong>
     <span>{left?t("左半球","Left"):t("右半球","Right")}{parcel?" · "+t("分区 ","Parcel ")+parcel.id:""}</span>
   </p>
   <p>Schaefer 2018</p>
 </section>;
}

export function MapSource(props:Props){
 const {map,t,reference,review,point,zh}=props;
 const [preview,setPreview]=useState<Ticket|null>();
 const [copied,copy]=useState<"done"|"manual">();
 const [saving,lock]=useState(false);
 const [failed,fail]=useState(false);
 const [more,details]=useState(false);
 const undo=useRef<HTMLButtonElement>(null);
 const primary=useRef<HTMLButtonElement>(null);
 const section=useRef<HTMLElement>(null);
 const toggle=useRef<HTMLButtonElement>(null);
 const back=useRef<HTMLButtonElement>(null);
 const open=preview!==undefined;
 const scroller=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
   if(open)return;
   scroller.current?.scrollTo(0,0);
   if(more)back.current?.focus({preventScroll:true});
 },[open,more]);
 const text=draftCitation(map,point.text,zh);
 const full=citation(map,point.text,zh);
 const request=useRef<AbortController>();
 useLayoutEffect(()=>()=>request.current?.abort(),[]);
 function close(){
   setPreview(undefined);fail(false);
   requestAnimationFrame(()=>primary.current?.focus());
 }
 function hideDetails(){
   details(false);requestAnimationFrame(()=>toggle.current?.focus({preventScroll:true}));
 }
 useLayoutEffect(()=>{
   if(!open&&!more)return;
   if(open)undo.current?.focus();
   const root=section.current?.closest("dialog")??section.current?.closest(".map-browser");
   function key(event:Event){
     const e=event as KeyboardEvent;
     if (e.key === "Escape" && !e.isComposing && !(e.target instanceof HTMLInputElement) &&
         !(e.target instanceof HTMLCanvasElement && e.target.dataset.gesture)) {
       e.preventDefault();e.stopPropagation();
       if(open){if(!saving)close();}else hideDetails();
     }
   }
   root?.addEventListener("keydown",key,true);
   return ()=>root?.removeEventListener("keydown",key,true);
 },[open,saving,more]);
 async function add(){
   if(!preview||saving||request.current)return;
   lock(true);
   const ctrl=request.current=new AbortController();
   const ok=await preview.apply(ctrl.signal).catch(()=>false);
   if(!ok&&!ctrl.signal.aborted){fail(true);lock(false);request.current=undefined;}
 }
 return <aside className="map-source" ref={section} aria-label={t("出处","Source")}>
   {open?<div className="map-review">
     <h3>{t("将加入原对话的文字","Citation for your original draft")}</h3>
     <pre tabIndex={0}>{text}</pre>
     {failed||!preview?<p role="alert">{t("请检查原对话或草稿，已有相同引用时无需再加。","Check your original draft. An identical citation cannot be added twice.")}</p>:
       <p>{t("仅把这些文字加入草稿。缩略图不发送，可在对话中编辑或移除。","Only this text goes in the draft. The preview image stays here. Edit or remove it in chat.")}</p>}
     <div className="map-actions">
       <button type="button" ref={undo} disabled={saving} onClick={close}>{t("取消","Cancel")}</button>
       <button type="button" className="map-primary" disabled={!preview||saving||failed} onClick={()=>void add()}>
        {saving?t("正在核对…","Checking…"):t("确认加入草稿","Confirm and add to draft")}
       </button>
     </div></div>:<>
       <div className="map-source-content" ref={scroller}>
         {more?<button type="button" ref={back} className="map-back" onClick={hideDetails}><ArrowLeft size={16}/>{t("返回概览","Back to overview")}</button>:<ReadingAt {...props}/>}
         {more&&point.vertex!==undefined&&<div className="map-evidence">
           <h3>{t("投影值与分区","Value and parcel")}</h3>
           <p>{point.text}</p>
         </div>}
         <Paper {...props}/>
         {map.available&&<p className="map-limit">{t(map.limitZh,map.limit)}</p>}
         {map.available&&!more?<button type="button" ref={toggle} className="map-details-toggle" onClick={()=>details(true)}>
          {t("来源与解读","Sources and interpretation")}<ChevronRight size={15}/></button>:
          <Details {...{map,reference,t}}/>}
       </div>
       <div className="map-source-footer">
        {copied==="manual"&&<textarea readOnly aria-label={t("手动复制引用","Copy citation manually")} ref={n=>n?.select()} value={full}/>}
        <small>{t("仅供研究，不用于个人诊断。","For research only. Not for diagnosis.")}</small>
        <div className="map-actions">
         {review?.alreadyAdded?.(text)?<span className="map-cited"><Check size={15} aria-hidden="true"/>
          {t("已在草稿","In draft")}</span>:review&&<button ref={primary} className="map-primary" type="button" onClick={()=>setPreview(review(makeCard(props,text,section.current)))}>
          <FilePlus size={15}/>{t("带回原对话","Bring to chat")}</button>}
         <button type="button" onClick={async()=>{
           try{await navigator.clipboard.writeText(full);copy("done");}catch{copy("manual");}
         }}>{copied==="done"?<Check size={15}/>:<Copy size={15}/>}{copied==="done"?t("已复制","Copied"):t("复制引用","Copy citation")}</button>
        </div>
       </div>
    </>}
 </aside>;
}
