/**
 * Host-owned "deliver first" guard.
 *
 * rc.3 accepted a delegated result by asking the user how to proceed (or by
 * dispatching an auditor) before showing the expert's result. Persona prose is
 * not enough: the runtime arms this guard for the principal turn triggered by
 * an expert handoff and rejects `dispatch_task` / `ask_user` / `resume_task`
 * until the model has produced a real delivery in that run. The guard is
 * disarmed by a new explicit user message, so a user-initiated turn (including
 * one that says "继续" and resumes a task) is never blocked.
 *
 * rc.4 treated ANY non-empty text as a delivery. A one-line process note
 * ("文件已核验存在且结构完整。现在读取…") cleared the guard before the expert's
 * result reached the user. A delivery must now show at least one concrete
 * signal: a file path from the expert's own reply, all three handoff labels, or
 * enough substance to be a result rather than narration.
 */
import { hasResultSections } from "@brainpilot/protocol";
import { extractReplyArtifacts } from "./step-budget.js";

export const DELIVER_FIRST_BLOCK_MESSAGE =
  "先把成果交付给用户：请先用一条面向用户的消息说明已完成的内容、文件路径和还差什么，" +
  "再决定是否派单或询问。这个结果卡已经展示给用户，不需要先问「如何继续」。";

/**
 * Minimum non-whitespace characters for text with no path and no three-section
 * labels to count as a delivery. The real false positive that motivated rc.5
 * was a 32-character process note ("文件已核验存在且结构完整。现在读取审计流程的
 * PI 参考与请求模板。"); 80 is 2.5x that, so ordinary narration stays blocked,
 * while a concrete delivery (which almost always also carries a path or the
 * three labels) clears comfortably. Keep this in sync with the fixture in
 * `__tests__/deliver-first-criteria.test.ts`.
 */
export const DELIVER_MIN_NON_WHITESPACE_CHARS = 80;

/**
 * Coordination tools that move an expert's result forward before the user has
 * seen it. `resume_task` is included because rc.4 showed the principal could
 * resume a partial task by itself, collapsing the result card before the user
 * had a chance to read it or press "继续".
 */
export const DELIVER_FIRST_GUARDED_TOOLS: ReadonlySet<string> = new Set([
  "dispatch_task",
  "ask_user",
  "resume_task",
]);

/** The expert result this guard run is teaching the principal to deliver. */
export interface ExpertHandoff {
  reply?: string;
  artifacts?: readonly string[];
}

function nonWhitespaceLength(text: string): number {
  return text.replace(/\s+/g, "").length;
}

/** Relative workspace paths for an absolute artifact path, when present. */
function artifactCandidates(artifact: string): string[] {
  const value = artifact.trim();
  if (!value) return [];
  const out = new Set<string>([value]);
  const marker = "/workspaces/";
  const at = value.indexOf(marker);
  if (at >= 0) {
    const rest = value.slice(at + marker.length);
    const slash = rest.indexOf("/");
    if (slash >= 0) out.add(rest.slice(slash + 1));
  }
  return [...out];
}

/**
 * True when text is a user-facing delivery of the expert's result.
 *
 * 1. It contains a workspace path that also appears in the expert's reply or
 *    declared artifacts (`extractReplyArtifacts`).
 * 2. It contains all three handoff labels, so the principal is quoting or
 *    rewriting the structured result.
 * 3. It has at least `DELIVER_MIN_NON_WHITESPACE_CHARS` of substance.
 */
export function isDeliveryText(
  text: string,
  handoffArtifacts: readonly string[] = [],
): boolean {
  const body = text.trim();
  if (!body) return false;
  if (hasResultSections(body)) return true;
  const paths = handoffArtifacts.flatMap(artifactCandidates);
  if (paths.some((path) => body.includes(path))) return true;
  return nonWhitespaceLength(body) >= DELIVER_MIN_NON_WHITESPACE_CHARS;
}

export class DeliverFirstGuard {
  private armed = false;
  private delivered = false;
  private handoffArtifacts: string[] = [];

  /** Arm for the current principal run triggered by an expert handoff. */
  arm(handoff?: ExpertHandoff): void {
    this.armed = true;
    this.delivered = false;
    const paths = new Set<string>();
    for (const path of extractReplyArtifacts(handoff?.reply ?? "")) paths.add(path);
    for (const path of handoff?.artifacts ?? []) {
      const value = path.trim();
      if (value) paths.add(value);
    }
    this.handoffArtifacts = [...paths];
  }

  /** A new explicit user turn owns its own ordering; stop guarding. */
  disarm(): void {
    this.armed = false;
    this.delivered = false;
    this.handoffArtifacts = [];
  }

  isArmed(): boolean {
    return this.armed;
  }

  hasDelivered(): boolean {
    return this.delivered;
  }

  /** Only a real delivery clears the guard; narration alone does not. */
  noteUserFacingText(text: string): void {
    if (!this.armed || this.delivered) return;
    if (isDeliveryText(text, this.handoffArtifacts)) this.delivered = true;
  }

  /** Reason to reject a coordination tool call, or undefined when allowed. */
  blockReason(toolName: string): string | undefined {
    if (!this.armed || this.delivered) return undefined;
    return DELIVER_FIRST_GUARDED_TOOLS.has(toolName) ? DELIVER_FIRST_BLOCK_MESSAGE : undefined;
  }
}
