import type {LocateHost,LocateRequest} from "../chat/atlasLocate";
import { ArrowLeft, Brain, Activity, FolderOpen, Layers } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePreferences } from "../../contexts/PreferencesContext";
import "./brainDataEntry.css";
import {useAtlasReview} from "./public-atlas/useAtlasReview";
import { Atlas, readAtlas, type AtlasProps } from "./public-atlas/Atlas";
import {runtimeConfig} from "../../config";
import {LocalMapDialog} from "./public-atlas/LocalMapDialog";
import {useSessions} from "../../contexts/SessionContext";
import {useSandbox} from "../../contexts/SandboxContext";

import {labAccess, labShell, path, mayOpenLab, type LabAccess} from "./labAccess";
import {openLocalView, openPublicView, revokeAccess, useMeasurements} from "../chat/measurements";

type EntryProps={
  onAtlasAccess?:(available:boolean)=>void;
  host?:LocateHost|null;
  locateRef?:React.MutableRefObject<((request:LocateRequest)=>void)|undefined>;
};
export function BrainDataEntry({onAtlasAccess,host,locateRef}:EntryProps = {}) {
  const { language } = usePreferences();
  const zh = language === "zh-CN";
  const [access, setAccess] = useState<LabAccess | null>(null);
  useLayoutEffect(() => {
    onAtlasAccess?.(access?.lab === true && !runtimeConfig.localMode);
    return () => onAtlasAccess?.(false);
  }, [access?.lab, onAtlasAccess]);
  const [open, setOpen] = useState(false);
  const [direct,locate]=useState<LocateRequest>();
  const [localMaps, setLocalMaps]=useState(false);
  const localTrigger=useRef<HTMLButtonElement>(null);
  const {incoming, current, localOpen, scope} = useMeasurements();
  useLayoutEffect(() => {
    if (incoming || current) { setOpen(false);setLocalMaps(false); }
  }, [incoming, current]);
  const {currentSandbox}=useSandbox();
  const identity=JSON.stringify([currentSandbox?.id,scope]);
  const origin=useRef(identity);
  useLayoutEffect(()=>{
    if(origin.current!==identity){
      setOpen(false);setLocalMaps(false);
      origin.current=identity;
    }
  },[identity]);
  const trigger = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const restoring = useRef(false);
  useLayoutEffect(()=>{
    if(!locateRef||!host||open||!access?.lab||runtimeConfig.localMode)return;
    locateRef.current=request=>{
      if(request.scope!==host.scope||request.owner!==host.owner||!request.current())return;
      previous.current=request.origin;
      locate(request);
      setOpen(true);
    };
    return ()=>{locateRef.current=undefined;};
  },[access?.lab,locateRef,host,open]);
  useLayoutEffect(()=>{
    if(!direct)return;
    function invalidate(){locate(undefined);setOpen(false);}
    if(!open||host?.owner!==direct.owner||host.scope!==direct.scope||!direct.current()){
      invalidate();return;
    }
    direct.signal.addEventListener("abort",invalidate);
    return ()=>direct.signal.removeEventListener("abort",invalidate);
  },[host,direct,open]);

  useEffect(() => {
    if (open) return;
    let current: AbortController | undefined;
    function check() {
      current?.abort();
      if (document.hidden) return;
      const controller = current = new AbortController();
      void labAccess(controller.signal).then(ok => {
        if (!controller.signal.aborted) { setAccess(ok); if (!ok) {setLocalMaps(false);revokeAccess();} }
      });
    }
    function disconnect() {
      current?.abort();
      setAccess(null);setLocalMaps(false);
    }
    check();
    window.addEventListener("offline", disconnect);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      current?.abort();
      window.removeEventListener("offline", disconnect);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open || !restoring.current) return;
    restoring.current = false;
    const original = previous.current;
    const target = original?.isConnected && original !== document.body && original !== trigger.current
      ? original : trigger.current ?? document.querySelector<HTMLElement>('.workspace-view-tabs [aria-selected="true"]');
    previous.current = null;
    target?.focus({ preventScroll: true });
  }, [open]);

  return <>
    {access?.lab && <button ref={trigger} type="button" className="brain-entry" aria-haspopup="dialog"
      onPointerDown={() => { previous.current = document.activeElement as HTMLElement | null; }}
      onClick={event => {
        if (!event.detail) previous.current = trigger.current;
        locate(undefined);setOpen(true);
      }}>
      <Brain size={16} strokeWidth={1.75} aria-hidden="true"/>
      {zh ? "脑数据" : "Brain data"}
    </button>}
    {access?.local && scope && <button className="local-entry" type="button" aria-pressed={!!localOpen}
      onClick={openLocalView}><FolderOpen size={16} aria-hidden="true"/>
      {zh?"打开本机数据":"Open local data"}
    </button>}
    {access?.local&&!access.lab&&<>
      <button ref={localTrigger} type="button" className="brain-entry" aria-haspopup="dialog" onClick={()=>setLocalMaps(true)}>
        <Layers size={16} aria-hidden="true"/>{zh?"公开脑图":"Public maps"}
      </button>
      {localMaps&&createPortal(<LocalMapDialog zh={zh} close={()=>{
        setLocalMaps(false);
        requestAnimationFrame(()=>localTrigger.current?.focus());
      }}/>,document.body)}
    </>}
    {open && access?.lab && createPortal(<BrainDataDialog direct={direct} events={access.events} zh={zh} onReturn={failed => {
      restoring.current = true;
      if (failed) setAccess(null);
      setOpen(false);
    }}/>, document.body)}
  </>;
}

