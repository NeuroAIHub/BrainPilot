import { ArrowLeft, Brain, Activity, FolderOpen } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePreferences } from "../../contexts/PreferencesContext";
import "./brainDataEntry.css";

import {labAccess, labShell, path, mayOpenLab, type LabAccess} from "./labAccess";
import {openLocalView, openPublicView, revokeAccess, useMeasurements} from "../chat/measurements";

export function BrainDataEntry() {
  const { language } = usePreferences();
  const zh = language === "zh-CN";
  const [access, setAccess] = useState<LabAccess | null>(null);
  const [open, setOpen] = useState(false);
  const {incoming, current, localOpen, scope} = useMeasurements();
  useLayoutEffect(() => {
    if (incoming || current) setOpen(false);
  }, [incoming, current]);
  const trigger = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const restoring = useRef(false);

  useEffect(() => {
    if (open) return;
    let current: AbortController | undefined;
    function check() {
      current?.abort();
      if (document.hidden) return;
      const controller = current = new AbortController();
      void labAccess(controller.signal).then(ok => {
        if (!controller.signal.aborted) { setAccess(ok); if (!ok) revokeAccess(); }
      });
    }
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      current?.abort();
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
        setOpen(true);
      }}>
      <Brain size={16} strokeWidth={1.75} aria-hidden="true"/>
      {zh ? "脑数据" : "Brain data"}
    </button>}
    {access?.local && scope && <button className="local-entry" type="button" aria-pressed={!!localOpen}
      onClick={openLocalView}><FolderOpen size={16} aria-hidden="true"/>
      {zh?"打开本机数据":"Open local data"}
    </button>}
    {open && access?.lab && createPortal(<BrainDataDialog events={access.events} zh={zh} onReturn={failed => {
      restoring.current = true;
      if (failed) setAccess(null);
      setOpen(false);
    }}/>, document.body)}
  </>;
}

type Phase = "checking" | "loading" | "ready" | "failed";

function BrainDataDialog({ zh, onReturn, events }: { zh: boolean; events: boolean; onReturn: (failed: boolean) => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [phase, setPhase] = useState<Phase>("checking");
  const [attempt, retry] = useState(0);
  const [checking, setChecking] = useState(false);
  const disconnect = useRef<() => void>(() => {});
  const title = zh ? "脑数据" : "Brain data";

  useLayoutEffect(() => {
    const node = modal.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    const root = new AbortController();
    let recheck: AbortController | undefined;
    void mayOpenLab(root.signal).then(ok => {
      if (!root.signal.aborted) setPhase(ok ? "loading" : "failed");
    });
    function verify() {
      if (!frame.current) return;
      recheck?.abort();
      setChecking(true);
      if (document.hidden) return;
      const controller = recheck = new AbortController();
      void mayOpenLab(controller.signal).then(ok => {
        if (controller.signal.aborted) return;
        if (!ok) setPhase("failed");
        setChecking(false);
      });
    }
    document.addEventListener("visibilitychange", verify);
    window.addEventListener("online", verify);
    return () => {
      root.abort();
      recheck?.abort();
      document.removeEventListener("visibilitychange", verify);
      window.removeEventListener("online", verify);
      disconnect.current();
    };
  }, [attempt]);
  useEffect(() => {
    if (phase === "failed") { disconnect.current(); revokeAccess(); }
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
    onCancel={e => { e.preventDefault(); onReturn(failed); }}
    onKeyDown={e => e.stopPropagation()} onKeyUp={e => e.stopPropagation()}>
    <div className="brain-return">
      <button type="button" onClick={() => onReturn(failed)}>
        <ArrowLeft size={16} aria-hidden="true"/>{zh ? "返回原工作台" : "Back to workspace"}
      </button>
      <span>{zh ? "这里的对话单独保存。打开自己的数据，可带回原对话。" :
        "Separate chat. Bring selections from your data back for review."}</span>
      {visible&&events&&<button className="open-events" type="button" onClick={()=>{onReturn(false);openPublicView();}}>
        <Activity size={16}/>{zh?"原对话看 ECoG":"ECoG in original chat"}
      </button>}
    </div>
    {failed ? <div className="brain-unavailable">
      <p role="alert">{zh ? "暂时无法打开脑数据。请检查连接和访问权限，或返回原工作台。" :
        "Brain data is unavailable. Check your connection and access, or return to the workspace."}</p>
      <button type="button" onClick={() => {setPhase("checking");setChecking(false);retry(n=>n+1);}}>
        {zh ? "重试" : "Try again"}
      </button>
    </div> : <>
      {!visible && <p role="status">{zh ? "正在打开脑数据…" : "Opening brain data…"}</p>}
      {phase !== "checking" && <iframe ref={frame} key={attempt} title={title} src={path}
        onLoad={loaded} onError={() => setPhase("failed")}
        style={{visibility: visible ? "visible" : "hidden"}}/>}
    </>}
  </dialog>;
}
