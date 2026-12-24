/**
 * MasAgent — wraps one Pi (or mock) AgentSession.
 *
 * Responsibilities:
 *  - Own the agent's authoritative `status` (idle/running/error/stopped) — §10.
 *  - Translate Pi events → AG-UI events (§6) onto the session EventBus.
 *  - Per-agent error isolation (§7 L2): a thrown prompt never escapes; it is
 *    converted to RUN_ERROR + system_message and the agent goes to `error`.
 *  - Recover one output-token-limit stop inside the same run before surfacing
 *    a structured OUTPUT_LIMIT_EXCEEDED terminal error.
 *  - Map Pi `auto_retry_start/end` → agent_status_update + system_message;
 *    suppress internal events (turn_*, compaction_*).
 *
 * Behavioural hooks (remind/trace/reply/delegate) used to live here as per-turn
 * TurnTrackers (#79). They now live in the Pi-native `trace-reminder` extension
 * (`extensions/trace-reminder.ts`), registered per AgentSession by the real
 * factory. Output-limit recovery remains here because it determines whether
 * the enclosing BrainPilot run succeeded or failed.
 */
import {
  CUSTOM_EVENT,
  type AgUiEvent,
  type ActiveToolExecution,
  type AgentRetryState,
  type AgentState,
  type AgentStats,
  type RunStatsStatus,
  type TokenUsage,
  type ThinkingLevel,
} from "@brainpilot/protocol";
import type { EventBus } from "./event-bus.js";
import { ev, newMessageId, newRunId } from "./events.js";
import { normalizeAgentError, classifyAgentError, type AgentErrorKind } from "./agent-error.js";
import { contextCompactionFailureCode } from "./context-compaction.js";
import { compactionCopy } from "./compaction-copy.js";
import {
  cloneAgentStats,
  emptyAgentStats,
  recordSkillCall,
  subtractAgentStats,
} from "./usage-stats.js";
import type {
  AgentRole,
  IAgentSession,
  PiAgentEvent,
  PiAssistantMessageEvent,
  PiUsage,
  QueueAdmission,
  QueueDelivery,
} from "./types.js";
import {
  domainResourceUsageOnStart,
  domainResourceUsageOnSuccess,
} from "./domain-resources.js";
import { isDurableWriteDenial } from "./managed-path-rewrite.js";
import { FINAL_STEP_ALLOWED_TOOLS } from "./step-budget.js";

export type AgentStatus = "idle" | "running" | "error" | "stopped";
export type ToolInterruptResult = {
  interrupted: boolean;
  reason?: "already_finished" | "not_cancellable" | "timeout";
};

export interface TraceToolStartInfo {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  startedAt: number;
  runId?: string;
}

export interface TraceToolEndInfo {
  toolCallId: string;
  toolName: string;
  result: unknown;
  isError: boolean;
  durationMs: number;
  runId?: string;
}

export interface MasAgentPromptOptions {
  /** Whether a run failure is final from the user's perspective. */
  terminalErrors?: boolean;
}

export interface MasAgentFollowUpOptions extends MasAgentPromptOptions {
  /** Host-owned turn id used to correlate the persisted user message. */
  messageRunId?: string;
}

interface PendingUserMessage {
  id: string;
  text: string;
  delivery: QueueDelivery;
  messageRunId?: string;
  consumed?: boolean;
}

const TOOL_INTERRUPT_TIMEOUT_MS = 10_000;
const OUTPUT_LIMIT_ERROR_CODE = "OUTPUT_LIMIT_EXCEEDED";
const OUTPUT_LIMIT_ERROR_MESSAGE =
  "Model reached the maximum output token limit after one recovery attempt.";
export const REQUEST_TIMEOUT_MESSAGE = "请求超时";
const REQUEST_TIMEOUT_CODE = "REQUEST_TIMEOUT";
/**
 * How long one provider turn may stay completely silent before BrainPilot
 * reports the product-level timeout. Any Pi event (text/reasoning delta, tool
 * start/update/end, retry, compaction, …) restarts the window, and tool
 * execution pauses it entirely.
 *
 * 180 s is comfortably above Pi's longest legal event-free wait: BrainPilot's
 * retry policy caps a single exponential backoff at 32 s (2/4/8/16/32 s) and
 * Pi's own agent-retry cap is 60 s. Compaction is excluded from the window
 * separately (see `compactionActive`). Exported for tests and documentation.
 */
export const DEFAULT_PROMPT_IDLE_TIMEOUT_MS = 180_000;
/** Positive integer (ms) overrides the default; `0` disables the guard. */
export const PROMPT_IDLE_TIMEOUT_ENV = "BP_PROMPT_IDLE_TIMEOUT_MS";

class PromptTimeoutError extends Error {
  constructor() {
    super(REQUEST_TIMEOUT_MESSAGE);
    this.name = "PromptTimeoutError";
  }
}

/**
 * Resolve the idle window from an explicit host option or the environment.
 * Precedence: `opts.promptTimeoutMs` → `BP_PROMPT_IDLE_TIMEOUT_MS` → default.
 * Only a non-negative safe integer is accepted; `0` disables the guard.
 * Anything else falls back to the default with exactly one warning.
 */
function resolvePromptIdleTimeoutMs(explicit: number | undefined): number {
  if (explicit !== undefined) {
    if (Number.isSafeInteger(explicit) && explicit >= 0) return explicit;
    console.warn(
      `[mas-agent] Ignoring invalid promptTimeoutMs=${String(explicit)}; using default idle timeout ${DEFAULT_PROMPT_IDLE_TIMEOUT_MS}ms.`,
    );
    return DEFAULT_PROMPT_IDLE_TIMEOUT_MS;
  }
  const raw = process.env[PROMPT_IDLE_TIMEOUT_ENV];
  if (raw === undefined || raw.trim() === "") return DEFAULT_PROMPT_IDLE_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    console.warn(
      `[mas-agent] Ignoring invalid ${PROMPT_IDLE_TIMEOUT_ENV}=${JSON.stringify(raw)}; using default idle timeout ${DEFAULT_PROMPT_IDLE_TIMEOUT_MS}ms.`,
    );
    return DEFAULT_PROMPT_IDLE_TIMEOUT_MS;
  }
  return parsed;
}

export const OUTPUT_TOOL_SKIPPED_MESSAGE = "输出过长，已跳过一步";
const OUTPUT_LIMIT_RECOVERY_PROMPT =
  "[SYSTEM-MESSAGE:output_limit_recovery] The previous response hit the output token limit. " +
  "Any final tool call truncated by that limit did not execute. Do not repeat operations that already have " +
  "successful tool results. Continue the same task, split write/edit content into smaller chunks, and verify " +
  "the target files. [/SYSTEM-MESSAGE]";

/** Zeroed token counters — the identity element for accumulation. */
export function emptyTokenUsage(): TokenUsage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
}

/**
 * Fold a provider-reported `PiUsage` into a running `TokenUsage` total
 * (mutates and returns `acc`). Missing fields count as 0. `total` is summed
 * from the components rather than trusting the provider's `totalTokens` so the
 * per-agent breakdown always sums to the session total under one definition.
 */
export function addUsage(acc: TokenUsage, u: PiUsage | undefined): TokenUsage {
  if (!u) return acc;
  const input = u.input ?? 0;
  const output = u.output ?? 0;
  const cacheRead = u.cacheRead ?? 0;
  const cacheWrite = u.cacheWrite ?? 0;
  acc.input += input;
  acc.output += output;
  acc.cacheRead += cacheRead;
  acc.cacheWrite += cacheWrite;
  acc.total += input + output + cacheRead + cacheWrite;
  return acc;
}

