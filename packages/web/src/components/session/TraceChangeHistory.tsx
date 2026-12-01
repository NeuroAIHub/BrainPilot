import { History } from "lucide-react";
import { useEffect, useState } from "react";
import type { TraceChange } from "../../contracts/backend";
import { api } from "../../utils/api";
import { useT } from "../../i18n/useT";

export function TraceChangeHistory({ sessionId, nodeId }: { sessionId?: string; nodeId: string }) {
  const t = useT();
  const [changes, setChanges] = useState<TraceChange[]>([]);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    void api.sessions.getTraceChanges(sessionId, 500)
      .then((items) => {
        if (!cancelled) setChanges(items.filter((item) => item.target.nodeId === nodeId).reverse());
      })
      .catch(() => { if (!cancelled) setChanges([]); });
    return () => { cancelled = true; };
  }, [sessionId, nodeId]);

  if (changes.length === 0) return null;
  return (
    <details className="trace-detail__section trace-change-history">
      <summary><History size={13} /> {t("trace.changeHistory.title")} ({changes.length})</summary>
      <div className="trace-relation-list">
        {changes.map((change) => (
          <div key={change.id}>
            <strong>{change.action}</strong>
            <small>{change.actor.name ?? change.actor.type} · {change.createdAt}</small>
            {confidenceChange(change.before, change.after, t) ? <small>{confidenceChange(change.before, change.after, t)}</small> : null}
            {change.reason ? <small>{change.reason}</small> : null}
          </div>
        ))}
      </div>
    </details>
  );
}
function confidenceChange(
  before: unknown,
  after: unknown,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string | undefined {
  const previous = before && typeof before === "object" ? (before as Record<string, unknown>).confidence : undefined;
  const next = after && typeof after === "object" ? (after as Record<string, unknown>).confidence : undefined;
  if (typeof next !== "string") return undefined;
  const label = (value: unknown) =>
    typeof value === "string" && value === "high"
      ? t("trace.confidence.high")
      : typeof value === "string" && value === "medium"
        ? t("trace.confidence.medium")
        : typeof value === "string" && value === "low"
          ? t("trace.confidence.low")
          : t("trace.node.unassessed");
  return t("trace.changeHistory.confidence", { before: label(previous), after: label(next) });
}
