import {useId,useRef,useState,useLayoutEffect} from "react";
import {ChevronDown,FileText,Pencil,X} from "lucide-react";
import {AtlasCitationLocate} from "./AtlasCitationLocate";
import type {AtlasCitation} from "./atlasCitationState";
import "./atlasCitationCards.css";

type Props={
  cards:readonly AtlasCitation[];
  zh:boolean;
  change:(item:AtlasCitation,mode:"edit"|"remove")=>void;
};

export function CitationText({text}:{text:string}){
 const area=useRef<HTMLPreElement>(null);
 const thumb=useRef<HTMLSpanElement>(null);
 useLayoutEffect(()=>{
   const el=area.current!, track=thumb.current!;
   function sync(){
     track.hidden=el.scrollHeight<=el.clientHeight;
     track.style.height=100*el.clientHeight/el.scrollHeight+"%";
     track.style.top=100*el.scrollTop/el.scrollHeight+"%";
   }
   sync();
   el.addEventListener("scroll",sync);
   const watch=new ResizeObserver(sync);
   watch.observe(el);
   return ()=>{watch.disconnect();el.removeEventListener("scroll",sync);};
 },[text]);
 return <div className="atlas-citation-read">
   <pre ref={area} tabIndex={0}>{text}</pre>
   <span aria-hidden="true" ref={thumb}/>
 </div>;
}

export function AtlasCitationCards({cards,zh,change}:Props){
 const [opened,expand]=useState<AtlasCitation>();
 const active=useRef<HTMLButtonElement|null>(null);
 const prefix=useId();
 return <div className="atlas-citations" role="group" aria-label={zh?"公开脑图引用":"Public map citations"}
   onKeyDown={event=>{
    if(event.key==="Escape"&&opened&&cards.includes(opened)&&!event.nativeEvent.isComposing){
      event.preventDefault();event.stopPropagation();
      expand(undefined);active.current?.focus();
    }
   }}>
   {cards.map((card,index)=>{
     const open=opened===card;
     const id=prefix+"-"+index;
     const label=(zh?"移除引用":"Remove citation")+" "+(index+1)+" · "+card.title;
     return <div className="atlas-citation" key={card.text}>
       <div className="atlas-citation-row">
         <button type="button" className="atlas-citation-main" aria-expanded={open} aria-controls={open?id:undefined}
           onClick={e=>{
             active.current=e.currentTarget;
             expand(open?undefined:card);
             const item=e.currentTarget.closest(".atlas-citation");
             requestAnimationFrame(()=>item?.scrollIntoView({block:"nearest"}));
           }}>
           <span className="atlas-citation-image" aria-hidden="true">
            {card.image?<img alt="" src={card.image}/>:<FileText size={20}/>}
           </span>
           <span className="atlas-citation-info">
             <span><small>{zh?"引用":"Citation"}</small><b>{card.title}</b></span>
             <span title={card.detail}>{card.detail}</span>
           </span>
           <ChevronDown size={15} aria-hidden="true"/>
         </button>
         <AtlasCitationLocate card={card} zh={zh}/>
         <button type="button" className="atlas-citation-remove" aria-label={label} title={label}
           onClick={()=>{
             if(open)expand(undefined);
             change(card,"remove");
           }}><X size={16} aria-hidden="true"/></button>
       </div>
       {open&&<div id={id} className="atlas-citation-text">
         <div>
           <span>{zh?"这条引用只发送文字":"This citation is sent as text only."}</span>
           <button type="button" onClick={()=>change(card,"edit")}><Pencil size={13} aria-hidden="true"/>
            {zh?"转为正文编辑":"Edit as text"}</button>
         </div>
         <CitationText text={card.text}/>
       </div>}
     </div>;
   })}
 </div>;
}