/** Applied after one model turn: restrict the next turn's tools / inject a note. */
export interface TurnEndDirective {
  allowedTools?: string[];
  followUp?: string;
  /** Abort this run: the model kept producing turns past the final handoff. */
  hardStop?: boolean;
}

export interface MasAgentOpts {
  sessionId: string;
  name: string;
  role: AgentRole;
  session: IAgentSession;
  bus: EventBus;
  onStatusChange?: (name: string, status: AgentStatus) => void;
  onUndelivered?: (uuid: string) => void;
  onUserConsumed?: (uuid: string, text: string, delivery: QueueDelivery, runId?: string) => void;
  /**
   * Invoked after each assistant turn whose `message_end` carried provider
   * token usage. `delta` is just-added usage for this turn; `cumulative` is the
   * agent's running total. The SessionManager uses this to roll up the
   * per-session total, push a session_state frame, and persist usage.json.
   */
  onUsage?: (name: string, delta: TokenUsage, cumulative: TokenUsage) => void;
  /**
   * v0.3.0 task step budget. Called once per completed model turn; the host
   * advances the task counter and may restrict the next turn to complete_task
   * or inject a wrap-up follow-up. Must be synchronous.
   */
  onTurnEnd?: (name: string) => TurnEndDirective | undefined;
  /** Called when a model turn starts so per-turn host flags can be reset. */
  onTurnStart?: (name: string) => void;
  /**
   * Called with every non-empty assistant text block at `message_end`, before
   * any tool calls from that turn execute. The SessionManager uses it to clear
   * the host-owned deliver-first guard once the principal has actually said
   * something to the user.
   */
  onAssistantText?: (name: string, text: string) => void;
  /** Deterministic Process-view capture; host-owned and best-effort. */
  onTraceToolStart?: (info: TraceToolStartInfo) => void;
  onTraceToolEnd?: (info: TraceToolEndInfo) => void;
  /**
   * Idle, not wall-clock, bound for one provider turn. The timer restarts on
   * every Pi event and pauses while tools run, so a long but active turn is
   * never cut off; only genuine silence reaches the product-level timeout.
   * `0` disables the guard (tests / custom hosts). Defaults to
   * `BP_PROMPT_IDLE_TIMEOUT_MS` or `DEFAULT_PROMPT_IDLE_TIMEOUT_MS`.
   */
  promptTimeoutMs?: number;
  /**
   * Per-run summary callback (usage-stats feature). Invoked once per completed
   * run with the delta (tools/skills/errors/tokens added during that run) and
   * the agent's post-run cumulative snapshot. The SessionManager uses this to
   * append a `RunStats` entry to `stats.json` and re-aggregate the session's
   * `byAgent[name]` / `total` fields.
   */
  onRunStats?: (info: {
    name: string;
    runId: string;
    startedAt: number;
    finishedAt: number;
    status: RunStatsStatus;
    delta: AgentStats;
    cumulative: AgentStats;
  }) => void;
}

export class MasAgent {
  readonly name: string;
  readonly role: AgentRole;
  private readonly sessionId: string;
  private readonly session: IAgentSession;
  private readonly bus: EventBus;
  private readonly unsubscribe: () => void;
  /** Resolved idle window in ms; 0 disables the watchdog. */
  private readonly promptIdleTimeoutMs: number;
  /** Pending idle-watchdog timer, if the guard is armed. */
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  /** True only between `promptWithTimeout` entry and its settlement. */
  private idleWatchdogActive = false;
  /** Rejects the in-flight `promptWithTimeout` race when the window elapses. */
  private idleTimeoutReject: ((err: Error) => void) | undefined;
  /** True between Pi's `compaction_start` and `compaction_end`. */
  private compactionActive = false;

  private _status: AgentStatus = "idle";
  /** Outcome of the most recently settled prompt; status alone cannot distinguish abort from success. */
  private _lastRunOutcome: RunStatsStatus | undefined;
  /** Present only while Pi is sleeping before another provider attempt. */
  private currentRetry: AgentRetryState | undefined;
  /** Provider errors are held until Pi either retries successfully or exhausts. */
  private pendingProviderError: string | undefined;
  /** Pi's summary failure is authoritative even if the previous response hit length. */
  private pendingCompactionError: string | undefined;
  /** True when the latest assistant turn stopped because it exhausted output tokens. */
  private outputLimitReached = false;
  /** True while an explicit BrainPilot interrupt is unwinding the active run. */
  private abortRequested = false;
  /**
   * True when the host aborted THIS run because the model ignored the final
   * handoff. Unlike a user Stop, the delivery loop must still write the
   * fallback partial, so the two abort causes cannot share one flag.
   */
  private _budgetAborted = false;
  /** Delivery runs defer user-visible terminal recovery to SessionManager. */
  private currentErrorTerminal = true;
  private currentRunId: string | undefined;
  private currentMessageId: string | undefined;
  /** Only messages actually enqueued are eligible for consumption or invalidation. */
  private readonly pending = new Set<PendingUserMessage>();
  private readonly queuedObjects = new WeakMap<object, PendingUserMessage>();
  private inReasoning = false;
  private activeToolExecutions = new Set<string>();
  /** Runtime authority for live tools; chat events are only its persisted projection. */
  private activeToolCalls = new Map<string, {
    toolName: string;
    args: Record<string, unknown>;
    startedAt: number;
    status: "running" | "stopping";
    cancellable: boolean;
    interruptionReason?: "user_requested" | "task_interrupted" | "agent_interrupted";
    completion: Promise<void>;
    complete: () => void;
  }>();
  private toolInterrupts = new Map<string, Promise<ToolInterruptResult>>();
  private lastError: AgentState["lastError"];
  /** Text of the most recent assistant message (for forced partial handoff). */
  private _lastAssistantText: string | undefined;
  /**
   * Cumulative real token usage for THIS agent across every assistant turn,
   * summed from provider-reported `usage` on `message_end`. Read by `usage()`;
   * fed to `onUsage` so the SessionManager can roll up the per-session total.
   */
  private cumulativeUsage: TokenUsage = emptyTokenUsage();
  /**
   * Full cumulative stats for THIS agent (tokens + tools + skills + errors).
   * `cumulativeUsage` above is kept as a separate mirror because
   * `mas-agent.ts`'s legacy `usage()` and `onUsage` callback plus the existing
   * `usage.json` persistence path depend on that exact reference — the delta
   * arithmetic here rolls the same numbers up but into a richer shape used
   * only by the new `stats.json` path.
   */
  private cumulativeStats: AgentStats = emptyAgentStats();
  /**
   * Baseline snapshot captured at the start of the currently-running prompt.
   * `runPrompt` clones `cumulativeStats` into this on entry, and the terminal
   * event computes the run's delta as `cumulativeStats - runStartSnapshot`.
   * Undefined between runs.
   */
  private runStartSnapshot: AgentStats | undefined;
  /**
   * Wall-clock start of the currently-running prompt (Date.now() at
   * `RUN_STARTED` emit time). Stamped onto the resulting `RunStats.startedAt`.
   */
  private runStartedAt: number | undefined;
  /**
   * #97 error path: recoverability class of the most recent error, or undefined
   * when the last run did not error. The delivery loop reads this after a run to
   * decide self-retry (retryable) vs immediate escalation to the principal
   * (fatal). Reset to undefined whenever a run completes without error.
   */
  private _lastErrorKind: AgentErrorKind | undefined;
  /**
   * The in-flight `prompt()` promise (its try/catch/finally inclusive), or
   * undefined when idle. `abort()` awaits this so a caller can fence the old
   * run — guaranteeing RUN_FINISHED is emitted and `status` has settled —
   * before starting a new one (#101).
   */
  private currentPrompt: Promise<void> | undefined;

