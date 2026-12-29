import {Atlas,readAtlas,type AtlasProps} from "./Atlas";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import { ArrowLeft } from "lucide-react";
import {permitted} from "../labAccess";

export function LocalMapDialog({zh,close}:{zh:boolean;close:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [result,setResult]=useState<"checking"|"ready"|"failed">("checking");
 const [version,retry]=useState(0);
 const [data,setData]=useState<AtlasProps["data"]>();
 useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
 },[]);
 useEffect(()=>{
   let pending:AbortController|undefined;
   async function check(){
     pending?.abort();
     const ctrl=pending=new AbortController();
     setResult("checking");
     if(document.hidden)return;
     try{
       const ok=await permitted(ctrl.signal);
       if(ctrl.signal.aborted)return;
       if(!ok)throw Error();
       const module=await readAtlas();
       if(!ctrl.signal.aborted){setData(module);setResult("ready");}
     }catch{if(!ctrl.signal.aborted)setResult("failed");}
   }
   function disconnect(){pending?.abort();setResult("failed");}
   void check();
   window.addEventListener("offline",disconnect);
   window.addEventListener("online",check);
   document.addEventListener("visibilitychange",check);
   return ()=>{
     pending?.abort();
     document.removeEventListener("visibilitychange",check);
     window.removeEventListener("online",check);
     window.removeEventListener("offline",disconnect);
   };
 },[version]);
 return <dialog ref={dialog} className="brain-workbench" aria-label={zh?"公开脑图":"Public maps"}
    onCancel={e=>{e.preventDefault();close();}} onKeyDown={e=>e.stopPropagation()} onKeyUp={e=>e.stopPropagation()}>
   <div className="brain-return">
     <button type="button" onClick={close}><ArrowLeft size={16}/>{zh?"返回工作台":"Back to workspace"}</button>
     <span>BrainPilot · {zh?"只读浏览":"Read-only view"}</span>
   </div>
   {result==="ready"&&data?<Atlas data={data} zh={zh}/>:result==="failed"?<div className="brain-unavailable">
     <p role="alert">{zh?"未能确认访问权限或读取公开脑图。":"Check permission and map availability."}</p>
     <button type="button" onClick={()=>retry(n=>n+1)}>{zh?"重试":"Retry"}</button>
   </div>:<p role="status">{zh?"正在核对访问权限…":"Checking access…"}</p>}
 </dialog>;
}
