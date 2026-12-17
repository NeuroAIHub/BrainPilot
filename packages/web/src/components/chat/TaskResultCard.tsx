import { ChevronDown, LoaderCircle, Play } from "lucide-react";
import { useRef, useState } from "react";
import { parseResearchReview, splitResultSections, type TaskRecord } from "@brainpilot/protocol";
import { useT } from "../../i18n/useT";
import { api } from "../../utils/api";
import { workspaceAgentName } from "./agentName";

// The parser lives in @brainpilot/protocol so the runtime's partial-handoff
// check and this card cannot drift. Re-exported for callers/tests that import
// the helper from this module.
export { splitResultSections, type ResultSections } from "@brainpilot/protocol";

export type ResultCardState = "hidden" | "partial" | "blocked" | "resumed";
/** What the chat actually renders. `final` is opt-in via `showFinal`. */
export type TaskCardKind = ResultCardState | "final";

/**
 * Decide whether an expert group shows a partial/blocked result card. `final`
 * never does here — the live chat opts into the read-only final card with
 * `showFinal`, so this helper keeps its historical partial-only meaning.
 * A partial/blocked handoff shows until the task is resumed; a resumed task
 * keeps a one-line, expandable record of the previous handoff.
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

/** The card kind to render, including the read-only final handoff. */
export function taskCardKind(task: TaskRecord | undefined): TaskCardKind {
  if (!task) return "hidden";
  if (task.outcome === "final" && Boolean(task.reply ?? task.partial_reply)) return "final";
  return resultCardState(task);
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
  /**
   * Also render a final handoff as a default-collapsed, read-only card. The
   * live chat sets this; legacy/demo callers and the historical partial-only
   * helper keep their previous behavior.
   */
  showFinal?: boolean;
}

/** Result card rendered beneath the owning expert group. */
export function TaskResultCard({ task, sessionId, showFinal = false }: TaskResultCardProps) {
  const t = useT();
  const kind: TaskCardKind = showFinal ? taskCardKind(task) : resultCardState(task);
  const [resuming, setResuming] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const guard = useRef<ResumeOnce | undefined>(undefined);
  if (!guard.current) guard.current = new ResumeOnce();

  if (!task || kind === "hidden") return null;

  // A final result after a resume must show its own reply, not the old partial
  // text retained in partial_reply for the collapsed "已继续" card.
  const source = kind === "final"
    ? task.reply ?? task.partial_reply ?? ""
    : task.partial_reply ?? task.reply ?? "";
  const sections = splitResultSections(source);
  const agentName = workspaceAgentName(task.assigned_to, t);
  const isBlocked = kind === "blocked";
  const isResumed = kind === "resumed" || collapsed;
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

  if (kind === "final") {
    // parseResearchReview owns every Auditor/verdict check; a non-Auditor or
    // non-conforming final reply keeps the plain "view result" card. The
    // revision is the report's own number, never the version of the document
    // in hand.
    const review = parseResearchReview(task);
    let summaryText = t("chat.taskResult.view");
    let summaryLabel = t("chat.taskResult.finalSummary");
    if (review) {
      const verdict = t(`chat.taskResult.review.${review.verdict.toLowerCase()}`);
      summaryText = review.revision !== null
        ? t("chat.taskResult.review.withReport", { verdict, n: review.revision })
        : verdict;
      summaryLabel = t("chat.taskResult.finalReviewSummary", { verdict: summaryText });
    }
    return (
      <section
        className="task-result task-result--final"
        aria-label={t("chat.taskResult.finalLabel")}
      >
        <details>
          <summary aria-label={summaryLabel} title={summaryLabel}>
            <ChevronDown size={16} strokeWidth={1.75} className="task-result__chevron" aria-hidden="true" />
            <span className="task-result__final-label">
              {summaryText}
            </span>
            <span className="task-result__agent">{agentName}</span>
          </summary>
          {review ? (
            <p className="task-result__note">{t("chat.taskResult.review.verifyNote")}</p>
          ) : null}
          {task.pseudo_blocked === true ? (
            <p className="task-result__note">{t("chat.taskResult.pseudoBlocked")}</p>
          ) : null}
          {body}
        </details>
      </section>
    );
  }

  if (isResumed) {
    return (
      <section className="task-result task-result--collapsed" aria-label={t("chat.taskResult.resumedLabel")}>
        <details>
          <summary>
            <ChevronDown size={16} strokeWidth={1.75} className="task-result__chevron" aria-hidden="true" />
            <span className="task-result__resumed-text">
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
      <div className="task-result__header">
        <span className="task-result__status task-result__badge">
          {isBlocked ? t("chat.taskResult.blockedLabel") : t("chat.taskResult.partialLabel")}
        </span>
        <span className="task-result__agent">{agentName}</span>
      </div>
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
          title={continueLabel}
        >
          {resuming
            ? <LoaderCircle size={16} strokeWidth={1.75} className="task-result__spinner" aria-hidden="true" />
            : <Play size={16} strokeWidth={1.75} aria-hidden="true" />}
          <span>{continueLabel}</span>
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
