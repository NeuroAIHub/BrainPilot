import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { usePreferences } from "../../contexts/PreferencesContext";
import { closePublicView, measurements, rememberEvent, revokeAccess, stageEventPair, type PublicView } from "../chat/measurements";
import { permitted, path } from "./labAccess";
import "./publicEventPanel.css";

const dataPath=path+"brain-lab-select-1221/pair/";
const modules=path+"edf/assets/";
type Controls={restore:(value:unknown)=>Promise<void>;dispose:()=>void;current:()=>unknown};
type Engine={
  publicRecord:(input:{meta:ArrayBuffer;signalBytes:ArrayBuffer;eventBytes:ArrayBuffer})=>Promise<unknown>;
  openEvents:(options:{root:HTMLElement;record:unknown;signal:AbortSignal;resume?:unknown;
    onCompare:(pair:unknown[])=>void;onChange:(value:unknown)=>void})=>Promise<Controls>;
};
let loadGeneration=0;
async function readData(url:string,signal:AbortSignal){
  const response=await fetch(url,{signal,mode:"same-origin",credentials:"same-origin",cache:"no-store",redirect:"error"});
  if(!response.ok||response.status!==200||response.redirected||response.url!==location.origin+url){
    if(response.status===401||response.status===403)revokeAccess();
    throw Error("unavailable");
  }
  return response.arrayBuffer();
}
function style(signal:AbortSignal){
  const link=document.createElement("link");
  link.rel="stylesheet";
  link.href=modules+"events-v5.css";
  return new Promise<void>((resolve,reject)=>{
    link.onload=()=>resolve();
    link.onerror=()=>reject(new Error("stylesheet"));
    signal.addEventListener("abort",()=>{link.remove();reject(new Error("closed"));},{once:true});
    document.head.append(link);
  });
}
export function PublicEventPanel({view}:{view:PublicView}){
  const zh=usePreferences().language==="zh-CN";
  const root=useRef<HTMLDivElement>(null);
  const ctrl=useRef<Controls|null>(null);
  const want=useRef(view);
  want.current=view;
  const [phase,setPhase]=useState<"loading"|"ready"|"failed">("loading");
  const [attempt,retry]=useState(0);
  const [mask,setMask]=useState(false);
  const [notice,warn]=useState(false);
  const {peer}=view;
  useEffect(()=>{
    const cancel=new AbortController();
    const {signal}=cancel;
    const host=document.createElement("div");
    root.current!.replaceChildren(host);
    setPhase("loading");warn(false);setMask(false);
    let sequence=0;
    const generation=loadGeneration;
    const active=()=>!signal.aborted&&measurements().publicView?.peer===peer;
    async function check(){
      const ok=await permitted(signal, true);
      if(!active())return false;
      if(!ok)revokeAccess();
      return ok;
    }
    async function load(){
      if(!await check())return;
      const url=modules+"events-v5.js"+(generation?"?retry="+generation:"");
      const [engine,meta,signalBytes,eventBytes]=await Promise.all([
        import(/* @vite-ignore */ url) as Promise<Engine>,
        readData(dataPath+"data.json",signal),readData(dataPath+"signal.bin",signal),
        readData(modules+"event-times-v5.json",signal),style(signal)
      ]);
      if(!active())return;
      const record=await engine.publicRecord({meta,signalBytes,eventBytes});
      if(!active())return;
      const initial=want.current;
      const loaded=await engine.openEvents({root:host,record,signal,resume:initial.resume,
        async onCompare(values){
          if(!active())return;
          const n=++sequence;
          const current=()=>active()&&sequence===n;
          await stageEventPair(peer,values,current).then(ok=>{
            if(current())warn(!ok);
          }).catch(()=>{if(current())warn(true);});
        },
        onChange(value){
          if(!active())return;
          sequence++;
          warn(false);
          rememberEvent(peer,value);
        }});
      if(!active()){loaded.dispose();return;}
      ctrl.current=loaded;
      if(initial!==want.current&&want.current.resume)await loaded.restore(want.current.resume);
      if(active())setPhase("ready");
    }
    const fail=()=>{
      if(!active())return;
      // A rejected dynamic import can stay in the module map for this page.
      if(loadGeneration===generation)loadGeneration++;
      setPhase("failed");
      cancel.abort();
      host.replaceChildren();
    };
    const deadline=window.setTimeout(fail,15000);
    void load().catch(fail).finally(()=>window.clearTimeout(deadline));
    let revision=0;
    const verify=()=>{
      const n=++revision;
      setMask(true);
      if(!document.hidden)void check().then(ok=>{if(ok&&active()&&n===revision)setMask(false);});
    };
    document.addEventListener("visibilitychange",verify);
    window.addEventListener("online",verify);
    return ()=>{
      window.clearTimeout(deadline);
      cancel.abort();
      sequence++;
      ctrl.current?.dispose();
      ctrl.current=null;
      document.removeEventListener("visibilitychange",verify);
      window.removeEventListener("online",verify);
      host.remove();
    };
  },[attempt,peer]);
  useEffect(()=>{
    const viewer=ctrl.current;
    if(!viewer||!view.resume)return;
    const cancel=new AbortController();
    const resume=view.resume;
    setMask(true);
    void permitted(cancel.signal, true).then(async ok=>{
      if(cancel.signal.aborted)return;
      if(!ok){revokeAccess();return;}
      await viewer.restore(resume);
    }).catch(()=>{if(!cancel.signal.aborted)setPhase("failed");})
      .finally(()=>{if(!cancel.signal.aborted)setMask(false);});
    return ()=>cancel.abort();
  },[view]);
  function dismiss(){
    closePublicView();
    requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(".brain-entry")?.focus({preventScroll:true}));
  }
  return <aside className="public-events" aria-label={zh?"电极与事件":"Electrodes and events"}>
    <div className="public-events-head">
      <strong>{zh?"电极与事件":"Electrodes and events"}</strong>
      <button type="button" onClick={dismiss}><X size={16}/>{zh?"收起":"Close"}</button>
    </div>
    <div className="public-events-content">
      {phase==="failed"?<div role="alert">
        {zh?"未能核对记录或加载视图。请检查连接后重试。":"Unable to verify the recording or load this view."}
        <button type="button" onClick={()=>retry(n=>n+1)}>{zh?"重试":"Retry"}</button>
      </div>:mask||phase==="loading"?<p role="status">{zh?"正在核对公开记录…":"Checking public recording…"}</p>:null}
      {notice&&<p role="alert">{zh?"选段已变化或暂不可用，请重新选择。":"Selection changed or unavailable. Please select again."}</p>}
      <div ref={root} style={{visibility:!mask&&phase==="ready"?"visible":"hidden"}}/>
    </div>
  </aside>;
}
