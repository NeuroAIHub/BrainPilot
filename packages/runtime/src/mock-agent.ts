/**
 * Mock AgentSession (BP_MOCK=1). Deterministic, no API calls.
 *
 * Emits a scripted Pi event stream that exercises the SAME translator the real
 * Pi session feeds (agent_start → message_start → message_update(text_delta)*
 * → message_end → tool_execution_* (optional) → agent_end). This lets tests +
 * CI cover the full orchestration path without burning quota.
 *
 * Prompt control protocol (so tests can drive behavior):
 *   - default: streams a short scripted assistant reply.
 *   - contains "[[tool:NAME {json}]]": invokes system tool NAME with parsed
 *     args and emits tool_execution_start/end around it.
 *   - contains "[[error]]": emits an agent-level failure (auto_retry then end).
 *   - contains "[[write-denied]]": emits a failed `write` tool result whose
 *     text is the real durable-storage denial (including the container path).
 *   - contains "[[fail-no-reason]]": emits a failed system message with an
 *     empty body, exercising the UI's 「没有记录原因」 fallback.
 *   - contains "[[slow:N]]": stays completely silent for N seconds (no events
 *     at all, so the UI still shows "waiting for the model"), then streams the
 *     normal reply. Stopping during the silence cancels the timer and ends the
 *     prompt with no events.
 *   - contains "[[slow-expert:N]]": the same silence, but ONLY for a non-principal
 *     session. Useful when a delegated task contract must pause its expert
 *     without delaying the principal that dispatches it.
 *   - contains "[[loop-forever:N tool:NAME {json} complete:partial delay:MS]]":
 *     a realistic ReAct loop. After the host withdraws NAME, every turn still
 *     runs, receives "Tool NAME not found", and produces another turn instead of
 *     ending — exactly the real-Pi behaviour that used to hang the wrap-up.
 *     `complete:partial|blocked`, when present, calls complete_task once the
 *     tool is withdrawn (the normal, compliant path) and then stops.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { IAgentSession, PiAgentEvent, PromptOptions, SystemTool } from "./types.js";
import type { ThinkingLevel } from "@brainpilot/protocol";
import { PROVIDER_MAX_RETRIES } from "./pi-retry.js";
import { denyEphemeralWriteReason } from "./managed-path-rewrite.js";

/** Mock-only prompt controls. Recognized by MockAgentSession (BP_MOCK=1) only. */
export const MOCK_WRITE_DENIED_CONTROL = "[[write-denied]]";
export const MOCK_FAIL_NO_REASON_CONTROL = "[[fail-no-reason]]";
/**
 * `[[deliver-first-probe]]` — principal-only verification fixture for the
 * host-owned deliver-first guard: say one short process note (which must NOT
 * clear the guard), try `dispatch_task`, then deliver the result and retry.
 * The expert handoff carries the marker, so the browser run exercises the real
 * arm → block → deliver → allow sequence.
 */
export const MOCK_DELIVER_FIRST_PROBE = "[[deliver-first-probe]]";
/**
 * `[[deliver-first-resume-probe]]` — principal-only rc.5b fixture: try
 * `resume_task` before delivering (must be blocked by the host guard), deliver
 * the expert result, then resume the same task with the default budget.
 */
export const MOCK_DELIVER_FIRST_RESUME_PROBE = "[[deliver-first-resume-probe]]";
/**
 * `[[final-write-probe]]` — expert-only rc.5b fixture: on the final step, save
 * the result to the workspace and then call complete_task(final). Used for the
 * browser evidence that the final turn can keep its file.
 */
export const MOCK_FINAL_WRITE_PROBE = "[[final-write-probe]]";
/**
 * `[[partial-with-resume-probe]]` — expert-only rc.5b fixture: hand back a
 * partial result whose text carries the principal resume probe. The marker is
 * not a nested tool directive, so a later resume notification cannot re-run
 * the completion.
 */
