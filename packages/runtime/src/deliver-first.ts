/**
 * Host-owned "deliver first" guard.
 *
 * rc.3 accepted a delegated result by asking the user how to proceed (or by
 * dispatching an auditor) before showing the expert's result. Persona prose is
 * not enough: the runtime arms this guard for the principal turn triggered by
 * an expert handoff and rejects `dispatch_task` / `ask_user` until the model
 * has produced user-facing text in that run. The guard is disarmed by a new
 * explicit user message, so a user-initiated turn is never blocked.
 */
export const DELIVER_FIRST_BLOCK_MESSAGE =
  "先把成果交付给用户：请先用一条面向用户的消息说明已完成的内容、文件路径和还差什么，" +
  "再决定是否派单或询问。这个结果卡已经展示给用户，不需要先问「如何继续」。";

const GUARDED_TOOLS: ReadonlySet<string> = new Set(["dispatch_task", "ask_user"]);

export class DeliverFirstGuard {
  private armed = false;
  private delivered = false;

  /** Arm for the current principal run triggered by an expert handoff. */
  arm(): void {
    this.armed = true;
    this.delivered = false;
  }

  /** A new explicit user turn owns its own ordering; stop guarding. */
  disarm(): void {
    this.armed = false;
    this.delivered = false;
  }

  isArmed(): boolean {
    return this.armed;
  }

  hasDelivered(): boolean {
    return this.delivered;
  }

  /** Any visible assistant text counts as the delivery for this run. */
  noteUserFacingText(text: string): void {
    if (this.armed && text.trim().length > 0) this.delivered = true;
  }

  /** Reason to reject a coordination tool call, or undefined when allowed. */
  blockReason(toolName: string): string | undefined {
    if (!this.armed || this.delivered) return undefined;
    return GUARDED_TOOLS.has(toolName) ? DELIVER_FIRST_BLOCK_MESSAGE : undefined;
  }
}
