import { ChevronDown, Layers } from "lucide-react";
import type { ReactNode } from "react";
import type { TurnActivityGroup } from "./turnActivityGroups";
import type { RenderItem } from "../../contexts/messageGroups";
import { useT } from "../../i18n/useT";
import { TaskResultCard, taskCardKind } from "./TaskResultCard";
import "./turnActivity.css";

interface TurnActivityProps {
  group: TurnActivityGroup;
  renderItem: (item: RenderItem) => ReactNode;
  timing?: string;
  sessionId?: string;
}

export function TurnActivity({ group, renderItem, timing, sessionId }: TurnActivityProps) {
  const t = useT();
  const running = group.current && group.streaming;
  const label = running && !timing
    ? t("chat.turnActivity.processing")
    : group.agents.size
      ? t("chat.turnActivity.experts", { count: group.agents.size })
      : t("chat.turnActivity.viewProcess");
  const actions = group.results.filter((task) => ["partial", "blocked"].includes(taskCardKind(task)));
  const result = (task: typeof group.results[number]) => (
    <TaskResultCard
      key={task.id + ":" + (task.resume_count ?? 0) + ":" + taskCardKind(task)}
      task={task}
      sessionId={sessionId}
      showFinal
    />
  );
  // Native details retains the user's choice across stream updates. Keep
  // actionable handoffs first, so the same single click exposes Continue.
  return (
    <div className="turn-activity">
      <details>
        <summary className="turn-activity__summary" title={t("chat.turnActivity.expand")}>
          {running ? <span className="turn-activity__dot" aria-hidden="true" /> : null}
          <ChevronDown size={14} className="turn-activity__chevron" aria-hidden="true" />
          <Layers size={13} className="turn-activity__icon" aria-hidden="true" />
          <span className="turn-activity__label">{label}</span>
          {timing && <span className="turn-activity__time">{timing}</span>}
          {group.failed && !actions.length && <span className="turn-activity__badge">{t("chat.turnActivity.failure")}</span>}
          {actions.length > 0 && (
            <span className="turn-activity__badge">{t("chat.turnActivity.needsAction")}</span>
          )}
        </summary>
        <div className="turn-activity__body">
          {actions.map(result)}
          {group.items.map(renderItem)}
        </div>
      </details>
    </div>
  );
}
