import "./TaskDeliveryBar.css";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useSessions } from "../../contexts/SessionContext";
import { draftStore, useDraft } from "../../contexts/draftStore";
import { useWorkspaceReferences, workspaceReferenceStore } from "./workspaceReferences";
import { attachmentStore } from "./attachmentScopes";
import { measurements } from "./measurements";
import { AdjustmentControls } from "./AdjustmentControls";

export function TaskDeliveryBar({ sessionId, en, enabled, blocked }: {
  sessionId: string; en: boolean; enabled: boolean; blocked: boolean;
}) {
  const { taskDelivery, runActive, workActive, isConnected, refreshMessages, isRefreshingMessages, historyLoadError } = useSessions();
  const items = useSyncExternalStore(taskDelivery.subscribe, taskDelivery.snapshot);
  const [draft] = useDraft(sessionId);
  const [references] = useWorkspaceReferences(sessionId);
  const [checked, setChecked] = useState<readonly string[]>([]);
  const mine = items.filter(x => x.sessionId === sessionId);
  const adjustment = mine.find(x => x.delivery === "steer");
  // Mention picker insertions also live in the text, apart from file chips.
  const plain = !blocked && !references.length && !/@mcp:|`/.test(draft);
  const available = !!(plain && isConnected && runActive?.sessionId === sessionId &&
    runActive.active && runActive.runId && runActive.canAdjust);

  // An idle frame can arrive while the HTTP response is still in flight.
  useEffect(() => {
    if (runActive?.sessionId === sessionId) {
      taskDelivery.state(sessionId, runActive.active ? runActive.runId : null,
        runActive.active || !!workActive?.active);
    }
  }, [items, taskDelivery, sessionId, runActive, workActive]);

  function plainNow() {
    const m = measurements();
    return plain && !/@mcp:|`/.test(draftStore.get(sessionId)) && !m.current && !m.incoming && !m.offer && !m.sending &&
      !attachmentStore.get(sessionId).length && !workspaceReferenceStore.get(sessionId).length;
  }

  function send(retry: boolean) {
    if (!available || !enabled || !plainNow()) return;
    const text = retry ? adjustment?.text : draftStore.get(sessionId).trim();
    if (text && taskDelivery.adjust(sessionId, runActive, text, retry ? adjustment?.uuid : undefined) && !retry) {
      draftStore.set(sessionId, "");
    }
  }

  function restore(uuid: string) {
    const item = taskDelivery.snapshot().find(x => x.sessionId === sessionId && x.uuid === uuid);
    if (!item || !plainNow() || draftStore.get(sessionId)) return;
    draftStore.set(sessionId, item.text);
    taskDelivery.remove(sessionId, uuid);
    document.getElementById("prompt-input")?.focus();
  }

  const check = !isRefreshingMessages && isConnected ? () => {
    const ids = mine.filter(x => x.status === "unknown").map(x => x.uuid);
    void refreshMessages().then(() => setChecked(ids));
  } : undefined;
  const verified = (uuid: string) => !historyLoadError && !isRefreshingMessages && checked.includes(uuid);
  if (!available && !mine.some(x => x.status !== "posting" || x.delivery === "steer")) return null;
  return <div className="task-delivery">
    {mine.filter(x => x.delivery === "followUp" && x.status !== "posting").map(x => (
      <div className="composer-queue" key={x.uuid} role="status">
        <span className="composer-queue__label">
          {x.status === "waiting" ? (en ? "Follow-up queued" : "追问已排队")
            : x.status === "rejected" ? (en ? "Follow-up declined" : "追问未排入队列")
            : (en ? "Delivery unconfirmed" : "送达待确认")}
        </span>
        <span className="composer-queue__item" title={x.text} style={{ flex: 1 }}><span>{x.text}</span></span>
        {x.status === "unknown" && check && <button className="agent-running-toast__wrap-up" type="button" onClick={check}>
          {en ? "Check history" : "核对记录"}
        </button>}
        {(x.status === "rejected" || verified(x.uuid)) && plain && !draft && <button className="agent-running-toast__wrap-up"
          type="button" onClick={() => restore(x.uuid)}>{en ? "Use as new draft" : "取回为新草稿"}</button>}
        {x.status !== "waiting" && <button className="agent-running-toast__wrap-up"
          type="button" onClick={() => taskDelivery.remove(sessionId, x.uuid)}>{en ? "Dismiss" : "移除提示"}</button>}
        {x.status === "unknown" && verified(x.uuid) && <span className="composer-queue__hint">
          {en ? "No receipt yet. Sending again may duplicate your request." : "仍未查到回执，再次发送可能重复。"}
        </span>}
      </div>
    ))}
    <AdjustmentControls
      en={en} visible={available} ready={enabled && !!draft.trim()}
      text={adjustment?.text ?? ""} status={adjustment?.status ?? null}
      retryable={available && enabled && adjustment?.runId === runActive?.runId}
      submit={() => send(false)} retry={() => send(true)} check={check}
      checked={adjustment && verified(adjustment.uuid)}
      dismiss={adjustment ? () => taskDelivery.remove(sessionId, adjustment.uuid) : undefined}
      restore={adjustment && plain && !draft && (adjustment.status !== "unknown" || verified(adjustment.uuid))
        ? () => restore(adjustment.uuid) : undefined}
    />
  </div>;
}
