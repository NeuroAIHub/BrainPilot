import { ChevronDown, LoaderCircle, Play } from "lucide-react";
import { useRef, useState } from "react";
import type { TaskRecord } from "@brainpilot/protocol";
import { useT } from "../../i18n/useT";
import { api } from "../../utils/api";
import { displayAgentName } from "./agentName";

/** The three handoff sections plus the raw fallback. */
export interface ResultSections {
  done?: string;
  remaining?: string;
  next?: string;
  raw?: string;
}

const DONE_LABEL = /已完成[:：]/;
const MISSING_LABEL = /还差什么[:：]/;
const NEXT_LABEL = /建议下一步[:：]/;

function sectionBetween(text: string, start: RegExp, end?: RegExp): string | undefined {
  const match = start.exec(text);
  if (!match || match.index === undefined) return undefined;
  const from = match.index + match[0].length;
  const rest = text.slice(from);
  const endMatch = end ? end.exec(rest) : undefined;
  const value = (endMatch ? rest.slice(0, endMatch.index) : rest).trim();
  return value || undefined;
}

/**
 * Split a three-section handoff into labelled parts. A reply that does not
 * contain all three labels is returned whole as `raw` so nothing is lost.
 */
export function splitResultSections(text: string): ResultSections {
  const normalized = text.trim();
  if (!normalized) return { raw: "" };
  if (!DONE_LABEL.test(normalized) || !MISSING_LABEL.test(normalized) || !NEXT_LABEL.test(normalized)) {
    return { raw: normalized };
  }
  return {
    done: sectionBetween(normalized, DONE_LABEL, MISSING_LABEL),
    remaining: sectionBetween(normalized, MISSING_LABEL, NEXT_LABEL),
    next: sectionBetween(normalized, NEXT_LABEL),
  };
}

export type ResultCardState = "hidden" | "partial" | "blocked" | "resumed";

/**
 * Decide whether an expert group shows a result card. `final` never does; a
 * partial/blocked handoff shows until the task is resumed; a resumed task keeps
 * a one-line, expandable record of the previous handoff.
 */
export function resultCardState(task: TaskRecord | undefined): ResultCardState {
  if (!task) return "hidden";
  const outcome = task.outcome ?? (task.partial ? "partial" : undefined);
  if (outcome === "final") return "hidden";
  if (outcome === "partial") return "partial";
  if (outcome === "blocked") return "blocked";
  if (
    task.status === "pending"
    && (task.resume_count ?? 0) > 0
    && Boolean(task.partial_reply ?? task.reply)
  ) return "resumed";
  if (task.partial === true) return "partial";
  return "hidden";
}

/**
 * One resume call per task. The button is disabled while a call is in flight;
 * this guard also protects against two click handlers racing in the same tick.
 */
export class ResumeOnce {
  private readonly inFlight = new Set<string>();

  async run(taskId: string, call: () => Promise<void>): Promise<boolean> {
    if (this.inFlight.has(taskId)) return false;
    this.inFlight.add(taskId);
    try {
      await call();
      return true;
    } finally {
      this.inFlight.delete(taskId);
    }
  }
}

export type ResumeTaskFn = (
  sessionId: string,
  taskId: string,
) => Promise<{ resumed: boolean; reason?: string }>;

/** The button's action, factored out so its single-call behaviour is testable. */
export async function resumeTaskOnce(
  guard: ResumeOnce,
  taskId: string,
  sessionId: string,
  resume: ResumeTaskFn,
): Promise<boolean> {
  return guard.run(taskId, async () => {
    // additional_steps is intentionally omitted: the runtime applies
    // DEFAULT_RESUME_STEPS when the request does not override it.
    const result = await resume(sessionId, taskId);
    if (!result.resumed) throw new Error(result.reason ?? "resume_failed");
  });
}

interface TaskResultCardProps {
  task?: TaskRecord;
  sessionId?: string;
}

/** Three-section result card rendered beneath the owning expert group. */
export function TaskResultCard({ task, sessionId }: TaskResultCardProps) {
  const t = useT();
  const state = resultCardState(task);
  const [resuming, setResuming] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const guard = useRef<ResumeOnce | undefined>(undefined);
  if (!guard.current) guard.current = new ResumeOnce();

  if (!task || state === "hidden") return null;

  const sections = splitResultSections(task.partial_reply ?? task.reply ?? "");
  const agentName = displayAgentName(task.assigned_to, t);
  const isBlocked = state === "blocked";
  const isResumed = state === "resumed" || collapsed;
  const resumeCount = task.resume_count ?? 1;

  const body = (
    <div className="task-result__body">
      {sections.raw !== undefined ? (
        <p className="task-result__raw">{sections.raw || t("chat.taskResult.empty")}</p>
      ) : (
        <>
          <div className="task-result__section">
            <span className="task-result__label">{t("chat.taskResult.done")}</span>
            <span className="task-result__text">{sections.done}</span>
          </div>
          <div className="task-result__section">
            <span className="task-result__label">{t("chat.taskResult.missing")}</span>
            <span className="task-result__text">{sections.remaining}</span>
          </div>
          <div className="task-result__section">
            <span className="task-result__label">{t("chat.taskResult.next")}</span>
            <span className="task-result__text">{sections.next}</span>
          </div>
        </>
      )}
    </div>
  );

  if (isResumed) {
    return (
      <section className="task-result task-result--collapsed" aria-label={t("chat.taskResult.resumedLabel")}>
        <details>
          <summary>
            <ChevronDown size={14} className="task-result__chevron" aria-hidden="true" />
            <span className="task-result__collapsed-text">
              {t("chat.taskResult.resumedSummary", { agent: agentName, count: resumeCount })}
            </span>
          </summary>
          {body}
        </details>
      </section>
    );
  }

  const continueLabel = resuming ? t("chat.taskResult.continuing") : t("chat.taskResult.continue");
  const resume = async () => {
    if (!sessionId || resuming) return;
    setError(null);
    setResuming(true);
    try {
      const started = await resumeTaskOnce(
        guard.current!,
        task.id,
        sessionId,
        (sid, tid) => api.sessions.resumeTask(sid, tid),
      );
      if (started) setCollapsed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setResuming(false);
    }
  };

  return (
    <section
      className={`task-result${isBlocked ? " task-result--blocked" : " task-result--partial"}`}
      aria-label={isBlocked ? t("chat.taskResult.blockedLabel") : t("chat.taskResult.partialLabel")}
    >
      <header className="task-result__header">
        <span className="task-result__badge">
          {isBlocked ? t("chat.taskResult.blockedLabel") : t("chat.taskResult.partialLabel")}
        </span>
        <span className="task-result__agent">{agentName}</span>
      </header>
      {task.pseudo_blocked === true ? (
        <p className="task-result__note">{t("chat.taskResult.pseudoBlocked")}</p>
      ) : null}
      {body}
      <div className="task-result__actions">
        <button
          type="button"
          className="task-result__continue"
          onClick={() => void resume()}
          disabled={resuming || !sessionId}
        >
          {resuming
            ? <LoaderCircle size={14} className="task-result__spinner" aria-hidden="true" />
            : <Play size={14} aria-hidden="true" />}
          {continueLabel}
        </button>
        {error ? (
          <span className="task-result__error" role="alert">
            {t("chat.taskResult.resumeFailed", { reason: error })}
          </span>
        ) : null}
      </div>
    </section>
  );
}