type Phase = "checking" | "loading" | "ready" | "failed";

function BrainDataDialog({ zh, onReturn, events, direct }: { direct?:LocateRequest; zh: boolean; events: boolean; onReturn: (failed: boolean) => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [phase, setPhase] = useState<Phase>("checking");
  const [attempt, retry] = useState(0);
  const [checking, setChecking] = useState(false);
  const disconnect = useRef<() => void>(() => {});
  const title = zh ? "脑数据" : "Brain data";
  const [atlas,showAtlas]=useState(!!direct);
  const [data,load]=useState<AtlasProps["data"]>();
  const [importFailed,failLoad]=useState(false);
  const [round,retryMaps]=useState(0);
  const switcher=useRef<HTMLButtonElement>(null);
  const {setCurrentView}=useSessions();
  const review=useAtlasReview({zh,fromDraft:direct?.fromDraft,denied:()=>setPhase("failed"),close:()=>{onReturn(false);setCurrentView("chat");}});
  function leaveAtlas(){
    showAtlas(false);
    requestAnimationFrame(()=>switcher.current?.focus({preventScroll:true}));
  }
  useEffect(()=>{
    if(!atlas || data || phase!=="ready" || checking)return;
    let current=true;
    failLoad(false);
    readAtlas().then(m=>{
      if(current&&(!direct||direct.current()))load(m);
      else if(current)setPhase("failed");
    },()=>{if(current)failLoad(true);});
    return ()=>{current=false;};
  },[atlas,round,data,phase,checking,direct]);

  useLayoutEffect(() => {
    const node = modal.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    const root = new AbortController();
    let recheck: AbortController | undefined;
    async function authorize(signal:AbortSignal){
      if(!await mayOpenLab(signal)||signal.aborted)return false;
      return !direct||await direct.verify().catch(()=>false);
    }
    void authorize(root.signal).then(ok => {
      if(!root.signal.aborted)setPhase(!ok?"failed":direct?"ready":"loading");
    });
    function verify() {
      if (!direct && !frame.current) return;
      recheck?.abort();
      setChecking(true);
      if (document.hidden) return;
      const controller = recheck = new AbortController();
      if(direct)root.abort();
      void authorize(controller.signal).then(ok => {
        if (controller.signal.aborted) return;
        if (!ok) setPhase("failed");else if(direct)setPhase("ready");
        setChecking(false);
      });
    }
    function offline(){recheck?.abort();root.abort();setPhase("failed");setChecking(false);}
    window.addEventListener("offline",offline);
    document.addEventListener("visibilitychange", verify);
    window.addEventListener("online", verify);
    return () => {
      root.abort();
      recheck?.abort();
      window.removeEventListener("offline",offline);
      document.removeEventListener("visibilitychange", verify);
      window.removeEventListener("online", verify);
      disconnect.current();
    };
  }, [attempt,direct]);
  useEffect(() => {
    if (phase === "failed") { if(!direct)showAtlas(false); disconnect.current(); if(!direct)revokeAccess(); }
    if (phase !== "loading") return;
    const timer = setTimeout(() => setPhase("failed"), 18000);
    return () => clearTimeout(timer);
  }, [phase]);

  function loaded() {
    disconnect.current();
    const fail = () => setPhase("failed");
    try {
      const child = frame.current?.contentWindow;
      if (!child || child.location.href !== location.origin + path || !labShell(child.document)) return fail();
      const root = child.document.getElementById("root")!;
      const inspect = () => {
        // The lab uses a nested status notice while checking or pausing Q&A.
        // Only that notice is non-blocking. A root access screen or an alert still closes the frame.
        if (root.querySelector(':scope > .brain-access, .brain-access:not([role="status"])')) return fail();
        if (root.querySelector(".workspace-toolbar .brain-action")) setPhase("ready");
      };
      const observer = new MutationObserver(inspect);
      observer.observe(root, { childList: true, subtree: true });
      const launch = (event: MouseEvent) => {
        const link = (event.target as Element | null)?.closest('a[href="/app/brain-lab/edf/"]');
        if (!link || !event.isTrusted || event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        onReturn(false);
        openLocalView();
      };
      child.document.addEventListener("click", launch, true);
      child.addEventListener("brain-lab:denied", fail);
      child.addEventListener("pagehide", fail);
      disconnect.current = () => {
        observer.disconnect();
        child.document.removeEventListener("click", launch, true);
        child.removeEventListener("brain-lab:denied", fail);
        child.removeEventListener("pagehide", fail);
      };
      inspect();
    } catch {
      fail();
    }
  }
  const visible = phase === "ready" && !checking;
  const failed = phase === "failed";
  return <dialog className="brain-workbench" ref={modal} aria-label={title}
    onCancel={e => {e.preventDefault(); if(atlas&&!direct)leaveAtlas();else onReturn(failed);}}
    onKeyDown={e => e.stopPropagation()} onKeyUp={e => e.stopPropagation()}>
    <div className="brain-return">
      <button type="button" onClick={() => onReturn(failed)}>
        <ArrowLeft size={16} aria-hidden="true"/>{direct?(zh?"返回对话":"Back to chat"):(zh?"返回原工作台":"Back to workspace")}
      </button>
      {visible&&!direct&&<div className="brain-map-choices" role="group" aria-label={zh?"脑数据视图":"Brain data views"}>
        <button type="button" aria-pressed={!atlas} onClick={()=>showAtlas(false)}><Brain size={16}/>{zh?"示例数据":"Example data"}</button>
        <button type="button" aria-pressed={atlas} ref={switcher} onClick={()=>showAtlas(true)}>
          <Layers size={16} aria-hidden="true"/>{zh?"公开脑图":"Public maps"}</button>
      </div>}
      {!atlas&&<span>{zh?"此处对话单独保存。":"Separate chat history."}</span>}
      {visible&&!atlas&&events&&<button className="open-events" type="button" onClick={()=>{onReturn(false);openPublicView();}}>
        <Activity size={16}/>{zh?"原对话看 ECoG":"ECoG in original chat"}
      </button>}
    </div>
    {failed ? <div className="brain-unavailable">
      <p role="alert">{direct?(zh?"无法确认这条引用或脑图访问权限。":"Cannot verify this citation or map access.") : zh ? "暂时无法打开脑数据。请检查连接和访问权限，或返回原工作台。" :
        "Brain data is unavailable. Check your connection and access, or return to the workspace."}</p>
      <button type="button" onClick={() => {setPhase("checking");setChecking(false);retry(n=>n+1);}}>
        {zh ? "重试" : "Try again"}
      </button>
    </div> : <>
      {!visible && <p role="status">{zh ? "正在打开脑数据…" : "Opening brain data…"}</p>}
      {atlas && !failed && (!direct||phase==="ready") && data && <div className="brain-map-host" hidden={!visible}>
        <Atlas zh={zh} data={data} review={review} locate={direct?.card}/>
      </div>}
      {atlas && visible && !data && (
        importFailed ? <div className="brain-unavailable"><p role="alert">{zh?"暂时无法读取公开脑图。":"Public maps are unavailable."}</p>
          <button type="button" onClick={()=>retryMaps(n=>n+1)}>{zh?"重试":"Retry"}</button>
        </div> : <p role="status">{zh?"正在读取公开脑图…":"Loading public maps…"}</p>)}
      {!direct && phase !== "checking" && <iframe ref={frame} key={attempt} title={title} src={path}
        onLoad={loaded} onError={() => setPhase("failed")}
        style={{visibility: visible && !atlas ? "visible" : "hidden"}}/>}
    </>}
  </dialog>;
}
