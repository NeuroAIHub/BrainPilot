import { AlertCircle, ClipboardCheck, FileText } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { parseResearchReview } from "@brainpilot/protocol";
import type { TaskRecord } from "@brainpilot/protocol";
import type { AuditReport } from "../../contracts/backend";
import type { TranslateVars } from "../../i18n/translate";
import { api } from "../../utils/api";

type TaskReview = {
  task: TaskRecord;
  review: NonNullable<ReturnType<typeof parseResearchReview>>;
};

export function AuditReportsPanel({
  sessionId,
  revision,
  tasks,
  onSelectArtifact,
  t,
}: {
  sessionId?: string;
  revision?: number;
  tasks?: TaskRecord[];
  onSelectArtifact?: (path: string) => void;
  t: (key: string, vars?: TranslateVars) => string;
}) {
  const [loadedReports, setLoadedReports] = useState<{
    sessionId: string;
    items: AuditReport[];
  } | null>(null);

  useEffect(() => {
    if (!sessionId) {
      setLoadedReports(null);
      return;
    }
    let cancelled = false;
    void api.sessions.getAuditReports(sessionId)
      .then((items) => {
        if (!cancelled) setLoadedReports({ sessionId, items: items.slice().reverse() });
      })
      .catch(() => {
        if (!cancelled) setLoadedReports({ sessionId, items: [] });
      });
    return () => { cancelled = true; };
  }, [sessionId, revision]);

  // Render only reports fetched for the session currently on screen, so a
  // session switch never flashes the previous session's legacy reports.
  const reports = sessionId && loadedReports?.sessionId === sessionId
    ? loadedReports.items
    : [];

  // parseResearchReview owns every Auditor/verdict check. The revision is the
  // report's own number, never the version of the document in hand.
  const reviews = useMemo<TaskReview[]>(() => {
    if (!sessionId || !tasks?.length) return [];
    return tasks
      .map((task) => ({ task, review: parseResearchReview(task) }))
      .filter((item): item is TaskReview => item.review !== null)
      .sort((a, b) => (b.task.completed_at ?? 0) - (a.task.completed_at ?? 0));
  }, [sessionId, tasks]);

  const count = reports.length + reviews.length;
  if (!sessionId || count === 0) return null;

  return (
    <details className="trace-detail__section trace-audit-reports">
      <summary><ClipboardCheck size={13} /> {t("trace.audit.title", { count })}</summary>
      <div className="trace-audit-reports__list">
        <div className="trace-audit-report__notice">
          <AlertCircle size={12} aria-hidden="true" />
          <span>{t("trace.audit.disclaimer")}</span>
        </div>
        {reviews.map(({ task, review }) => {
          const verdict = t(`chat.taskResult.review.${review.verdict.toLowerCase()}`);
          const summary = review.revision !== null
            ? t("chat.taskResult.review.withReport", { verdict, n: review.revision })
            : verdict;
          return (
            <article key={task.id}>
              <header>
                <div className="trace-audit-report__title">
                  <strong>{summary.replace(/ (R\d+)$/, " $1")}</strong>
                </div>
                {task.completed_at ? (
                  <small className="trace-audit-report__meta">
                    {new Date(task.completed_at).toLocaleString()}
                  </small>
                ) : null}
              </header>
              <div className="trace-audit-report__actions">
                {review.reportPath && !review.inline && onSelectArtifact ? (
                  <button
                    type="button"
                    className="trace-audit-report__open"
                    onClick={() => onSelectArtifact(`/workspace/${review.reportPath}`)}
                  >
                    <FileText size={12} aria-hidden="true" />
                    {t("trace.audit.openReport")}
                  </button>
                ) : null}
                <details>
                  <summary>{t("trace.audit.viewReply")}</summary>
                  <div className="trace-audit-report__content">
                    <pre>{task.reply}</pre>
                  </div>
                </details>
              </div>
            </article>
          );
        })}
        {reports.map((report) => {
          const targetLabel = report.target?.nodeId
            ? t("trace.audit.targetNode", { nodeId: report.target.nodeId })
            : report.kind === "deliverable"
            ? t("trace.audit.targetDeliverable")
            : t("trace.audit.targetTrace");

          return (
            <article key={report.id} data-risk={report.risk}>
              <header>
                <div className="trace-audit-report__title">
                  <strong>{report.summary}</strong>
                  <span className="trace-audit-report__badge" data-risk={report.risk}>
                    {t(`trace.audit.risk.${report.risk}`)}
                  </span>
                </div>
                <small className="trace-audit-report__meta">
                  {t("trace.audit.automated")} · {targetLabel}
                </small>
              </header>
              <details>
                <summary>{t("trace.audit.viewFull")}</summary>
                <div className="trace-audit-report__content">
                  <pre>{report.report}</pre>
                </div>
              </details>
            </article>
          );
        })}
      </div>
    </details>
  );
}
