import {useContext,useLayoutEffect,useRef} from "react";
import {LocateFixed} from "lucide-react";
import type {AtlasCitation} from "./atlasCitationState";
import {LocateContext,hasVertex,requestFor} from "./atlasLocate";

type Props={card:AtlasCitation;zh:boolean;messageId?:string;content?:string};
export function AtlasCitationLocate({card,zh,messageId,content}:Props){
 const host=useContext(LocateContext);
 const pending=useRef<AbortController>();
 useLayoutEffect(()=>{
   return ()=>{pending.current?.abort();};
 },[card,host,messageId,content]);
 if(!host||!hasVertex(card))return null;
 const label=zh?"在图中查看":"View on map";
 return <button type="button" className="atlas-locate" aria-haspopup="dialog"
   aria-label={label+" · "+card.title+" · "+card.detail} title={label}
   onClick={e=>{
     const sent=messageId&&content?{id:messageId,content}:undefined;
     const ctrl=pending.current=new AbortController();
     const request=requestFor(host,card,e.currentTarget,ctrl.signal,sent);
     if(request.current())host.open(request);
   }}>
   <LocateFixed size={15} aria-hidden="true"/><span>{zh?"定位":"Locate"}</span>
 </button>;
}
