import { Info } from "lucide-react";
import { useMemo } from "react";
import { parseResearchReview } from "@brainpilot/protocol";
import type { TaskRecord } from "@brainpilot/protocol";
import { useT } from "../../i18n/useT";

/** Only the opening of the document is inspected; the body is never copied. */
const HEAD_CHARS = 600;
const HEAD_LINES = 6;

/** Markdown decoration that may precede a version or draft marker. */
const LINE_DECORATION = /^[\s#>*_`~|\-–—[【（(]+/;
const VERSION_MARKER = /^(?:版本号?|Revision|Version)[\s*_`]*[:：]?[\s*_`]*[vr]?\d/i;
const DRAFT_MARKER = /^(?:(?:状态|Status)[\s*_`]*[:：][\s*_`]*)?(?:草稿(?![箱纸])|Draft(?![a-z]))/i;

/** A report file directly under docs/audits/, the only place reports are written. */
const AUDIT_REPORT_PATH = /^docs\/audits\/[^/]+\.md$/;

export type ReviewNoticeState =
  /** An audit report. `revision` is set only for the one task that produced it. */
  | { kind: "report"; matched: boolean; revision: number | null }
  /** Another document that has not been compared with any review record. */
  | { kind: "notCompared" };

/** True when the document opens with an explicit version or draft marker. */
export function hasVersionOrDraftOpening(text: string): boolean {
  const lines = text.slice(0, HEAD_CHARS).split(/\r?\n/);
  let seen = 0;
  for (const raw of lines) {
    const line = raw.replace(LINE_DECORATION, "");
    if (!line) continue;
    if (VERSION_MARKER.test(line) || DRAFT_MARKER.test(line)) return true;
    seen += 1;
    if (seen >= HEAD_LINES) break;
  }
  return false;
}

/**
 * Decide which note, if any, belongs above a session `docs/` Markdown preview.
 *
 * The verdict is deliberately never read: neither a task, a file name nor the
 * file text may turn into a pass / fail claim here. A report is labelled only
 * when exactly one confirmed review task names this exact path, and the number
 * shown is that task's report number — not the version of the user's plan.
 */
export function resolveReviewNotice(
  relativePath: string,
  tasks: readonly TaskRecord[] | null | undefined,
  text: string,
  unsaved = false,
): ReviewNoticeState | null {
  if (!relativePath.startsWith("docs/") || !/\.(?:md|markdown)$/i.test(relativePath)) return null;

  const reportPaths: Array<{ reportPath: string | null; revision: number | null }> = [];
  for (const task of tasks ?? []) {
    const review = parseResearchReview(task);
    if (review) reportPaths.push({ reportPath: review.reportPath, revision: review.revision });
  }

  if (AUDIT_REPORT_PATH.test(relativePath)) {
    const owners = reportPaths.filter((review) => review.reportPath === relativePath);
    // Unsaved edits mean the text on screen is no longer the recorded report.
    if (owners.length !== 1 || unsaved) return { kind: "report", matched: false, revision: null };
    const { revision } = owners[0]!;
    return {
      kind: "report",
      matched: true,
      revision: typeof revision === "number" && Number.isInteger(revision) && revision >= 0 ? revision : null,
    };
  }

  // Other reports in the session never imply this document was reviewed.
  if (reportPaths.length > 0 || hasVersionOrDraftOpening(text)) return { kind: "notCompared" };
  return null;
}

interface ReviewNoticeProps {
  /** Workspace-relative path of the previewed file, e.g. "docs/plan.md". */
  relativePath: string;
  /** Task ledger of the session that owns this file; older hosts omit it. */
  tasks?: readonly TaskRecord[] | null;
  /** The Markdown text currently on screen. */
  text: string;
  /** The text on screen has unsaved edits. */
  unsaved?: boolean;
}

/**
 * One quiet line above a session `docs/` Markdown preview, so an older review
 * report is not mistaken for a check of the document in hand. The caller owns
 * the "is this a loaded, read-only Markdown preview" decision.
 */
export function ReviewNotice({ relativePath, tasks, text, unsaved = false }: ReviewNoticeProps) {
  const t = useT();
  const head = text.slice(0, HEAD_CHARS);
  const notice = useMemo(
    () => resolveReviewNotice(relativePath, tasks, head, unsaved),
    [head, relativePath, tasks, unsaved],
  );

  if (!notice) return null;

  return (
    <div className="file-preview__review" role="note">
      <span aria-label={t("files.review.icon")} className="file-preview__review-icon" role="img">
        <Info aria-hidden="true" size={14} strokeWidth={1.75} />
      </span>
      <span className="file-preview__review-text">
        {notice.kind === "report" && notice.matched ? (
          <span className="file-preview__review-label">
            {t("files.review.reportLabel")}
            {notice.revision !== null ? ` · ${t("files.review.reportRevision", { n: notice.revision })}` : ""}
          </span>
        ) : null}
        <span>{t(notice.kind === "report" ? "files.review.verifySource" : "files.review.notCompared")}</span>
      </span>
    </div>
  );
}