export const MOCK_PARTIAL_RESUME_PROBE = "[[partial-with-resume-probe]]";
/** `[[slow:N]]` — N seconds of complete event silence before the reply. */
export const MOCK_SLOW_CONTROL_RE = /\[\[slow:(\d+(?:\.\d+)?)\]\]/;
/** `[[slow-expert:N]]` — silence that only the non-principal expert honours. */
export const MOCK_EXPERT_SLOW_CONTROL_RE = /\[\[slow-expert:(\d+(?:\.\d+)?)\]\]/;
const MOCK_DENIED_WRITE_PATH = "/root/.bp-root/workspaces/mock-session/report.md";

export interface MockSessionConfig {
  sessionId: string;
  agentName: string;
  /** Session workspace; used by the browser final-write fixture. */
  cwd?: string;
  systemTools: SystemTool[];
  /** Scripted assistant text (default: deterministic per agent). */
  scriptText?: string;
}

const TOOL_RE = /\[\[tool:([a-zA-Z_0-9]+)\s*(\{.*?\})?\]\]/;
/**
 * Mock-only multi-turn loop fixture:
 *   [[loop:N tool:NAME {json} progress:已找到 {step} 篇候选]]
 * Repeats one model turn N times inside one prompt so tests can prove the host
 * stops a tool-calling loop at the task step budget. `progress`, when present,
 * calls report_progress every fifth turn (verification fixture only).
 */
const LOOP_RE = /\[\[loop:(\d+)\s+tool:([a-zA-Z_0-9]+)\s*(\{.*?\})?(?:\s+progress:(.+?))?(?:\s+delay:(\d+))?\]\]/;
/**
 * Real-Pi regression fixture. Unlike `[[loop:...]]`, it does NOT stop when the
 * host withdraws the tool: it emits `Tool <name> not found` and starts another
 * turn until the host aborts the run. Optional `complete:partial|blocked`
 * models the compliant model that calls complete_task on its final turn.
 */
const LOOP_FOREVER_RE = /\[\[loop-forever:(\d+)\s+tool:([a-zA-Z_0-9]+)\s*(\{.*?\})?(?:\s+complete:(partial|blocked))?(?:\s+delay:(\d+))?\]\]/;
const TASK_ID_RE = /task_id="([^"]+)"/;
export const MOCK_PARTIAL_TEXT =
  "已完成：已拿到当前候选与元数据。\n\n还差什么：预算用尽，尚未完成最终核验与文件保存。\n\n建议下一步：确认后在同一专家上续做。";

export class MockAgentSession implements IAgentSession {
  readonly sessionId: string;
  private readonly listeners = new Set<(e: PiAgentEvent) => void>();
  private readonly toolMap: Map<string, SystemTool>;
  /** Tools declared to the model; host budget can shrink this between turns. */
  private activeToolNames: Set<string>;
  private readonly initialToolNames: Set<string>;
  /**
   * Every prompt text the session received, including streamed follow-ups.
   * Test-only observability: lets assertions prove the final instruction was
   * injected exactly once even after the model overran the budget.
   */
  readonly history: string[] = [];
  /** Tool-set changes, annotated with how many turns had completed. */
  readonly restrictions: Array<{ tools: string[]; streaming: boolean; turnEnds: number }> = [];
  /** Number of `abort()` calls; proves the budget hard-stop actually fired. */
  abortCount = 0;
  private turnEndCount = 0;
  /** Follow-ups injected while a loop is running (Pi-compatible queue). */
  private pendingFollowUps: string[] = [];
  private aborted = false;
  private disposed = false;
  private processing = false;
  private sleepTimer: ReturnType<typeof setTimeout> | undefined;
  private sleepResolve: (() => void) | undefined;

  constructor(private readonly cfg: MockSessionConfig) {
    this.sessionId = cfg.sessionId;
    this.toolMap = new Map(cfg.systemTools.map((t) => [t.name, t]));
    this.activeToolNames = new Set(this.toolMap.keys());
    this.initialToolNames = new Set(this.activeToolNames);
  }