  constructor(private readonly opts: MasAgentOpts) {
    this.name = opts.name;
    this.role = opts.role;
    this.sessionId = opts.sessionId;
    this.session = opts.session;
    this.bus = opts.bus;
    this.promptIdleTimeoutMs = resolvePromptIdleTimeoutMs(opts.promptTimeoutMs);
    this.unsubscribe = this.session.subscribe((e) => this.onPiEvent(e));
  }

  get status(): AgentStatus {
    return this._status;
  }

  get lastRunOutcome(): RunStatsStatus | undefined {
    return this._lastRunOutcome;
  }

  /** The last run was stopped by the step-budget hard-stop, not by the user. */
  get budgetAborted(): boolean {
    return this._budgetAborted;
  }

  /** Best current text from the model, used when the budget forces a partial. */
  get lastAssistantText(): string | undefined {
    return this._lastAssistantText;
  }

  /**
   * Idle wrap-up path: keep complete_task plus the file-writing tools and
   * immediately ask for the three-section handoff. The caller owns
   * provider-slot accounting.
   */
  async promptWrapUp(text: string): Promise<void> {
    this.session.setActiveToolsByName?.([...FINAL_STEP_ALLOWED_TOOLS]);
    await this.prompt(text);
  }

  /** Restrict the next turn to the final handoff tools (running expert path). */
  restrictToCompleteTask(): void {
    this.session.setActiveToolsByName?.([...FINAL_STEP_ALLOWED_TOOLS]);
  }

  /** Restore the loadout after a forced final step (resume / new task). */
  restoreActiveTools(): void {
    this.session.restoreActiveTools?.();
  }

  /**
   * #97: the recoverability class of the last error (`retryable`/`fatal`), or
   * undefined if the last run did not error. Read by the delivery loop to choose
   * self-retry vs escalation. The headline of that error is in `lastError`.
   */
  get lastErrorKind(): AgentErrorKind | undefined {
    return this._lastErrorKind;
  }

  /**
   * Cumulative real token usage for this agent (a copy, safe to mutate). Used
   * by the SessionManager when rebuilding the per-session breakdown and when
   * persisting usage.json.
   */
  usage(): TokenUsage {
    return { ...this.cumulativeUsage };
  }

  /**
   * Restore this agent's cumulative usage from persisted state (restore path,
   * before any new turn). No-op if `u` is undefined.
   */
  seedUsage(u: TokenUsage | undefined): void {
    if (u) this.cumulativeUsage = { ...u };
  }

  setThinkingLevel(level: ThinkingLevel): void {
    this.session.setThinkingLevel(level);
  }

  /**
   * Cumulative full stats for this agent (a deep copy, safe to mutate). Used
   * by SessionManager to rebuild the per-session breakdown and to persist
   * `stats.json`.
   */
  stats(): AgentStats {
    return cloneAgentStats(this.cumulativeStats);
  }

  /**
   * Restore this agent's cumulative stats from persisted state (restore path,
   * before any new turn). No-op if `s` is undefined.
   */
  seedStats(s: AgentStats | undefined): void {
    if (s) this.cumulativeStats = cloneAgentStats(s);
  }

  /** §10 authoritative state snapshot. */
  state(): AgentState {
    const s: AgentState = { name: this.name, status: this._status };
    if (this.currentRunId) s.activeRunId = this.currentRunId;
    s.activeToolExecutions = [...this.activeToolExecutions];
    s.activeTools = this.activeTools();
    if (this.currentRetry) s.retry = this.currentRetry;
    if (this.lastError) s.lastError = this.lastError;
    return s;
  }

  private emitStateUpdate(): void {
    // The callback publishes the wholesale session_state snapshot; the
    // standalone event keeps incremental clients live between snapshots.
    this.opts.onStatusChange?.(this.name, this._status);
    this.bus.emit(
      ev.agentStatusUpdate({ sessionId: this.sessionId, runId: this.currentRunId }, this.name, this._status, {
        activeRunId: this.currentRunId,
        activeToolExecutions: [...this.activeToolExecutions],
        activeTools: this.activeTools(),
        retry: this.currentRetry,
        lastError: this.lastError,
      }),
    );
  }

  private activeTools(): ActiveToolExecution[] {
    return [...this.activeToolCalls.entries()].map(([toolCallId, tool]) => ({
      toolCallId,
      toolName: tool.toolName,
      ...(this.currentRunId ? { runId: this.currentRunId } : {}),
      startedAt: new Date(tool.startedAt).toISOString(),
      cancellable: tool.cancellable,
      status: tool.status,
    }));
  }

  hasActiveTools(): boolean {
    return this.activeToolCalls.size > 0;
  }

  hasTool(toolCallId: string): boolean {
    return this.activeToolCalls.has(toolCallId);
  }

