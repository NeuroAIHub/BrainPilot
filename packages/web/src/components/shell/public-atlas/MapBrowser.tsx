import {useEffect,useLayoutEffect,useRef,useState} from "react";
import type {AtlasCitation} from "../../chat/atlasCitationState";
import {ArrowLeft, SearchX} from "lucide-react";
import {AtlasSurface,type Assets} from "./AtlasSurface";
import {MapCatalog,listFor,type Filter} from "./MapCatalog";
import {MapSource,type Review,type Point} from "./MapSource";
import {Link,Reading} from "./MapDetails";
import type {Catalog,RecordInfo,T} from "./records";
import "./maps.css";
export type {Ticket} from "./MapSource";

type Props={locate?:AtlasCitation;zh:boolean;catalog:Catalog;assets:Assets;licenses:string;review?:Review};
type InspectorProps={locate?:AtlasCitation;onLocated:(ok:boolean)=>void;legal:boolean;map:RecordInfo;t:T;assets:Assets;review?:Review;zh:boolean;focusMode:boolean;onFocusMode:()=>void};

function Inspector({legal,locate,onLocated,map,t,assets,review,zh,focusMode,onFocusMode}:InspectorProps){
 const [point,select]=useState<Point&{revision:number}>({text:"",revision:0});
 const [resetPick,reset]=useState(0);
 const frame=useRef<HTMLDivElement>(null);
 function update(text:string,vertex?:number,value?:number|null){
   select(v=>({text,vertex,value,revision:v.revision+1}));
 }
 function clear(){
   update("");reset(x=>x+1);
   frame.current?.querySelector("canvas")?.focus({preventScroll:true});
 }
 return <div className="map-inspector" data-term={map.kind==="term"&&!map.termUrl} hidden={legal} ref={frame}>
  {map.available?<div className="map-display">
    <header className="map-heading">
     <h2>{t(map.titleZh||map.title,map.title)}</h2>
     <p>{t(map.descriptionZh,map.description)}</p>
    </header>
    <AtlasSurface {...{map,t,assets,resetPick,focusMode,onFocusMode,locate,onLocated}} select={update}/>
  </div>:<Reading map={map} t={t}/>}
  {!legal&&!focusMode&&!locate&&<MapSource key={point.revision} {...{map,t,zh,point,clear,review,reference:assets.reference}}/>}
 </div>;
}

export function MapBrowser({catalog,zh,review,assets,licenses,locate}:Props){
 const t:T=(cn,en)=>zh?cn:en;
 const [pending,setPending]=useState(locate);
 const [filter,setFilter]=useState<Filter>({query:"",selected:locate?.source?.id??"50291",mode:"local"});
 function onLocated(ok:boolean){if(ok)setPending(undefined);}
 const [focusMode,focus]=useState(false);
 const [legal,display]=useState(false);
 const field=useRef<HTMLInputElement>(null),about=useRef<HTMLButtonElement>(null);
 const browser=useRef<HTMLElement>(null);
 const result=listFor(catalog.maps,filter);
 const map=pending&&result.map?.id!==pending.source?.id?undefined:result.map;
 useEffect(()=>{
   if(locate)browser.current?.querySelector('[aria-current="true"]')?.scrollIntoView({block:"nearest"});
   else field.current?.focus();
 },[locate]);
 function change(next:Filter){
   if(pending&&listFor(catalog.maps,next).map?.id!==pending.source?.id)setPending(undefined);
   setFilter(next);display(false);
 }
 function dismiss(){display(false);requestAnimationFrame(()=>about.current?.focus());}
 function onFocusMode(){
   focus(v=>!v);
   requestAnimationFrame(()=>browser.current?.querySelector<HTMLButtonElement>(".map-focus-toggle")?.focus({preventScroll:true}));
 }
 useLayoutEffect(()=>{
   if(!legal&&!focusMode)return;
   const root=browser.current!;
   const dialog=root.closest("dialog");
   if(legal)root.querySelector<HTMLElement>(".map-wide-text")?.focus();
   function outside(e:KeyboardEvent){
     if(e.key!=="Escape"||e.isComposing||root.contains(e.target as Node))return;
     e.preventDefault();e.stopPropagation();
     if(legal)dismiss();else onFocusMode();
   }
   dialog?.addEventListener("keydown",outside,true);
   return ()=>dialog?.removeEventListener("keydown",outside,true);
 },[legal,focusMode]);
 function clear(){
   change({...filter,query:"",selected:""});field.current?.focus();
 }
 return <section className="map-browser" ref={browser} data-focus={focusMode} aria-label={t("公开脑图","Public maps")}
   onKeyDown={e=>{
    if(e.key!=="Escape"||e.nativeEvent.isComposing||e.defaultPrevented||(!legal&&!focusMode))return;
    e.preventDefault();e.stopPropagation();
    if(legal)dismiss();else onFocusMode();
   }}>
   <MapCatalog {...{field,about,filter,t,legal,result,focusMode}}
     toggle={()=>legal?dismiss():display(true)} onChange={change}/>
   {legal&&<div className="map-wide-text" tabIndex={-1}>
     <button type="button" onClick={dismiss}><ArrowLeft size={16}/>{t("返回读图","Back to map")}</button>
     <h2>{t("署名与许可","Credits and licenses")}</h2>
     <p>{catalog.credit}</p><p>{catalog.license}</p><p><Link url={catalog.site}>{t("打开 Brain Atlas","Open Brain Atlas")}</Link></p>
     <pre>{licenses}</pre>
   </div>}
   {!legal&&!map&&pending&&<p role="alert">{t("无法核对引文中的原图。","The cited map could not be verified.")}</p>}
   {!legal&&!map&&!pending&&<SearchRecovery {...{filter,t,clear,change,more:result.more}}/>}
   {map&&<Inspector legal={legal} key={map.id} locate={pending} onLocated={onLocated} {...{map,t,assets,review,zh,focusMode,onFocusMode}}/>}
 </section>;
}


type Recovery={filter:Filter;t:T;more:number;clear:()=>void;change:(next:Filter)=>void};
export function SearchRecovery({filter,t,clear,change,more}:Recovery){
 const related=filter.mode==="literature"&&/工作记忆|working memory|n.back|2.back/i.test(filter.query);
 return <div className="map-empty" role="status">
   <SearchX size={26} aria-hidden="true"/>
   <h2>{more?t("此范围内没有匹配项","No matches in this view"):t("没有找到相关脑图","No matching maps")}</h2>
   {!more&&<p>{t("试试更短的词、编号或 DOI。","Try a shorter term, ID or DOI.")}</p>}
   <div>
    {related&&<button type="button" onClick={()=>change({...filter,selected:"",query:t("记忆","memory")})}>{t("改查“记忆”相关文献","Search for “memory”")}</button>}
    {more>0&&<button type="button" onClick={()=>change({...filter,mode:"all",selected:""})}>
     {t("查看全部 "+more+" 条匹配","View all "+more+(more===1?" match":" matches"))}
    </button>}
    <button type="button" onClick={clear}>{t("清除搜索","Clear search")}</button>
   </div>
 </div>;
}