  setActiveToolsByName(toolNames: string[]): void {
    this.restrictions.push({ tools: [...toolNames], streaming: this.processing, turnEnds: this.turnEndCount });
    this.activeToolNames = new Set(toolNames.filter((name) => this.toolMap.has(name)));
  }

  restoreActiveTools(): void {
    this.activeToolNames = new Set(this.initialToolNames);
  }

  private isToolActive(name: string): boolean {
    return this.activeToolNames.has(name);
  }

  get isStreaming(): boolean {
    return this.processing;
  }

  subscribe(listener: (e: PiAgentEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setThinkingLevel(_level: ThinkingLevel): void {
    // Mock mode has no provider reasoning state; keep the production interface.
  }

  private emit(e: PiAgentEvent): void {
    if (e.type === "turn_end") this.turnEndCount += 1;
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        /* isolate */
      }
    }
  }

  private emitText(text: string): void {
    const msg = { role: "assistant", content: [] as Array<{ type: string; text?: string }> };
    this.emit({ type: "message_start", message: { ...msg } });
    this.emit({
      type: "message_update",
      message: { ...msg },
      assistantMessageEvent: { type: "text_delta", delta: text },
    });
    this.emit({
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text }],
        usage: { input: 10, output: Math.max(1, Math.ceil(text.length / 4)), totalTokens: 10 },
      },
    });
  }

  private async callMockTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<{ isError: boolean; text: string }> {
    const tool = this.toolMap.get(toolName);
    const toolCallId = `tc_${toolName}_${Date.now()}`;
    this.emit({ type: "tool_execution_start", toolCallId, toolName, args });
    if (!tool || !this.isToolActive(toolName)) {
      const text = `tool ${toolName} not available`;
      this.emit({ type: "tool_execution_end", toolCallId, toolName, result: text, isError: true });
      return { isError: true, text };
    }
    try {
      const res = await tool.execute(args);
      const text = res.content.map((item) => item.text).join("");
      this.emit({ type: "tool_execution_end", toolCallId, toolName, result: text, isError: res.isError ?? false });
      return { isError: res.isError ?? false, text };
    } catch (err) {
      const text = String((err as Error).message);
      this.emit({ type: "tool_execution_end", toolCallId, toolName, result: text, isError: true });
      return { isError: true, text };
    }
  }

  /**
   * rc.5b: the principal tries to resume the partial task before delivering.
   * The host guard must reject it; after the delivery the same resume succeeds
   * with the shared default budget.
   */
  private async runDeliverFirstResumeProbe(): Promise<void> {
    this.emitText("收到专家的部分结果，先尝试直接续做。");
    const blocked = await this.callMockTool("resume_task", { task_id: "task_000001" });
    void blocked;
    this.emitText(
      "先把结果交付给用户：\n\n已完成：专家已找到 3 篇候选并写入 docs/reports/theta_working_memory_refs.md。\n\n" +
      "还差什么：第 2、3 篇的 DOI 仍待核验。\n\n建议下一步：在同一专家上续做，把剩余预算用于核验。",
    );
    await this.callMockTool("resume_task", { task_id: "task_000001" });
  }

  /**
   * rc.5b final-step write fixture. The mock has no Pi builtin `write`, so it
   * writes the same workspace file directly and emits the matching tool event
   * before complete_task. Runtime availability of write/edit is covered by the
   * unit/integration tests; this fixture drives the browser evidence.
   */
  /**
   * rc.5b partial handoff used by the browser resume-guard scenario. No nested
   * tool directive is stored in the task contract, so resuming it does not
   * auto-complete again.
   */
  private async runPartialResumeProbe(text: string): Promise<void> {
    const taskId = TASK_ID_RE.exec(text)?.[1];
    this.emitText("先交回目前的部分结果。");
    this.emit({ type: "turn_end" });
    while (this.pendingFollowUps.length > 0) {
      const followUp = this.pendingFollowUps.shift()!;
      if (!followUp.includes("step-budget-final")) continue;
      this.emit({ type: "turn_start" });
      const complete = this.toolMap.get("complete_task");
      if (complete && taskId) {
        const reply = `${MOCK_PARTIAL_TEXT}\n\n[[deliver-first-resume-probe]]`;
        const id = `tc_partial_probe_${Date.now()}`;
        const args = { task_id: taskId, outcome: "partial", reply };
        this.emit({ type: "tool_execution_start", toolCallId: id, toolName: "complete_task", args });
        const result = await complete.execute(args);
        this.emit({
          type: "tool_execution_end",
          toolCallId: id,
          toolName: "complete_task",
          result: result.content.map((part) => part.text).join(""),
          isError: result.isError ?? false,
        });
      }
      this.emit({ type: "turn_end" });
    }
    this.emit({ type: "agent_end", messages: [], willRetry: false });
  }

  private async runFinalWriteProbe(text: string): Promise<void> {
    const taskId = TASK_ID_RE.exec(text)?.[1];
    this.emitText("先把已产出的成果写入文件，再交回。");
    this.emit({ type: "turn_end" });
    while (this.pendingFollowUps.length > 0) {
      const followUp = this.pendingFollowUps.shift()!;
      if (!followUp.includes("step-budget-final")) continue;
      this.emit({ type: "turn_start" });
      const relative = "docs/reports/rc5b-final-write.md";
      const absolute = join(this.cfg.cwd ?? process.cwd(), relative);
      const content = "# rc5b 最终成果\n\n最终步写入文件后再交回。\n";
      await mkdir(dirname(absolute), { recursive: true });
      await writeFile(absolute, content, "utf8");
      const writeId = `tc_final_write_${Date.now()}`;
      this.emit({
        type: "tool_execution_start",
        toolCallId: writeId,
        toolName: "write",
        args: { path: relative, content },
      });
      this.emit({
        type: "tool_execution_end",
        toolCallId: writeId,
        toolName: "write",
        result: `wrote ${relative}`,
        isError: false,
      });
      const complete = this.toolMap.get("complete_task");
      if (complete && taskId) {
        const reply =
          "已完成：最终成果已写入 docs/reports/rc5b-final-write.md。\n" +
          "还差什么：无。\n建议下一步：可由 auditor 复核。";
        const completeId = `tc_final_complete_${Date.now()}`;
        const args = { task_id: taskId, outcome: "final", reply };
        this.emit({ type: "tool_execution_start", toolCallId: completeId, toolName: "complete_task", args });
        const result = await complete.execute(args);
        this.emit({
          type: "tool_execution_end",
          toolCallId: completeId,
          toolName: "complete_task",
          result: result.content.map((part) => part.text).join(""),
          isError: result.isError ?? false,
        });
      }
      this.emit({ type: "turn_end" });
    }
    this.emit({ type: "agent_end", messages: [], willRetry: false });
  }

  /**
   * Host deliver-first fixture: short narration must not clear the guard, the
   * first dispatch is rejected, then a real delivery allows the retry.
   */
  private async runDeliverFirstProbe(): Promise<void> {
    this.emitText("文件已核验存在且结构完整。现在读取审计流程的 PI 参考与请求模板。");
    await this.callMockTool("dispatch_task", {
      to: "auditor",
      content: "先审计 librarian 的文献结果",
    });
    this.emitText(
      "librarian 已完成文献检索与综述写作。现在先把结果交付给您，随后派 auditor 独立核验引用。\n\n" +
      "已完成：找到 3 篇互补论文，并保存参考文献文件 docs/reports/theta_working_memory_refs.md。\n\n" +
      "还差什么：引用真实性与元数据准确性尚需独立核验。\n\n" +
      "建议下一步：交给 auditor 核验 DOI、作者与期刊元数据。",
    );
    await this.callMockTool("dispatch_task", {
      to: "auditor",
      content: "请核对引用与元数据",
    });
  }

  // The mock ignores streamingBehavior — it processes each prompt to completion
  // synchronously within the await, so there is no real streaming window to
  // queue against. The opts param keeps the IAgentSession contract.
  async prompt(text: string, opts?: PromptOptions): Promise<void> {
    if (this.disposed) return;
    // Pi queues a follow-up into the in-flight run. Mirror that so the host's
    // turn_end injection does not recursively start a second run.
    if (this.processing && opts?.streamingBehavior === "followUp") {
      this.history.push(text);
      this.pendingFollowUps.push(text);
      return;
    }
    this.history.push(text);
    this.aborted = false;
    this.processing = true;
    try {
      await this.runPrompt(text);
    } finally {
      this.processing = false;
    }
  }

  private async runPrompt(text: string): Promise<void> {
    // `[[slow:N]]` must delay the FIRST event, not just the text: the UI's
    // "waiting for the model" state ends on the first event of the run.
    const slow = MOCK_SLOW_CONTROL_RE.exec(text)
      ?? (this.cfg.agentName === "principal" ? null : MOCK_EXPERT_SLOW_CONTROL_RE.exec(text));
    if (slow) {
      const seconds = Number(slow[1]);
      if (Number.isFinite(seconds) && seconds > 0) await this.sleep(seconds * 1000);
      if (this.aborted || this.disposed) return;
    }

    this.emit({ type: "agent_start" });
    this.emit({ type: "turn_start" });

    if (text.includes("[[error]]")) {
      this.emit({
        type: "auto_retry_start",
        attempt: 1,
        maxAttempts: PROVIDER_MAX_RETRIES,
        delayMs: 0,
        errorMessage: "mock API error",
      });
      this.emit({ type: "auto_retry_end", success: false, attempt: 1, finalError: "mock API error" });
      this.emit({ type: "agent_end", messages: [], willRetry: false });
      return;
    }

    if (this.cfg.agentName === "principal" && text.includes(MOCK_DELIVER_FIRST_RESUME_PROBE)) {
      await this.runDeliverFirstResumeProbe();
      this.emit({ type: "turn_end" });
      this.emit({ type: "agent_end", messages: [], willRetry: false });
      return;
    }

    if (this.cfg.agentName === "principal" && text.includes(MOCK_DELIVER_FIRST_PROBE)) {
      await this.runDeliverFirstProbe();
      this.emit({ type: "turn_end" });
      this.emit({ type: "agent_end", messages: [], willRetry: false });
      return;
    }

    if (
      this.cfg.agentName !== "principal"
      && !text.includes('kind="resumed"')
      && text.includes(MOCK_PARTIAL_RESUME_PROBE)
    ) {
      await this.runPartialResumeProbe(text);
      return;
    }

    if (this.cfg.agentName !== "principal" && text.includes(MOCK_FINAL_WRITE_PROBE)) {
      await this.runFinalWriteProbe(text);
      return;
    }

    // Stream a short assistant message.
    const msg = { role: "assistant", content: [] as Array<{ type: string; text?: string }> };
    this.emit({ type: "message_start", message: { ...msg } });
    // Verification fixture: the principal quotes the expert's three-section
    // handoff in its user-facing delivery, so the partial is visible in the UI.
    const partialEvent = /<task_event[^>]*outcome="partial"[^>]*>([\s\S]*?)<\/task_event>/.exec(text)?.[1]?.trim();
    const script = this.cfg.scriptText ?? (
      text.includes(MOCK_WRITE_DENIED_CONTROL)
        ? "明白，我把这段结论写进报告里。"
        : text.includes(MOCK_FAIL_NO_REASON_CONTROL)
          ? "我继续跑下一步。"
          : text.includes('pseudo_blocked="true"') && this.cfg.agentName === "principal"
            // Verification fixture: a budget pseudo-block must be delivered
            // first and labelled as a budget artifact, not an environment fault.
            ? "先交付当前结果：librarian 已找到部分候选并写在 docs/reports/x.md。这次阻断是预算收尾造成的伪阻断，不是环境故障；还差的核验可以让我在同一专家上续做。"
            : text.includes('outcome="partial"') && this.cfg.agentName === "principal"
              // Verification fixture: show the required partial-first delivery,
              // quoting the expert's own three-section handoff.
              ? `先交付当前结果：\n\n${partialEvent || "librarian 已找到候选并核验了一部分，任务尚未完成。"}\n\n以上是当前成果；还差的核验和写作已列在交回里。可以让我在同一专家上继续。`
              : `mock reply from ${this.cfg.agentName}`
    );
    for (const chunk of script.match(/.{1,8}/g) ?? [script]) {
      if (this.aborted) break;
      this.emit({
        type: "message_update",
        message: { ...msg },
        assistantMessageEvent: { type: "text_delta", delta: chunk },
      });
    }
    this.emit({
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: script }],
        // Deterministic token usage so token-stats tests can assert exact
        // numbers without a real provider. Derived from the reply length.
        usage: {
          input: 10,
          output: Math.max(1, Math.ceil(script.length / 4)),
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 10 + Math.max(1, Math.ceil(script.length / 4)),
        },
      },
    });

    // Mock-only failure fixtures. They feed the normal Pi → AG-UI translator,
    // so the UI sees the same events a real tool/system failure produces.
    if (!this.aborted && text.includes(MOCK_WRITE_DENIED_CONTROL)) {
      const toolCallId = `tc_write_denied_${Date.now()}`;
      this.emit({
        type: "tool_execution_start",
        toolCallId,
        toolName: "write",
        args: { path: MOCK_DENIED_WRITE_PATH },
      });
      this.emit({
        type: "tool_execution_end",
        toolCallId,
        toolName: "write",
        result: denyEphemeralWriteReason(MOCK_DENIED_WRITE_PATH),
        isError: true,
      });
    }
    if (!this.aborted && text.includes(MOCK_FAIL_NO_REASON_CONTROL)) {
      this.emit({
        type: "mock_system_message",
        level: "error",
        message: "",
        code: "MOCK_FAIL_NO_REASON",
      });
    }

    // Optional tool invocation driven by the prompt.
    const m = TOOL_RE.exec(text);
    if (m && !this.aborted) {
      const toolName = m[1]!;
      const args = m[2] ? safeJson(m[2]) : {};
      const tool = this.toolMap.get(toolName);
      const toolCallId = `tc_${toolName}_${Date.now()}`;
      this.emit({ type: "tool_execution_start", toolCallId, toolName, args });
      if (tool) {
        try {
          const res = await tool.execute(args);
          const textOut = res.content.map((c) => c.text).join("");
          this.emit({
            type: "tool_execution_end",
            toolCallId,
            toolName,
            result: textOut,
            isError: res.isError ?? false,
          });
        } catch (err) {
          this.emit({
            type: "tool_execution_end",
            toolCallId,
            toolName,
            result: String((err as Error).message),
            isError: true,
          });
        }
      } else {
        // Tool not available to this agent (access-controlled away).
        this.emit({
          type: "tool_execution_end",
          toolCallId,
          toolName,
          result: `tool ${toolName} not available`,
          isError: true,
        });
      }
    }

    // Multi-turn loop fixture: continue calling a tool until the host restricts
    // it. Once the requested tool leaves the active set, the loop stops and the
    // final text is the forced three-section handoff.
    const loop = this.cfg.agentName === "principal" ? null : LOOP_RE.exec(text);
    let loopRan = false;
    if (loop && !this.aborted) {
      loopRan = true;
      const total = Math.max(1, Math.min(200, Number(loop[1]) || 1));
      const loopTool = loop[2]!;
      const loopArgs = loop[3] ? safeJson(loop[3]) : {};
      const progressTemplate = loop[4]?.trim();
      const delayMs = Math.max(0, Math.min(5_000, Number(loop[5]) || 0));
      for (let turn = 2; turn <= total && !this.aborted; turn += 1) {
        if (this.pendingFollowUps.length > 0) this.pendingFollowUps.shift();
        this.emit({ type: "turn_start" });
        const toolActive = this.isToolActive(loopTool);
        const toolCallId = `tc_${loopTool}_loop_${turn}_${Date.now()}`;
        this.emit({ type: "tool_execution_start", toolCallId, toolName: loopTool, args: loopArgs });
        if (toolActive) {
          const tool = this.toolMap.get(loopTool);
          try {
            const res = await tool!.execute(loopArgs);
            this.emit({ type: "tool_execution_end", toolCallId, toolName: loopTool, result: res.content.map((c) => c.text).join(""), isError: res.isError ?? false });
          } catch (err) {
            this.emit({ type: "tool_execution_end", toolCallId, toolName: loopTool, result: String((err as Error).message), isError: true });
          }
        } else {
          this.emit({ type: "tool_execution_end", toolCallId, toolName: loopTool, result: `tool ${loopTool} is not active on this final step`, isError: true });
        }
        const progressTool = this.toolMap.get("report_progress");
        if (progressTemplate && progressTool && this.isToolActive("report_progress") && turn % 5 === 0) {
          const progressId = `tc_progress_${turn}_${Date.now()}`;
          this.emit({ type: "tool_execution_start", toolCallId: progressId, toolName: "report_progress", args: { summary: progressTemplate.replaceAll("{step}", String(turn)) } });
          const res = await progressTool.execute({ summary: progressTemplate.replaceAll("{step}", String(turn)) });
          this.emit({ type: "tool_execution_end", toolCallId: progressId, toolName: "report_progress", result: res.content.map((c) => c.text).join(""), isError: res.isError ?? false });
        }
        const script = toolActive ? `mock loop turn ${turn}: still calling ${loopTool}` : MOCK_PARTIAL_TEXT;
        const msg = { role: "assistant", content: [] as Array<{ type: string; text?: string }> };
        this.emit({ type: "message_start", message: { ...msg } });
        if (!this.aborted) {
          this.emit({
            type: "message_update",
            message: { ...msg },
            assistantMessageEvent: { type: "text_delta", delta: script },
          });
        }
        this.emit({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: script }], usage: { input: 10, output: Math.max(1, Math.ceil(script.length / 4)), totalTokens: 10 + Math.max(1, Math.ceil(script.length / 4)) } } });
        this.emit({ type: "turn_end" });
        if (!toolActive) break;
        if (delayMs > 0) {
          await this.sleep(delayMs);
          if (this.aborted) break;
        }
      }
    }

    // Real-Pi regression loop: keep producing turns after the tool is
    // withdrawn, exactly like a model that answers "Tool X not found" by trying
    // again. Only the host's hard stop ends this run (or an explicit
    // complete_task when `complete:` is requested).
    const forever = this.cfg.agentName === "principal" ? null : LOOP_FOREVER_RE.exec(text);
    if (forever && !this.aborted) {
      loopRan = true;
      const total = Math.max(1, Math.min(200, Number(forever[1]) || 1));
      const loopTool = forever[2]!;
      const loopArgs = forever[3] ? safeJson(forever[3]) : {};
      const completeMode = forever[4] as "partial" | "blocked" | undefined;
      const delayMs = Math.max(0, Math.min(5_000, Number(forever[5]) || 0));
      const taskId = TASK_ID_RE.exec(text)?.[1];
      for (let turn = 2; turn <= total && !this.aborted; turn += 1) {
        if (this.pendingFollowUps.length > 0) this.pendingFollowUps.shift();
        this.emit({ type: "turn_start" });
        const toolActive = this.isToolActive(loopTool);
        const toolCallId = `tc_${loopTool}_forever_${turn}_${Date.now()}`;
        this.emit({ type: "tool_execution_start", toolCallId, toolName: loopTool, args: loopArgs });
        if (toolActive) {
          const tool = this.toolMap.get(loopTool);
          try {
            const res = await tool!.execute(loopArgs);
            this.emit({
              type: "tool_execution_end",
              toolCallId,
              toolName: loopTool,
              result: res.content.map((c) => c.text).join(""),
              isError: res.isError ?? false,
            });
          } catch (err) {
            this.emit({
              type: "tool_execution_end",
              toolCallId,
              toolName: loopTool,
              result: String((err as Error).message),
              isError: true,
            });
          }
        } else {
          // The exact shape real Pi reports for a tool that is no longer
          // declared. The mock keeps going on purpose.
          this.emit({
            type: "tool_execution_end",
            toolCallId,
            toolName: loopTool,
            result: `Tool ${loopTool} not found`,
            isError: true,
          });
        }
        const script = toolActive
          ? `mock loop turn ${turn}: still calling ${loopTool}`
          : "已找到部分候选并写入 docs/reports/x.md，但尚未完成最终核验。";
        const msg = { role: "assistant", content: [] as Array<{ type: string; text?: string }> };
        this.emit({ type: "message_start", message: { ...msg } });
        if (!this.aborted) {
          this.emit({
            type: "message_update",
            message: { ...msg },
            assistantMessageEvent: { type: "text_delta", delta: script },
          });
        }
        this.emit({
          type: "message_end",
          message: {
            role: "assistant",
            content: [{ type: "text", text: script }],
            usage: { input: 10, output: Math.max(1, Math.ceil(script.length / 4)), totalTokens: 10 + Math.max(1, Math.ceil(script.length / 4)) },
          },
        });
        this.emit({ type: "turn_end" });
        if (!toolActive && completeMode) {
          const complete = this.toolMap.get("complete_task");
          if (complete && taskId) {
            const completeId = `tc_complete_${turn}_${Date.now()}`;
            const completeArgs = {
              task_id: taskId,
              outcome: completeMode,
              reply: completeMode === "partial"
                ? MOCK_PARTIAL_TEXT
                : "已完成：已找到部分候选。\n还差什么：预算收尾前无法继续。\n建议下一步：确认后在同一专家上续做。",
            };
            this.emit({ type: "tool_execution_start", toolCallId: completeId, toolName: "complete_task", args: completeArgs });
            const res = await complete.execute(completeArgs);
            this.emit({
              type: "tool_execution_end",
              toolCallId: completeId,
              toolName: "complete_task",
              result: res.content.map((c) => c.text).join(""),
              isError: res.isError ?? false,
            });
          }
          break;
        }
        if (this.aborted) break;
        if (delayMs > 0) {
          await this.sleep(delayMs);
          if (this.aborted) break;
        }
      }
    }

    // Leaf sessions have one mandatory delivery channel. Auto-submit in mock
    // mode so lifecycle tests do not depend on model tool-selection behavior.
    if (!m && !loop && !forever && !this.aborted) {
      const submit = this.toolMap.get("submit_result");
      if (submit) {
        await submit.execute({
          outcome: "completed",
          summary: script,
          findings: [`mock result from ${this.cfg.agentName}`],
          artifacts: [],
          caveats: [],
          inspected_paths: [],
          commands_run: [],
        });
      }
    }

    // A loop turn already emitted its own turn_end. Emitting another here was
    // double-counting the last turn in the budget tracker.
    if (!loopRan) this.emit({ type: "turn_end" });
    this.emit({ type: "agent_end", messages: [], willRetry: false });
  }

  async abort(): Promise<void> {
    this.abortCount += 1;
    this.aborted = true;
    this.cancelSleep();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelSleep();
    this.listeners.clear();
  }

  /** Sleep without emitting anything; abort() resolves it immediately. */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.sleepResolve = resolve;
      this.sleepTimer = setTimeout(() => {
        this.sleepTimer = undefined;
        this.sleepResolve = undefined;
        resolve();
      }, ms);
    });
  }

  private cancelSleep(): void {
    if (this.sleepTimer) {
      clearTimeout(this.sleepTimer);
      this.sleepTimer = undefined;
    }
    this.sleepResolve?.();
    this.sleepResolve = undefined;
  }
}

function safeJson(s: string): Record<string, unknown> {
  try {
    return JSON.parse(s) as Record<string, unknown>;
  } catch {
    return {};
  }
}
