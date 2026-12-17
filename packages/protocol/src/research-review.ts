import type { TaskRecord } from "./events.js";

/** A handoff from the Auditor, not a verification of the current workspace. */
export interface ResearchReview {
  verdict: "PASS" | "REVISE" | "BLOCK";
  /** A relative report reference only. Parsing grants no file access. */
  reportPath: string | null;
  /** Report number only. It cannot establish a file version or validate citations. */
  revision: number | null;
  inline: boolean;
}

const reportFile = /^docs\/audits\/([A-Za-z0-9][A-Za-z0-9_-]{0,251})\.md$/;
const deviceName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** Parse only a current, final Auditor reply. Never infer a verdict from prose,
 * artifacts, prior partial replies, or the contents of a Markdown file. */
export function parseResearchReview(task: TaskRecord): ResearchReview | null {
  if (task.assigned_to !== "auditor" || task.status !== "replied" || task.outcome !== "final"
    || task.partial === true || typeof task.reply !== "string") return null;

  const lines = task.reply.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const verdict = /^Verdict:[ \t]+(PASS|REVISE|BLOCK)$/.exec(lines[0] ?? "")?.[1];
  if (verdict !== "PASS" && verdict !== "REVISE" && verdict !== "BLOCK") return null;

  // A quoted, repeated or conflicting label must not silently win.
  const labels = task.reply.match(/\b(?:verdict|report)[\s*_`~]*[:：]/gi);
  if (labels?.length !== 2) return null;
  const index = lines.findIndex((line) => line.startsWith("Report:"));
  if (index < 1 || lines.slice(1, index).some((line) => /^(?:```|~~~)/.test(line))) return null;
  const value = /^Report:[ \t]+(\S+)$/.exec(lines[index]!)?.[1];
  if (!value) return null;
  if (value === "inline") return { verdict, reportPath: null, revision: null, inline: true };

  const stem = reportFile.exec(value)?.[1];
  if (!stem || deviceName.test(stem)) return null;
  const number = Number(/-r([1-9][0-9]*)$/.exec(stem)?.[1]);
  return { verdict, reportPath: value, revision: Number.isSafeInteger(number) ? number : null, inline: false };
}
