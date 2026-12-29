import {useRef, type RefObject} from "react";
import {Search, X, ArrowRight, Check, ChevronRight} from "lucide-react";
import {isSynthesis, searchMaps, type RecordInfo, type T} from "./records";

export type Mode="local"|"literature"|"all";
export type Filter={mode:Mode;query:string;selected:string};
export function listFor(maps:RecordInfo[],{mode,query,selected}:Filter){
 const available=mode==="all"?maps:maps.filter(mode==="local"?(m=>m.available):isSynthesis);
 const records=searchMaps(available,query);
 const more=query.trim()&&mode!=="all"?searchMaps(maps,query).length-records.length:0;
 return {records,more,map:records.find(m=>m.id===selected)??records[0]};
}
export function category(m:RecordInfo,t:T){
 if(m.kind==="term")return "Neurosynth";
 if(m.kind==="reference")return m.provider;
 if(!m.available)return t("仅出处","Citation only");
 if(m.kind==="meta")return t("文献荟萃","Meta-analysis");
 return m.kind==="task"?t("任务对比","Contrast"):t("表面图","Surface");
}
type Props={t:T;result:ReturnType<typeof listFor>;filter:Filter;
 onChange:(next:Filter)=>void;field:RefObject<HTMLInputElement>;about:RefObject<HTMLButtonElement>;
 legal:boolean;toggle:()=>void;focusMode:boolean};
export function MapCatalog({t,result,filter,onChange,field,about,legal,toggle,focusMode}:Props){
 const list=useRef<HTMLDivElement>(null);
 const {records,map,more}=result;
 const {query,mode}=filter;
 const count=records.length;
 const label=query.trim()?t("找到 "+count+" 条",count+" found"):
   mode==="local"?t(count+" 张图",count+" maps"):
   mode==="literature"?t(count+" 条汇总",count+" summaries"):t(count+" 条记录",count+" records");
 function search(value:string,next=mode){
   list.current?.scrollTo(0,0);
   onChange({mode:next,query:value,selected:""});
 }
 function select(index:number){
   const row=records[index];if(!row)return;
   onChange({...filter,selected:row.id});
   list.current?.querySelectorAll("button")[index]?.focus();
 }
 const modes=[["local",t("可看图","Maps")],["literature",t("文献汇总","Literature")],["all",t("全部目录","All")]] as const;
 return <aside className="map-catalog" hidden={focusMode} aria-label={t("脑图目录","Catalogue")}>
  <div className="map-catalog-title">
   <h2>{t("公开脑图","Public maps")}</h2><small role="status">{label}</small>
  </div>
  <div className="map-search"><Search size={16} aria-hidden="true"/>
   <input ref={field} type="search" maxLength={180} autoComplete="off" value={query}
    aria-label={t("查找脑图","Find maps")} placeholder={t("主题、作者、DOI 或 ID","Topic, author, DOI or ID")}
    onChange={e=>search(e.target.value)} onKeyDown={e=>{
     if(e.nativeEvent.isComposing)return;
     if(e.key==="ArrowDown"||e.key==="Enter"){e.preventDefault();select(0);}
     if(e.key==="Escape"&&query){e.preventDefault();e.stopPropagation();search("");}
    }}/>
   {query&&<button type="button" aria-label={t("清空关键词","Clear keywords")} onClick={()=>{search("");field.current?.focus();}}><X size={15}/></button>}
  </div>
  <div className="map-filter" role="group" aria-label={t("收录范围","Coverage")}>
    {modes.map(([id,name])=><button type="button" key={id} data-mode={id} aria-pressed={id===mode}
     onClick={()=>search(query,id)}>{name}</button>)}
  </div>
  {records.length>0&&more>0&&<button type="button" className="map-more" onClick={()=>search(query,"all")}>
   {t("还有 "+more+" 条相关出处","See "+more+" more records")}<ArrowRight size={14}/></button>}
  <div className="map-list" ref={list}>
   {records.map((m,i)=><button key={m.id} type="button" data-map={m.id}
    aria-current={!legal&&m===map?"true":undefined} onClick={()=>select(i)}
    onKeyDown={e=>{
     const next=e.key==="ArrowDown"?Math.min(records.length-1,i+1):e.key==="ArrowUp"?i-1:e.key==="Home"?0:e.key==="End"?records.length-1:null;
     if(next===null)return;e.preventDefault();
     if(next<0)field.current?.focus();else select(next);
    }}>
    <b>{t(m.titleZh||m.title,m.title)}</b>
    <small>{[category(m,t),m.year||(/^\d+$/.test(m.id)?"#"+m.id:null)].filter(Boolean).join(" · ")}</small>
    {!legal&&m===map&&<Check size={15} strokeWidth={2.2} aria-hidden="true"/>}
   </button>)}
  </div>
  <button type="button" className="map-about" ref={about} aria-expanded={legal} onClick={toggle}>
    {t("署名与许可","Credits and licenses")}<ChevronRight size={15} aria-hidden="true"/>
  </button>
 </aside>;
}