  interruptTool(toolCallId: string): Promise<ToolInterruptResult> {
    const inflight = this.toolInterrupts.get(toolCallId);
    if (inflight) return inflight;
    const tool = this.activeToolCalls.get(toolCallId);
    if (!tool) return Promise.resolve({ interrupted: false, reason: "already_finished" });
    if (!tool.cancellable || !this.session.interruptTool) {
      return Promise.resolve({ interrupted: false, reason: "not_cancellable" });
    }
    const operation = (async (): Promise<ToolInterruptResult> => {
      tool.status = "stopping";
      tool.interruptionReason = "user_requested";
      this.emitStateUpdate();
      if (!this.session.interruptTool!(toolCallId)) {
        tool.status = "running";
        tool.interruptionReason = undefined;
        this.emitStateUpdate();
        return { interrupted: false, reason: "already_finished" };
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settled = await Promise.race([
        tool.completion.then(() => true),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), TOOL_INTERRUPT_TIMEOUT_MS);
        }),
      ]);
      if (timer) clearTimeout(timer);
      return settled
        ? { interrupted: true }
        : { interrupted: false, reason: "timeout" };
    })().finally(() => this.toolInterrupts.delete(toolCallId));
    this.toolInterrupts.set(toolCallId, operation);
    return operation;
  }

  private setStatus(status: AgentStatus): void {
    if (this._status === status) return;
    this._status = status;
    this.emitStateUpdate();
  }

  private finishTool(
    ctx: { sessionId: string; agentName: string; runId?: string },
    toolCallId: string,
    toolName: string,
    result: unknown,
    isError: boolean,
    emitFailureWarning = true,
  ): void {
    const started = this.activeToolCalls.get(toolCallId);
    if (!started) return; // terminal event already claimed
    const durationMs = Math.max(0, Date.now() - started.startedAt);
    const interrupted = started.interruptionReason !== undefined;
    const status = interrupted ? "interrupted" : isError ? "failed" : "completed";
    const resultStr = interrupted
      ? started.interruptionReason === "user_requested"
        ? "Command interrupted by user"
        : "Command interrupted because the task was stopped"
      : typeof result === "string"
        ? result
        : safeStringify(result);

    this.activeToolExecutions.delete(toolCallId);
    this.activeToolCalls.delete(toolCallId);
    this.bus.emit(
      ev.toolCallEnd(ctx, toolCallId, {
        status,
        durationMs,
        reason: started.interruptionReason,
      }),
    );
    this.bus.emit(
      ev.toolCallResult(ctx, toolCallId, resultStr, interrupted || isError, `tool-result:${toolCallId}`),
    );
    try {
      this.opts.onTraceToolEnd?.({
        toolCallId,
        toolName: started.toolName,
        result,
        isError,
        durationMs,
        runId: ctx.runId,
      });
    } catch {
      // Trace capture must never break tool completion.
    }
    started.complete();
    this.emitStateUpdate();

    const usage = domainResourceUsageOnSuccess(
      started.toolName,
      started.args,
      interrupted || isError,
      result,
    );
    if (usage) this.bus.emit(ev.custom(ctx, CUSTOM_EVENT.DOMAIN_RESOURCE_USAGE, usage));
    if (isError && !interrupted && emitFailureWarning) {
      // Never put the raw tool error in the bubble body: it may contain a
      // provider JSON blob, an absolute path, or a stack trace. Keep it in the
      // expandable details, and give the user an action-shaped headline.
      //
      // The durable-storage denial is the one exception: its raw text is an
      // English instruction with a container path the user cannot reach. Keep
      // that exact text on the tool result (the model must retry against it)
      // but hand the bubble a code + product-safe details instead.
      const writeDenied = isDurableWriteDenial(resultStr);
      const timedOut = /\btimed?\s*out\b|\btimeout\b|命令超时/i.test(resultStr);
      const headline = writeDenied
        ? "无法写入此位置"
        : timedOut
          ? `${toolName === "bash" ? "命令超时" : "步骤超时"}（已有输出已保留）`
          : "步骤失败，改用其他方式";
      this.bus.emit(
        ev.systemMessage(this.sessionId, "warning", headline, {
          agent: this.name,
          ...(writeDenied
            ? {
                // Stable identity so history + SSE replay coalesce into one
                // card instead of stacking duplicates after a refresh.
                id: `tool-write-denied:${this.sessionId}:${toolCallId}`,
              }
            : { details: resultStr }),
          code: writeDenied ? "TOOL_WRITE_DENIED" : timedOut ? "TOOL_TIMEOUT" : "TOOL_FAILED",
          recoverable: true,
        }),
      );
    }
  }

  private finishDanglingTools(reason?: "task_interrupted" | "agent_interrupted"): void {
    const ctx = { sessionId: this.sessionId, agentName: this.name, runId: this.currentRunId };
    for (const [toolCallId, tool] of [...this.activeToolCalls]) {
      if (reason) tool.interruptionReason ??= reason;
      // Reconciliation is intentionally quiet: the run has already ended and
      // this synthetic terminal exists to prevent a stale card from reviving.
      this.finishTool(ctx, toolCallId, tool.toolName, "Tool ended without a terminal event", true, false);
    }
  }

  /**
   * Send a prompt and stream events. Error-isolated (§7 L2): never throws.
   * The settled promise is tracked in `currentPrompt` so `abort()` can await it.
   */
  prompt(text: string, options: MasAgentPromptOptions = {}): Promise<void> {
    const p = this.runPrompt(text, options.terminalErrors !== false).finally(() => {
      // Clear the tracker only if no newer prompt has replaced it.
      if (this.currentPrompt === p) this.currentPrompt = undefined;
    });
    this.currentPrompt = p;
    return p;
  }

  /** True while a run is streaming — a plain prompt() would be rejected. */
  get isStreaming(): boolean {
    return this.session.isStreaming;
  }

  get canAdjust(): boolean {
    return !!this.currentRunId && !this.abortRequested && this.status === "running"
      && this.session.isStreaming && this.session.canQueue === true && !!this.session.queueUserMessage;
  }

  async queueUserMessage(item: PendingUserMessage, valid: () => boolean): Promise<QueueAdmission> {
    const run = this.currentRunId;
    const current = () => !!run && run === this.currentRunId && !this.abortRequested
      && this.session.isStreaming && this.status === "running" && valid();
    if (!current()) return "task_changed";
    let result: QueueAdmission;
    try {
      if (this.session.queueUserMessage) {
        result = await this.session.queueUserMessage(item.text, item.delivery, current,
          (message) => {
            this.queuedObjects.set(message, item);
            this.pending.add(item);
          });
      } else if (item.delivery === "followUp") {
        // Legacy injected test sessions expose only prompt(streamingBehavior).
        // Real Pi always uses the queue-only adapter, never this fallback.
        this.pending.add(item);
        await this.session.prompt(item.text, { streamingBehavior: "followUp" });
        result = "queued";
      } else {
        result = "task_changed";
      }
    } catch {
      result = this.session.queueUserMessage ? "message_delivery_unknown" : "queue_rejected";
    }
    if (item.consumed) return "queued";
    if (result === "queued" && !this.pending.has(item)) return "message_delivery_unknown";
    if (result !== "queued" && !this.session.queueUserMessage) this.pending.delete(item);
    return result;
  }

  private discardPending(forceClear = false): void {
    if (!forceClear && !this.pending.size) return;
    const discarded = [...this.pending];
    this.pending.clear();
    this.session.clearQueue?.();
    for (const { id: uuid, delivery, messageRunId: runId } of discarded) {
      this.opts.onUndelivered?.(uuid);
      this.bus.emit(ev.custom({ sessionId: this.sessionId, agentName: this.name, runId },
        "message_delivery", { uuid, runId, delivery, reason: "message_delivery_unknown" }));
    }
  }

  /** Compatibility API for direct callers and durable internal notifications.
   * HTTP messages use queueUserMessage, which never starts another prompt. */
  followUp(text: string, messageId?: string, options: MasAgentFollowUpOptions = {}): Promise<void> {
    if (!this.session.isStreaming) {
      if (messageId) this.bus.emit(ev.textMessageChunk(
        { sessionId: this.sessionId, agentName: this.name, runId: options.messageRunId ?? this.currentRunId },
        messageId, text, "user",
      ));
      return this.prompt(text, options);
    }
    if (messageId) {
      const runId = options.messageRunId ?? this.currentRunId;
      return this.queueUserMessage(
        { id: messageId, text, delivery: "followUp", messageRunId: runId }, () => true,
      ).then((reason) => {
        if (reason !== "queued") this.bus.emit(ev.custom(
          { sessionId: this.sessionId, agentName: this.name, runId },
          "message_delivery", { uuid: messageId, delivery: "followUp", runId, reason },
        ));
      });
    }
    return this.session.prompt(text, { streamingBehavior: "followUp" }).catch((err) => {
      const raw = (err as Error)?.message ?? String(err);
      const { message, details, hint } = normalizeAgentError(raw);
      this.recordError(message, details, raw, hint);
      this.bus.emit(
        ev.runError(
          { sessionId: this.sessionId, agentName: this.name, runId: this.currentRunId },
          message,
          { terminal: this.currentErrorTerminal },
        ),
      );
      this.setStatus("error");
    });
  }

  /**
   * Inject an internal notification into the current Pi run and wait until that
   * run has drained it. `session.prompt(..., { streamingBehavior: "followUp" })`
   * may resolve as soon as the item is queued, so callers must also fence the
   * prompt that was active when the injection began before acknowledging a
   * durable notification. If the run drains between the streaming check and
   * `followUp`, its normal-prompt fallback is awaited by `followUp` itself.
   */
  async followUpAndWait(text: string, options: MasAgentPromptOptions = {}): Promise<void> {
    const activePrompt = this.currentPrompt;
    await this.followUp(text, undefined, options);
    await activePrompt;
  }

  /**
   * Await one provider turn with an idle timeout. The window restarts on every
   * Pi event and is suspended while a tool (or compaction) is running, so a
   * long but active turn is never cut off. Only genuine silence aborts the SDK
   * turn and lets the normal error path publish a retryable card.
   */
  private async promptWithTimeout(text: string): Promise<void> {
    if (this.promptIdleTimeoutMs <= 0) {
      await this.session.prompt(text);
      return;
    }
    const idleTimeout = new Promise<never>((_resolve, reject) => {
      this.idleTimeoutReject = reject;
    });
    this.idleWatchdogActive = true;
    this.syncIdleWatchdog();
    try {
      await Promise.race([this.session.prompt(text), idleTimeout]);
    } finally {
      this.idleWatchdogActive = false;
      this.idleTimeoutReject = undefined;
      this.clearIdleTimer();
    }
  }

  /** (Re)arm a full idle window from now, replacing any pending timer. */
  private armIdleTimer(): void {
    this.clearIdleTimer();
    if (!this.idleWatchdogActive || this.promptIdleTimeoutMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      if (!this.idleWatchdogActive) return;
      // Freeze the watchdog before aborting: abort unwinds the SDK turn and
      // emits events that must not re-arm the timer.
      this.idleWatchdogActive = false;
      const reject = this.idleTimeoutReject;
      this.idleTimeoutReject = undefined;
      void this.session.abort().catch(() => {});
      reject?.(new PromptTimeoutError());
    }, this.promptIdleTimeoutMs);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== undefined) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
  }

  /**
   * Apply the activity policy: any event restarts the window, but a running
   * tool (all parallel tools must finish) or Pi compaction suspends it.
   */
  private syncIdleWatchdog(): void {
    if (!this.idleWatchdogActive) return;
    if (this.activeToolCalls.size > 0 || this.compactionActive) {
      this.clearIdleTimer();
      return;
    }
    this.armIdleTimer();
  }

  private async runPrompt(text: string, terminalErrors: boolean): Promise<void> {
    const runId = newRunId();
    const runStartedAt = Date.now();
    const runStartSnapshot = cloneAgentStats(this.cumulativeStats);
    this.currentRunId = runId;
    this.runStartedAt = runStartedAt;
    this.abortRequested = false;
    this.currentErrorTerminal = terminalErrors;
    this._lastRunOutcome = undefined;
    this._budgetAborted = false;
    this.currentRetry = undefined;
    this.pendingProviderError = undefined;
    this.pendingCompactionError = undefined;
    this.outputLimitReached = false;
    this._lastAssistantText = undefined;
    // Snapshot cumulative stats BEFORE any events flow so the eventual delta
    // (`cumulative_after - snapshot`) captures exactly this run's contribution.
    this.runStartSnapshot = runStartSnapshot;
    this.setStatus("running");
    this.bus.emit(ev.runStarted({ sessionId: this.sessionId, agentName: this.name, runId }));
    let runOutcome: RunStatsStatus = "ok";
    try {
      await this.promptWithTimeout(text);
      this.finishDanglingTools(this.abortRequested ? "task_interrupted" : undefined);
      if (!this.abortRequested && !this.pendingCompactionError && this.outputLimitReached) {
        // A length stop is a completed provider response, so Pi intentionally
        // does not auto-retry it. Continue the same agent history once with an
        // explicit, side-effect-aware instruction instead of replaying the
        // original prompt (which could duplicate already successful tools).
        //
        // The truncated step must never disappear silently: surface it as a
        // warning before the recovery attempt so the transcript shows that a
        // step was skipped while the rest of the turn continues.
        this.bus.emit(
          ev.systemMessage(this.sessionId, "warning", OUTPUT_TOOL_SKIPPED_MESSAGE, {
            agent: this.name,
            code: "OUTPUT_TOOL_SKIPPED",
            recoverable: true,
          }),
        );
        this.outputLimitReached = false;
        await this.promptWithTimeout(OUTPUT_LIMIT_RECOVERY_PROMPT);
        this.finishDanglingTools(this.abortRequested ? "task_interrupted" : undefined);
      }
      if (this.abortRequested) {
        // Pi reports an interrupted retry sleep as auto_retry_end(false,
        // "Retry cancelled"). An explicit Stop is a lifecycle outcome, not a
        // provider failure: discard the held attempt error and keep the agent
        // out of the error/escalation path.
        this.currentRetry = undefined;
        this.pendingProviderError = undefined;
        this.pendingCompactionError = undefined;
        this.outputLimitReached = false;
        runOutcome = "aborted";
        this.bus.emit(
          ev.runFinished({ sessionId: this.sessionId, agentName: this.name, runId }),
        );
      } else if (this.pendingCompactionError) {
        const raw = this.pendingCompactionError;
        this.pendingCompactionError = undefined;
        this.pendingProviderError = undefined;
        this.outputLimitReached = false;
        const normalized = normalizeAgentError(raw);
        const cause = normalized.message.startsWith("Context compaction failed:")
          ? normalized.message
          : `Context compaction failed: ${normalized.message}`;
        const message = `${cause} History remains saved; try another provider or start a new session.`;
        const details = normalized.details;
        // Preserve the guard's distinct cause (no cut point / upstream summary
        // failure / empty summary) on the terminal run error. Read the raw
        // message first: provider-error normalization can replace the headline
        // (and drop the bracket) when a 4xx/5xx body is present. Older or
        // unclassified strings keep the generic product code.
        const code = contextCompactionFailureCode(raw)
          ?? contextCompactionFailureCode(cause)
          ?? "CONTEXT_COMPACTION_FAILED";
        this.recordError(message, details, raw);
        this.bus.emit(ev.runError(
          { sessionId: this.sessionId, agentName: this.name, runId },
          message,
          { code, terminal: this.currentErrorTerminal },
        ));
        this.setStatus("error");
        runOutcome = "error";
      } else if (this.outputLimitReached) {
        this.outputLimitReached = false;
        this.recordError(OUTPUT_LIMIT_ERROR_MESSAGE, undefined, "output_limit_exceeded");
        this.bus.emit(
          ev.runError(
            { sessionId: this.sessionId, agentName: this.name, runId },
            OUTPUT_LIMIT_ERROR_MESSAGE,
            { code: OUTPUT_LIMIT_ERROR_CODE, terminal: this.currentErrorTerminal },
          ),
        );
        this.setStatus("error");
        runOutcome = "error";
      } else if (this.pendingProviderError) {
        const raw = this.pendingProviderError;
        this.pendingProviderError = undefined;
        const { message, details, hint } = normalizeAgentError(raw);
        this.recordError(message, details, raw, hint);
        this.bus.emit(
          ev.runError(
            { sessionId: this.sessionId, agentName: this.name, runId },
            message,
            { terminal: this.currentErrorTerminal },
          ),
        );
        this.setStatus("error");
        runOutcome = "error";
      } else {
        this.bus.emit(
          ev.runFinished({ sessionId: this.sessionId, agentName: this.name, runId }),
        );
      }
      // A run that reached here without an exhausted provider error completed
      // cleanly (or was intentionally aborted) — clear the error class so the
      // delivery loop cannot mistake cancellation for a retryable failure.
      if (this._status !== "error") {
        this._lastErrorKind = undefined;
        this.setStatus("idle");
      }
    } catch (err) {
      this.finishDanglingTools(this.abortRequested ? "task_interrupted" : undefined);
      this.currentRetry = undefined;
      this.pendingProviderError = undefined;
      this.pendingCompactionError = undefined;
      this.outputLimitReached = false;
      if (this.abortRequested) {
        // Some session implementations reject prompt() on abort rather than
        // resolving it. Normalize both forms to the same non-error lifecycle.
        this.bus.emit(
          ev.runFinished({ sessionId: this.sessionId, agentName: this.name, runId }),
        );
        this._lastErrorKind = undefined;
        this.setStatus("idle");
        runOutcome = "aborted";
      } else if (err instanceof PromptTimeoutError) {
        // Provider never answered. We already aborted the SDK turn; publish a
        // concise timeout card with a retry path instead of a raw transport
        // error or an endless spinner.
        this.recordError(REQUEST_TIMEOUT_MESSAGE, undefined, "request_timeout");
        this.bus.emit(
          ev.runError(
            { sessionId: this.sessionId, agentName: this.name, runId },
            REQUEST_TIMEOUT_MESSAGE,
            { code: REQUEST_TIMEOUT_CODE, terminal: this.currentErrorTerminal },
          ),
        );
        this.setStatus("error");
        runOutcome = "error";
      } else {
        const raw = (err as Error)?.message ?? String(err);
        // issue #45: never surface raw SDK guidance (/login, node_modules paths)
        // — normalize to a product message / redact local paths before it hits
        // the event stream, events.jsonl, and lastError.
        const { message, details, hint } = normalizeAgentError(raw);
        this.recordError(message, details, raw, hint);
        this.bus.emit(
          ev.runError(
            { sessionId: this.sessionId, agentName: this.name, runId },
            message,
            { terminal: this.currentErrorTerminal },
          ),
        );
        this.setStatus("error");
        runOutcome = "error";
      }
    } finally {
      this._lastRunOutcome = runOutcome;
      // Emit the per-run stats delta before clearing run-scoped state so
      // consumers see a stable `runId`. Aborted-mid-run is caught by
      // `abort()`'s own cleanup path (see abort()); if we reach here with a
      // clean or error path, either way we have a well-formed snapshot.
      this.emitRunStats(runOutcome, runId, runStartedAt, runStartSnapshot);
      if (this.currentRunId === runId) {
        // Pi drains accepted follow-ups before the run terminates. Anything left
        // here was cancelled or never injected and must not leak into a later run.
        this.discardPending();
        this.currentRunId = undefined;
        this.currentMessageId = undefined;
        this.runStartSnapshot = undefined;
        this.runStartedAt = undefined;
        this.currentErrorTerminal = true;
      }
    }
  }

  /**
   * Fire the `onRunStats` callback with the run's delta. Called from
   * `runPrompt`'s finally block for ok/error/aborted paths. Run identity and
   * baseline are captured locally so overlapping cleanup cannot corrupt them.
   */
  private emitRunStats(
    status: RunStatsStatus,
    runId: string,
    startedAt: number,
    startSnapshot: AgentStats,
  ): void {
    const cumulative = cloneAgentStats(this.cumulativeStats);
    const delta = subtractAgentStats(this.cumulativeStats, startSnapshot);
    this.opts.onRunStats?.({
      name: this.name,
      runId,
      startedAt,
      finishedAt: Date.now(),
      status,
      delta,
      cumulative,
    });
  }

  /**
   * Abort the active run and wait for it to fully settle (#101).
   *
   * `session.abort()` cancels the provider stream (and for the real Pi session
   * already awaits the agent back to idle). We then await the in-flight
   * `prompt()` promise so that by the time abort() resolves: the original run
   * has emitted its terminal RUN_FINISHED/RUN_ERROR, `status` has settled, and
   * no further assistant content can be appended. Whole-session interrupt waits
   * on this settlement before emitting its deterministic system ack (#327) —
   * it must not start a follow-up provider run while the old run is still open.
   */
  async abort(): Promise<void> {
    // Snapshot the run identity before session.abort() causes runPrompt's
    // finally-block to clear `currentRunId` — we need to know whether *this*
    // call actually interrupted a live run so we can stamp the RunStats with
    // "aborted". If runPrompt's finally already fired (race), it will have
    // emitted with status "ok"/"error"; we don't double-emit here.
    const wasLiveRun = Boolean(this.currentRunId);
    if (wasLiveRun) this.abortRequested = true;
    for (const tool of this.activeToolCalls.values()) {
      tool.status = "stopping";
      tool.interruptionReason ??= "task_interrupted";
    }
    if (this.activeToolCalls.size > 0) this.emitStateUpdate();
    // Stop means queued steering/follow-up work is abandoned too. In
    // particular, agent_end extensions can have a hidden Trace reminder queued
    // behind the visible answer; leaving it in Pi makes the next explicit user
    // prompt execute that reminder instead (#522).
    this.discardPending(true);
    try {
      await this.session.abort();
    } catch {
      /* abort best-effort */
    }
    // Wait for the interrupted prompt to unwind its try/finally (RUN_FINISHED,
    // status settle) before returning — do NOT optimistically force idle here.
    try {
      await this.currentPrompt;
    } catch {
      /* prompt() is error-isolated; nothing to surface */
    }
    // agent_end handlers may race the first clear while abort() unwinds. Fence
    // them after the prompt has fully settled as well.
    this.session.clearQueue?.();
    // Pi persists the in-flight user/assistant/tool entries before abort
    // settles. Clearing queues alone cannot stop those partial entries from
    // becoming context for the next explicit user prompt (#532). Return the
    // active Pi branch to the last completed top-level turn.
    this.session.rollbackInterruptedTurn?.();
    this.finishDanglingTools("task_interrupted");
    // Keep abortRequested true until prompt() has fully unwound so both Pi's
    // resolving and rejecting abort paths are recorded as "aborted". A future
    // prompt resets it synchronously at run start.
    this.abortRequested = false;
  }

  stop(): void {
    this.discardPending();
    this.unsubscribe();
    this.session.dispose();
    this.finishDanglingTools("agent_interrupted");
    this.setStatus("stopped");
  }

  /** Emit a compaction-related system_message with the agent tag pre-filled. */
  private emitCompactionSystemMessage(level: "info" | "warning", message: string, details?: string): void {
    this.bus.emit(
      ev.systemMessage(this.sessionId, level, message, { agent: this.name, details, recoverable: level !== "warning" }),
    );
  }

  private recordError(message: string, details?: string, raw?: string, hint?: string): void {
    const prev = this.lastError?.consecutiveCount ?? 0;
    this.lastError = { message, timestamp: new Date().toISOString(), consecutiveCount: prev + 1 };
    // #97: classify from the rawest signal we have (raw provider blob when the
    // caller has it, else the normalized headline) so the delivery loop can pick
    // self-retry vs escalation.
    this._lastErrorKind = classifyAgentError(raw ?? message);
    const displayName = this.name === "principal" ? "BrainPilot" : this.name;
    this.bus.emit(
      ev.systemMessage(this.sessionId, "error", `⚠️ ${displayName} 遇到错误: ${message}`, {
        agent: this.name,
        details,
        hint,
        recoverable: this._lastErrorKind === "retryable",
        terminal: this.currentErrorTerminal,
        id: `run-error:${this.sessionId}:${this.currentRunId ?? "unknown"}:${this.name}`,
      }),
    );
  }

  /** Translate one Pi event into zero or more AG-UI events (§6). */
  private onPiEvent(e: PiAgentEvent): void {
    try {
      this.dispatchPiEvent(e);
    } finally {
      // Any event proves the agent is alive: restart the idle window, unless a
      // running tool or compaction is currently holding it open.
      this.syncIdleWatchdog();
    }
  }

  private dispatchPiEvent(e: PiAgentEvent): void {
    const ctx = { sessionId: this.sessionId, agentName: this.name, runId: this.currentRunId };
    switch (e.type) {
      case "turn_end": {
        // An aborted run may still drain a trailing turn_end (mock Pi, or a
        // provider that settles after abort). It is not a completed model turn
        // and must not advance the task budget or re-trigger the hard stop.
        if (this.abortRequested) return;
        // v0.3.0: task-level step budget. The host advances the counter after
        // the turn is persisted and may restrict the next turn to
        // complete_task and/or inject the forced-handoff instruction.
        const directive = this.opts.onTurnEnd?.(this.name);
        if (directive?.hardStop) {
          // The model kept calling withdrawn tools after the final instruction.
          // Stop producing turns now; the delivery loop writes one fallback
          // partial from this run's last assistant text.
          this._budgetAborted = true;
          void this.abort();
          return;
        }
        if (directive?.allowedTools) this.session.setActiveToolsByName?.(directive.allowedTools);
        if (directive?.followUp && this.session.isStreaming) {
          void this.session.prompt(directive.followUp, { streamingBehavior: "followUp" }).catch(() => {});
        }
        return;
      }

      case "turn_start":
        this.opts.onTurnStart?.(this.name);
        return;

      case "agent_start":
      case "agent_end":
      case "queue_update":
        // Internal / suppressed (§6 table: turn_*, queue_update not exposed).
        // Behavioural reactions to agent_start/agent_end live in the Pi-native
        // trace-reminder extension, not here.
        return;

      // Pi auto-compacts when context nears the model window (threshold) or an
      // overflow error came back. Surface both edges on the AG-UI CUSTOM channel
      // (structured, name:"compaction") plus a `system_message` so text-only UIs
      // see them too.
      case "compaction_start": {
        const cs = e as Extract<PiAgentEvent, { type: "compaction_start" }>;
        const reason = normalizeCompactionReason(cs.reason);
        // The summary request can legitimately stay silent for minutes and has
        // its own provider timeout/retry policy, so it must not trip the idle
        // guard. (The start event itself still restarts the window below.)
        this.compactionActive = true;
        this.bus.emit(ev.compactionStart(ctx, reason));
        const copy = compactionCopy({ phase: "start", reason });
        this.emitCompactionSystemMessage(copy.level, copy.message, copy.details);
        return;
      }

      case "compaction_end": {
        const ce = e as Extract<PiAgentEvent, { type: "compaction_end" }>;
        const reason = normalizeCompactionReason(ce.reason);
        const { aborted, willRetry, errorMessage } = ce;
        this.compactionActive = false;
        const r = ce.result as
          | { summary?: string; tokensBefore?: number; estimatedTokensAfter?: number; firstKeptEntryId?: string }
          | undefined;
        this.bus.emit(
          ev.compactionEnd(ctx, {
            reason,
            aborted: Boolean(aborted),
            willRetry: Boolean(willRetry),
            errorMessage,
            tokensBefore: r?.tokensBefore,
            estimatedTokensAfter: r?.estimatedTokensAfter,
            firstKeptEntryId: r?.firstKeptEntryId,
          }),
        );
        if (errorMessage) {
          if (!aborted) {
            const existingCode = contextCompactionFailureCode(errorMessage);
            this.pendingCompactionError = existingCode
              ? errorMessage
              : "Context compaction failed: [CONTEXT_COMPACTION_SUMMARY_FAILED] "
                + `Summary request failed: ${errorMessage.replace(/^Auto-compaction failed:\s*/i, "")}`;
          }
          const copy = compactionCopy({
            phase: "failed",
            reason,
            detail: errorMessage,
          });
          this.emitCompactionSystemMessage(copy.level, copy.message, copy.details);
        } else if (aborted) {
          const copy = compactionCopy({ phase: "aborted", reason });
          this.emitCompactionSystemMessage(copy.level, copy.message, copy.details);
        } else if (typeof r?.summary === "string" && r.summary.trim() === "") {
          // Pi 1.7.0 accepts an empty summary on a normal stop and appends an
          // empty compaction checkpoint. Treat it as a failure instead of
          // silently dropping the conversation.
          this.pendingCompactionError =
            "Context compaction failed: [CONTEXT_COMPACTION_EMPTY_SUMMARY] Summary request returned an empty summary";
          const copy = compactionCopy({
            phase: "failed",
            reason,
            detail: "empty summary",
          });
          this.emitCompactionSystemMessage(copy.level, copy.message, copy.details);
        } else {
          this.pendingCompactionError = undefined;
          const copy = compactionCopy({
            phase: "end",
            reason,
            tokensBefore: r?.tokensBefore,
            estimatedTokensAfter: r?.estimatedTokensAfter,
          });
          this.emitCompactionSystemMessage(copy.level, copy.message, copy.details);
        }
        return;
      }

      case "message_start": {
        const msg = e as Extract<PiAgentEvent, { type: "message_start" }>;
        if (msg.message?.role === "assistant") {
          this.currentMessageId = newMessageId();
          this.inReasoning = false;
          this.bus.emit(ev.textMessageStart(ctx, this.currentMessageId));
        } else if (msg.message?.role === "user" && this.pending.size > 0 && !this.abortRequested) {
          // Pi passes the original queued object to message_start. Equal text,
          // transformed inputs and internal messages cannot consume another ID.
          const injected = this.session.queueUserMessage
            ? this.queuedObjects.get(msg.message)
            : [...this.pending].find((item) => item.text === (msg.message.content ?? [])
              .filter((block) => block.type === "text").map((block) => block.text).join(""));
          if (injected && this.pending.delete(injected)) {
            injected.consumed = true;
            this.opts.onUserConsumed?.(injected.id, injected.text, injected.delivery, injected.messageRunId);
            this.bus.emit(ev.textMessageChunk(
              { ...ctx, runId: injected.messageRunId ?? ctx.runId },
              injected.id,
              injected.text,
              "user",
            ));
          }
        }
        return;
      }

      case "message_update": {
        const upd = e as Extract<PiAgentEvent, { type: "message_update" }>;
        this.onAssistantDelta(ctx, upd.assistantMessageEvent);
        return;
      }

      case "message_end": {
        const end = e as Extract<PiAgentEvent, { type: "message_end" }>;
        // #63: a provider/HTTP error does NOT throw out of session.prompt(); Pi
        // finalizes the assistant message with stopReason "error" + errorMessage
        // and emits it here. Surface it as a visible error instead of letting the
        // run end with an empty assistant bubble.
        const msg = end.message as
          | { role?: string; stopReason?: string; errorMessage?: string; usage?: PiUsage }
          | undefined;
        if (msg?.stopReason === "error") {
          // #365: Pi decides whether to retry only after message_end. Hold the
          // error until session.prompt settles so transient attempts do not
          // produce red bubbles or briefly flip the agent out of "running".
          this.pendingProviderError = msg.errorMessage || "provider request failed";
          if (msg.errorMessage?.startsWith("Context compaction failed")) {
            this.pendingCompactionError = msg.errorMessage;
          }
          this.outputLimitReached = false;
        } else if (msg?.role === "assistant" && msg.stopReason === "length") {
          this.pendingProviderError = undefined;
          this.outputLimitReached = true;
        } else if (msg?.role === "assistant") {
          // A successful retry supersedes every earlier failed attempt.
          this.pendingProviderError = undefined;
          this.outputLimitReached = false;
          const text = assistantMessageText(end.message);
          if (text.trim()) {
            this._lastAssistantText = text;
            this.opts.onAssistantText?.(this.name, text);
          }
        }
        // Accumulate real provider token usage for this assistant turn. Pi
        // attaches `usage` to the finalized assistant message; user/tool
        // messages and mock feeds may omit it (addUsage no-ops on undefined).
        if (msg?.role === "assistant" && msg.usage) {
          const delta = addUsage(emptyTokenUsage(), msg.usage);
          addUsage(this.cumulativeUsage, msg.usage);
          // Mirror the same delta into cumulativeStats.tokens so per-run
          // deltas cover tokens too. Kept in sync with cumulativeUsage —
          // both fold `msg.usage` on the same event.
          addUsage(this.cumulativeStats.tokens, msg.usage);
          this.opts.onUsage?.(this.name, delta, { ...this.cumulativeUsage });
        }
        if (this.currentMessageId) {
          if (this.inReasoning) {
            this.bus.emit(ev.reasoningMessageEnd(ctx, this.currentMessageId));
            this.inReasoning = false;
          }
          this.bus.emit(ev.textMessageEnd(ctx, this.currentMessageId));
          this.currentMessageId = undefined;
        }
        return;
      }

      case "tool_execution_start": {
        const t = e as Extract<PiAgentEvent, { type: "tool_execution_start" }>;
        this.activeToolExecutions.add(t.toolCallId);
        const raw =
          typeof t.args === "object" && t.args !== null && !Array.isArray(t.args)
            ? (t.args as Record<string, unknown>)
            : {};
        // A submitted draft belongs only to the independent review, never
        // to tool progress, auto-trace or the chat's replayable arguments.
        const reviewing = t.toolName === "dispatch_task" && Object.keys(raw).some((key) => key.startsWith("review_"));
        const args = reviewing ? { to: "auditor", content: "独立复核" } : raw;
        let complete!: () => void;
        const completion = new Promise<void>((resolve) => (complete = resolve));
        this.activeToolCalls.set(t.toolCallId, {
          toolName: t.toolName,
          args,
          startedAt: Date.now(),
          status: "running",
          cancellable: t.toolName === "bash" && typeof this.session.interruptTool === "function",
          completion,
          complete,
        });
        // Usage-stats: count *invocation attempts* on start. If Pi ever calls
        // start-without-end (hard abort mid-prep), the invocation still counts —
        // matches "attempted N times" semantics on the wire.
        this.cumulativeStats.tools[t.toolName] = (this.cumulativeStats.tools[t.toolName] ?? 0) + 1;
        if (t.toolName === "skill_search") {
          recordSkillCall(this.cumulativeStats.skills, t.args);
        }
        this.bus.emit(ev.toolCallStart(ctx, t.toolCallId, t.toolName, this.currentMessageId));
        try {
          this.opts.onTraceToolStart?.({
            toolCallId: t.toolCallId,
            toolName: t.toolName,
            args,
            startedAt: this.activeToolCalls.get(t.toolCallId)?.startedAt ?? Date.now(),
            runId: ctx.runId,
          });
        } catch {
          // Trace capture must never break a tool call.
        }
        const argsStr = safeStringify(reviewing ? args : t.args);
        if (argsStr) this.bus.emit(ev.toolCallArgs(ctx, t.toolCallId, argsStr));
        const usage = domainResourceUsageOnStart(t.toolName, args);
        if (usage) {
          this.bus.emit(ev.custom(ctx, CUSTOM_EVENT.DOMAIN_RESOURCE_USAGE, usage));
        }
        this.emitStateUpdate();
        return;
      }

      case "tool_execution_end": {
        const t = e as Extract<PiAgentEvent, { type: "tool_execution_end" }>;
        const started = this.activeToolCalls.get(t.toolCallId);
        // Usage-stats: `errors` is additive to `tools`, never subtracted.
        if (t.isError) {
          this.cumulativeStats.errors[t.toolName] =
            (this.cumulativeStats.errors[t.toolName] ?? 0) + 1;
        }
        if (started) this.finishTool(ctx, t.toolCallId, t.toolName, t.result, t.isError);
        return;
      }

      case "auto_retry_start": {
        // #365: publish retry progress as live agent state. The web reuses the
        // existing "principal is working" toast instead of appending a chat
        // bubble for every failed provider attempt.
        const r = e as Extract<PiAgentEvent, { type: "auto_retry_start" }>;
        this.currentRetry = {
          attempt: r.attempt,
          maxAttempts: r.maxAttempts,
          delayMs: r.delayMs,
        };
        this.emitStateUpdate();
        return;
      }

      case "auto_retry_end": {
        const r = e as Extract<PiAgentEvent, { type: "auto_retry_end" }>;
        this.currentRetry = undefined;
        if (!r.success && this.abortRequested) {
          // User Stop during backoff: discard both Pi's "Retry cancelled" and
          // the provider error held from the failed attempt. runPrompt records
          // an aborted lifecycle and settles the agent back to idle.
          this.pendingProviderError = undefined;
        } else if (!r.success) {
          this.pendingProviderError = r.finalError ?? this.pendingProviderError ?? "retry exhausted";
        }
        this.emitStateUpdate();
        return;
      }

      case "mock_system_message": {
        // Test-only fixture emitted by MockAgentSession (BP_MOCK=1). A real Pi
        // session never emits this; it lets the mock reproduce a failure card
        // whose body is genuinely empty (feedback 07 fallback).
        const m = e as { level?: unknown; message?: unknown; code?: unknown };
        const level =
          m.level === "warning" || m.level === "error" || m.level === "fatal"
            ? m.level
            : "error";
        this.bus.emit(
          ev.systemMessage(
            this.sessionId,
            level,
            typeof m.message === "string" ? m.message : "",
            {
              agent: this.name,
              id: `mock-system:${this.sessionId}:${this.currentRunId ?? "unknown"}:${typeof m.code === "string" ? m.code : "mock"}`,
              ...(typeof m.code === "string" ? { code: m.code } : {}),
              recoverable: true,
            },
          ),
        );
        return;
      }

      default:
        return; // unknown / future Pi events: ignore.
    }
  }

  private onAssistantDelta(
    ctx: { sessionId: string; agentName: string; runId?: string },
    amsg: PiAssistantMessageEvent,
  ): void {
    if (!this.currentMessageId) {
      this.currentMessageId = newMessageId();
      this.bus.emit(ev.textMessageStart(ctx, this.currentMessageId));
    }
    const id = this.currentMessageId;
    switch (amsg.type) {
      case "text_delta":
        this.bus.emit(ev.textMessageContent(ctx, id, String((amsg as { delta: string }).delta ?? "")));
        return;
      case "reasoning_start":
        this.inReasoning = true;
        this.bus.emit(ev.reasoningMessageStart(ctx, id));
        return;
      case "reasoning_delta":
        if (!this.inReasoning) {
          this.inReasoning = true;
          this.bus.emit(ev.reasoningMessageStart(ctx, id));
        }
        this.bus.emit(ev.reasoningMessageContent(ctx, id, String((amsg as { delta: string }).delta ?? "")));
        return;
      case "reasoning_end":
        this.bus.emit(ev.reasoningMessageEnd(ctx, id));
        this.inReasoning = false;
        return;
      case "error": {
        // #63/#365: provider failure streamed mid-message. Hold it until the
        // prompt settles for the same reason as message_end: Pi may retry it.
        // This also covers Pi builds that only emit the streaming sub-event.
        const err = amsg as { error?: unknown; reason?: string };
        const raw =
          (err.error as { errorMessage?: string } | undefined)?.errorMessage ??
          (typeof err.error === "string" ? err.error : undefined) ??
          err.reason ??
          "provider request failed";
        this.pendingProviderError = raw;
        return;
      }
      default:
        return;
    }
  }
}

type CompactionReason = "manual" | "threshold" | "overflow";
/** Coerce Pi's `reason` field to the wire enum. Defaults to "manual" on unknown. */
/** Concatenate the text blocks of a finalized Pi message. */
function assistantMessageText(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block): block is { type?: string; text?: string } => !!block && typeof block === "object")
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text!)
    .join("");
}

function normalizeCompactionReason(r: unknown): CompactionReason {
  return r === "threshold" || r === "overflow" ? r : "manual";
}
function safeStringify(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export type { AgUiEvent };
