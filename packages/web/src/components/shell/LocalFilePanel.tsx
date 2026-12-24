import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePreferences } from "../../contexts/PreferencesContext";
import { closePublicView, connectLocal, endLocalView, measurements, openLocalView, revokeAccess } from "../chat/measurements";
import { permitted, path } from "./labAccess";
import { localDigest } from "./localAsset";

type Peer=NonNullable<ReturnType<typeof measurements>["localPeer"]>;
async function offlinePage(signal:AbortSignal){
  const url=path+"edf/assets/offline-"+localDigest.slice(0,16)+".json";
  const response=await fetch(url,{method:"GET",signal,credentials:"same-origin",mode:"same-origin",redirect:"error",cache:"no-store"});
  if(response.status===401||response.status===403){revokeAccess();throw Error("denied");}
  if(response.status!==200||response.redirected||response.url!==location.origin+url||
     !/^application\/json(?:;|$)/i.test(response.headers.get("content-type")??""))throw Error("invalid asset");
  const bytes=await response.arrayBuffer();
  if(bytes.byteLength>2_000_000)throw Error("invalid asset");
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  if(Array.from(digest,x=>x.toString(16).padStart(2,"0")).join("")!==localDigest)throw Error("invalid asset");
  const html:unknown=JSON.parse(new TextDecoder().decode(bytes));
  if(typeof html!=="string")throw Error("invalid asset");
  return html;
}

export function LocalFilePanel({peer,visible}:{peer:Peer;visible:boolean}){
  const zh=usePreferences().language==="zh-CN";
  const root=useRef<HTMLDivElement>(null);
  const [phase,setPhase]=useState<"loading"|"ready"|"failed">("loading");
  const [mask,setMask]=useState(true);
  const title=zh?"本机数据":"Local data";
  useLayoutEffect(()=>{
    const guard=new AbortController();
    let check=0;
    function verify(){
      setMask(true);
      const serial=++check;
      if(document.hidden||!visible)return;
      void permitted(guard.signal).then(ok=>{
        if(guard.signal.aborted||serial!==check||measurements().localPeer!==peer)return;
        if(!ok||Date.now()>=peer.deadline)revokeAccess();
        else setMask(false);
      });
    }
    verify();
    document.addEventListener("visibilitychange",verify);
    window.addEventListener("online",verify);
    return ()=>{
      guard.abort();
      document.removeEventListener("visibilitychange",verify);
      window.removeEventListener("online",verify);
    };
  },[peer,visible]);
  useEffect(()=>{
    const cancel=new AbortController();
    const {signal}=cancel;
    const active=()=>!signal.aborted&&measurements().localPeer===peer;
    const frame=document.createElement("iframe");
    const nonce=crypto.randomUUID();
    setPhase("loading");
    function fail(){
      if(!active())return;
      if(peer.channel){endLocalView(peer);return;}
      cancel.abort();frame.remove();setPhase("failed");
    }
    const timeout=window.setTimeout(fail,15000);
    function receive(event:MessageEvent){
      if(!active()||!event.isTrusted||event.origin!=="null"||!frame.isConnected||
        event.source!==frame.contentWindow||event.ports.length!==1||event.data?.type!=="local-port"||
        event.data.nonce!==nonce||Object.keys(event.data).length!==2)return;
      window.removeEventListener("message",receive);
      if(!connectLocal(peer,event.ports[0],()=>{
        if(active()){window.clearTimeout(timeout);setPhase("ready");}
      }))fail();
    }
    async function load(){
      const ok=await permitted(signal);
      if(!active())return;
      if(!ok){revokeAccess();return;}
      const html=await offlinePage(signal);
      if(!active())return;
      window.addEventListener("message",receive,{signal});
      frame.title=title;
      frame.referrerPolicy="no-referrer";
      frame.setAttribute("sandbox","allow-scripts");
      frame.name=location.origin+"|"+nonce;
      frame.srcdoc=html;
      frame.onerror=fail;
      let loaded=false;
      frame.onload=()=>{if(loaded)fail();loaded=true;};
      root.current!.replaceChildren(frame);
    }
    void load().catch(fail);
    return ()=>{
      window.clearTimeout(timeout);
      cancel.abort();
      frame.remove();
      if(peer.channel)endLocalView(peer);
    };
  },[peer]);
  return <aside className="public-events local-panel" aria-label={title} hidden={!visible}>
    <div className="public-events-head">
      <strong>{title}</strong>
      <span>{zh?"文件只在本机查看 · 30 分钟后关闭":"Files stay on this device · closes in 30 min"}</span>
      <button type="button" onClick={closePublicView}>{zh?"收起":"Hide"}</button>
    </div>
    {phase==="failed"?<div className="public-events-content"><div role="alert">
      {zh?"无法核对本机查看器，请检查连接和权限。":"Could not verify the viewer. Check access."}
      <button type="button" onClick={()=>{endLocalView(peer);openLocalView();}}>{zh?"重试":"Try again"}</button>
    </div></div>:(mask||phase!=="ready")?<p role="status">{zh?"正在核对查看器…":"Checking viewer…"}</p>:null}
    <div ref={root} className="local-frame" hidden={mask||phase!=="ready"}/>
  </aside>;
}
