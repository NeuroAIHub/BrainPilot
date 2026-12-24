import { ChevronDown, Layers } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import type { TurnActivityGroup } from "./turnActivityGroups";
import type { RenderItem } from "../../contexts/messageGroups";
import type { ChatMessage } from "../../contracts/backend";
import { useT } from "../../i18n/useT";
import { TaskResultCard, taskCardKind } from "./TaskResultCard";
import { inferResearchPhase } from "./researchProgress";
import { summarizeLocalRetrieval } from "./toolOutcome";
import "./turnActivity.css";

interface TurnActivityProps {
  group: TurnActivityGroup;
  renderItem: (item: RenderItem) => ReactNode;
  timing?: string;
  sessionId?: string;
}

function collectSteps(items: readonly RenderItem[], out: ChatMessage[]): void {
  for (const item of items) {
    if (item.type === "activity") {
      out.push(...item.steps);
    } else if (item.type === "expertGroup") {
      collectSteps(item.items, out);
    }
  }
}

export function TurnActivity({ group, renderItem, timing, sessionId }: TurnActivityProps) {
  const t = useT();
  const language = t("languageCode") === "en-US" ? "en-US" : "zh-CN";
  const running = group.current && group.streaming;
  const actions = group.results.filter((task) => ["partial", "blocked"].includes(taskCardKind(task)));

  const steps = useMemo(() => {
    const collected: ChatMessage[] = [];
    collectSteps(group.items, collected);
    return collected;
  }, [group.items]);
  // One short obstacle label for the collapsed line. It is the only place a
  // local-library problem is repeated at turn level; tool rows stay quiet.
  const retrieval = summarizeLocalRetrieval(steps, language);
  const obstacle = retrieval
    && ["not-ready", "no-match", "failed", "empty"].includes(retrieval.state)
    ? retrieval.short
    : null;

  const phaseKey = inferResearchPhase(group.items, running);
  const phase = phaseKey ? t(phaseKey) : null;

  const label = phase ||
    (group.agents.size
      ? t("chat.turnActivity.experts", { count: group.agents.size })
      : t("chat.turnActivity.viewProcess"));

  const showFailure = group.failed
    && !running
    && !actions.length
    && phaseKey !== "chat.research.recovered"
    && retrieval?.state !== "recovered"
    && !obstacle;

  const hasHandedBack = group.results.some((task) => taskCardKind(task) === "final");
  const othersRunning = running && hasHandedBack;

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
          <ChevronDown size={16} strokeWidth={1.75} className="turn-activity__chevron" aria-hidden="true" />
          <span className="turn-activity__label">{label}</span>
          {timing && <span className="turn-activity__time">{timing}</span>}
          {obstacle && <span className="turn-activity__status turn-activity__status--hint">{obstacle}</span>}
          {showFailure && <span className="turn-activity__status turn-activity__status--error">{t("chat.turnActivity.failure")}</span>}
          {actions.length > 0 && (
            <span className="turn-activity__status turn-activity__status--action">{t("chat.turnActivity.needsAction")}</span>
          )}
        </summary>
        <div className="turn-activity__body">
          {actions.map(result)}
          {othersRunning && (
            <p className="turn-activity__note">
              {language === "zh-CN"
                ? "其他步骤进行中"
                : "Other steps in progress"}
            </p>
          )}
          {group.items.map(renderItem)}
        </div>
      </details>
    </div>
  );
}
