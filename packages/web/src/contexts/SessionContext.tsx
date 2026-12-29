import {draftTickets, type DraftAttachment} from "../utils/draftTickets";
import { internalReviewer, olderProgress, type ResearchProgress } from "../contracts/researchProgress";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
// TODO(dead-code): SessionEventEntry removed with pre-AG-UI polling protocol.
import { AgentStatus, SubagentStatus, ChatMessage, DomainResources, MessageFilterConfig, MessageFilterRule, Session, SessionResources, SessionTokenUsage, ThinkingLevel, TraceGraph, normalizeSessionState, normalizeWebSocketEvent } from "../contracts/backend";
import type { TaskRecord } from "@brainpilot/protocol";
import { TaskDelivery, type Foreground } from "./taskDelivery";
import { ApiResponseError, api, type AgentDirErrorDetails } from "../utils/api";
import {
  bindWrapUpTask,
  isWrapUpTargetCurrent,
  selectWrapUpTarget,
  wrapUpAcceptedKey,
  type WrapUpNotice,
  type WrapUpTarget,
} from "./wrapUpState";
import { consumeHistoryPages, HistoryPaginationUnavailableError } from "../utils/historyPages";
import { tg } from "../i18n/translate";
import { useAuth } from "./AuthContext";
import { useSandbox } from "./SandboxContext";
import { useSSE } from "./SSEContext";
import { draftStore } from "./draftStore";
import { attachmentStore } from "../components/chat/attachmentScopes";
import { defaultFilterRules, isNonFatalAgentErrorMessage, HIDE_NON_FATAL_AGENT_ERRORS } from "./messageFilters";
import {
  clearLastSessionId,
  loadLastSessionId,
  resolveSessionSelection,
  saveLastSessionId,
  shouldAutoStartDraft,
  type SessionsListStatus,
} from "./sessionSelection";
import {
  eventSessionId,
  finalizeAssistant,
  generateUUID,
  mergeTerminalAliases,
  mergeTerminalIdentity,
  reduceMessagesForEvent,
  terminalIdentityIds,
} from "./messageReducer";
import { reduceAgentsForEvent } from "./agentsReducer";
import { isNewTraceActivity, reduceTraceForEvent } from "./traceReducer";
import { deriveSessionTitle } from "./sessionTitle";
import {
  recordPending,
  getPending,
  matchesPending,
  acknowledgePending,
  clearPending,
  clearAllPending,
  clearRecoveryDraftIfAcknowledged,
} from "./deliveryReceipt";

/**
 * SSE envelopes are deep-camelized by `normalizeAgUiEvent`, while the protocol
 * TaskRecord is snake_case. Normalize both spellings back to the protocol shape.
 */
export function normalizeTaskRecord(raw: unknown): TaskRecord | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const task = raw as Record<string, unknown>;
  if (typeof task.id !== "string") return undefined;
  const pick = <T,>(snake: string, camel: string): T | undefined =>
    (task[snake] ?? task[camel]) as T | undefined;
  const assignee = pick("assigned_to", "assignedTo");
  if (internalReviewer(assignee) || internalReviewer(pick("created_by", "createdBy"))) return;
  if (assignee === "auditor" && [task.reply, task.partialReply, task.partial_reply, task.content]
    .some(value => typeof value === "string" && /bp-review-|"scope"\s*:/.test(value))) return;
  return {
    id: task.id,
    ...(typeof pick("goal_id", "goalId") === "string" ? { goal_id: pick<string>("goal_id", "goalId") } : {}),
    ...(typeof pick("goal_revision", "goalRevision") === "number" ? { goal_revision: pick<number>("goal_revision", "goalRevision") } : {}),
    seq: Number(task.seq ?? 0),
    created_by: String(pick("created_by", "createdBy") ?? ""),
    assigned_to: String(pick("assigned_to", "assignedTo") ?? ""),
    content: String(task.content ?? ""),
    status: (task.status ?? "pending") as TaskRecord["status"],
    ...(typeof task.reply === "string" ? { reply: task.reply } : {}),
    created_at: Number(pick("created_at", "createdAt") ?? 0),
    ...(typeof pick("completed_at", "completedAt") === "number" ? { completed_at: pick<number>("completed_at", "completedAt") } : {}),
    ...(typeof pick("max_steps", "maxSteps") === "number" ? { max_steps: pick<number>("max_steps", "maxSteps") } : {}),
    ...(typeof pick("steps_used", "stepsUsed") === "number" ? { steps_used: pick<number>("steps_used", "stepsUsed") } : {}),
    ...(pick("wrap_up_requested", "wrapUpRequested") === true ? { wrap_up_requested: true } : {}),
    ...(task.partial === true ? { partial: true } : {}),
    ...(typeof pick("partial_reply", "partialReply") === "string" ? { partial_reply: pick<string>("partial_reply", "partialReply") } : {}),
    ...(pick("outcome", "outcome") ? { outcome: pick("outcome", "outcome") as TaskRecord["outcome"] } : {}),
    ...(Array.isArray(pick("artifacts", "artifacts")) ? { artifacts: pick<string[]>("artifacts", "artifacts") } : {}),
    ...(typeof pick("resume_count", "resumeCount") === "number" ? { resume_count: pick<number>("resume_count", "resumeCount") } : {}),
    ...(typeof pick("interrupted_at", "interruptedAt") === "number" ? { interrupted_at: pick<number>("interrupted_at", "interruptedAt") } : {}),
    ...(typeof pick("resumed_at", "resumedAt") === "number" ? { resumed_at: pick<number>("resumed_at", "resumedAt") } : {}),
  };
}

/** Merge one task_state edge into the flat ledger list (newest by seq). */
export function applyTaskStateEdge(list: readonly TaskRecord[], value: unknown): TaskRecord[] {
  if (!value || typeof value !== "object") return [...list];
  const payload = value as { op?: string; tasks?: unknown[]; task?: unknown };
  if (payload.op === "snapshot") {
    return (payload.tasks ?? [])
      .map((task) => normalizeTaskRecord(task))
      .filter((task): task is TaskRecord => !!task)
      .sort((a, b) => a.seq - b.seq);
  }
  const task = normalizeTaskRecord(payload.task);
  if (!task) return [...list];
  const next = list.filter((item) => item.id !== task.id);
  next.push(task);
  return next.sort((a, b) => a.seq - b.seq);
}

export interface AgentMessageFilter {
  hideMessages: boolean;
  hideTools: boolean;
  hideHooks: boolean;
}

const PI_AGENT_DIR_NOT_WRITABLE = "PI_AGENT_DIR_NOT_WRITABLE";

/** Extract the actionable payload from the runtime's typed 500, if any. */
function agentDirFailure(cause: unknown): AgentDirErrorDetails | null {
  if (!(cause instanceof ApiResponseError) || cause.code !== PI_AGENT_DIR_NOT_WRITABLE) {
    return null;
  }
  return {
    path: cause.path ?? "",
    reason: cause.reason ?? "",
    detail: cause.message,
  };
}

interface SessionContextValue {
  sessions: Session[];
  sessionsListStatus: SessionsListStatus;
  /**
   * Technical detail of the last session-list load failure, or null when the
   * list is healthy. Deliberately separate from `error` (run / action failures)
   * so a list refresh never clobbers a run error and vice versa. The sidebar and
   * search dialog localize their own primary message and keep this as collapsed
   * detail; cached rows stay usable while it is set.
   */
  sessionsListError: string | null;
  currentSession: Session | null;
  messages: ChatMessage[];
  /**
   * Technical detail of the last history load/refresh failure for the ACTIVE
   * session, or null. Scoped per session so switching conversations never shows
   * another session's stale failure. Cached / live SSE messages are preserved;
   * the composer shows a localized notice with Retry (refreshMessages).
   */
  historyLoadError: string | null;
  /** The active session needs a newer runtime for complete paged history. */
  historyUpdateRequired: boolean;
  isLoading: boolean;
  isSending: boolean;
  isRefreshingMessages: boolean;
  isConnected: boolean;
  /**
   * True when the user has opened a new conversation that has not yet been
   * persisted. No session file exists until the first message is sent.
   */
  isDraft: boolean;
  error: string | null;
  /**
   * Structured PI_AGENT_DIR_NOT_WRITABLE failure for the composer. Kept apart
   * from `error` so the UI can render the actionable notice + copy button
   * instead of folding it into the generic technical-error line.
   */
  agentDirError: AgentDirErrorDetails | null;
  currentView: "chat" | "agents" | "trace";
  agents: AgentStatus[];
  subagents: SubagentStatus[];
  /** PI/Principal foreground lifecycle from session_state.runState. */
  runActive: Foreground | null;
  taskDelivery: TaskDelivery;
  researchProgress?: ResearchProgress;
  /** Aggregate session-work signal; use this for completion and workspace safety. */
  workActive: { active: boolean; atMs: number } | null;
  /**
   * Cumulative real token usage for the current session (total + per-agent),
   * fed live from `session_state` frames. null until the first frame carrying
   * usage arrives.
   */
  tokenUsage: SessionTokenUsage | null;
  agentFilters: Record<string, AgentMessageFilter>;
  /** Live Graph of Trace for the current session (#79), or null if none/unloaded. */
  currentTrace: TraceGraph | null;
  /**
   * #134 — whether the current session has trace updates the user hasn't seen
   * since last opening the Trace view. Drives a quiet dot on the Trace tab so
   * trace stays a transparency layer instead of noisy chat output. Per-session:
   * switching sessions reflects that session's unread state. False on initial
   * hydration (only live post-open trace_node events set it).
   */
  traceUnread: boolean;
  /** Re-seed the trace graph from the HTTP route (manual refresh). */
  refreshTrace: (sessionId: string) => Promise<void>;
  selectSession: (sessionId: string) => void;
  createSession: (title?: string, opts?: { providerId?: string; modelId?: string; domainResources?: DomainResources; resources?: SessionResources; thinkingLevel?: ThinkingLevel }) => Promise<Session | null>;
  /**
   * Open a fresh draft conversation without persisting anything. Idempotent —
   * repeated calls collapse to the single draft state. The real session is
   * created lazily on the first sendPrompt.
   */
  startDraftSession: () => void;
  updateSessionTitle: (sessionId: string, title: string) => Promise<void>;
  updateSessionThinking: (sessionId: string, thinkingLevel: ThinkingLevel) => Promise<void>;
  updateSessionResources: (sessionId: string, resources: SessionResources) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  /** Reports whether Pi accepted the message and whether it entered the
   * in-flight follow-up queue. The composer keeps queued messages above the
   * input until their user-message SSE event confirms actual injection. */
  sendPrompt: (content: string, opts?: { draftItems?:DraftAttachment[]; draftZh?:boolean; plainFollowUp?: boolean; reviewed?: ReviewedSend; citationTitle?:string; providerId?: string; modelId?: string; domainResources?: DomainResources; resources?: SessionResources; thinkingLevel?: ThinkingLevel }) => Promise<{ ok: boolean; recoveryStored?: boolean; queued?: boolean; messageId?: string; sessionId?: string }>;
  interruptCurrent: () => Promise<void>;
  interruptSubagent: (childId: string) => Promise<boolean>;
  interruptTool: (toolCallId: string) => Promise<void>;
  isInterrupting: boolean;
  interruptingToolIds: ReadonlySet<string>;
  /** Flat task ledger for the current session (budgets, partial handoffs). */
  tasks: TaskRecord[];
  /**
   * The ONE expert task the "先交付" action may target right now, or null.
   * Present only while this session's SSE stream is open, its task snapshot is
   * trustworthy, and an unasked / uninterrupted specialist task is pending.
   * There is never a principal fallback. Optional so external mocks written
   * before this field existed stay type-compatible (the provider always sets
   * it, to null when unavailable).
   */
  wrapUpTarget?: WrapUpTarget | null;
  /**
   * Short, session-scoped result of the most recent wrap-up attempt: sent /
   * task changed / unconfirmed. Transient — withdrawn on a session switch, when
   * the task it describes completes or resumes, and on a short timer. Never
   * carries another session's outcome. Optional for older mocks.
   */
  wrapUpNotice?: string | null;
  /** Ask the bound expert task to hand back its best current result next step. */
  wrapUpCurrent: (taskId?: string) => Promise<void>;
  /** True while a wrap-up request for the ACTIVE session is in flight. */
  isWrappingUp: boolean;
  /**
   * 修正6 — answer an ask_user (user_input_request) card. Optimistically
   * resolves the card locally and posts a user_input_response to the runtime.
   */
  respondToInput: (requestId: string, answer: string) => Promise<void>;
  refreshSessions: () => Promise<void>;
  refreshMessages: () => Promise<void>;
  setCurrentView: (view: "chat" | "agents" | "trace") => void;
  setAgentFilter: (agentName: string, hideMessages: boolean, hideTools: boolean, hideHooks?: boolean) => void;
  messageFilters: MessageFilterRule[];
  /**
   * Issue #278 — toggle a message-filter rule by id. Persists the `{id,
   * enabled}` map to localStorage under MESSAGE_FILTERS_STORAGE_KEY so the
   * user's preference survives reloads and new rule additions merge in by id
   * (see loadMessageFilterConfig).
   */
  setMessageFilterEnabled: (ruleId: string, enabled: boolean) => void;
  /**
   * Issue #278 — count of non-fatal agent errors that were hidden from the
   * main chat stream by the `hide-non-fatal-agent-errors` filter for the
   * current session. Drives the "hidden errors" red dot on the Agents tab.
   * Cleared when the user opens the Agents view or disables the rule.
   */
  hiddenErrorsCount: number;
  /** True iff hiddenErrorsCount > 0 AND the user hasn't seen it yet. */
  hiddenErrorsUnread: boolean;
}

// Stable key for the not-yet-persisted draft session. The composer keys its
// draft text by this id while `isDraft` is true; once the real session is
// created on first send, the composer switches to the real session id.
type ReviewedSend = {
  question: string;
  promote: (session: Session) => boolean;
  authorize: (session: Session) => Promise<boolean>;
  posting: () => void;
};

export const DRAFT_SESSION_ID = "__draft__";

/**
 * Issue #278 — localStorage key holding the user's message-filter overrides.
 * Persists a `MessageFilterConfig[]` (id + enabled only — the predicate
 * functions come from code). New rules added to `defaultFilterRules` in a
 * future release inherit their own defaults; only the ids the user has ever
 * touched are pinned by storage. See loadMessageFilterConfig().
 */
export const MESSAGE_FILTERS_STORAGE_KEY = "message-filters";

/**
 * Read the persisted `{id, enabled}` overrides and apply them by id to the
 * in-code defaults. Missing or corrupt storage → return defaults untouched.
 * New rules added in a future release (that were never in storage) keep
 * their default `enabled`, and old rules dropped from code just get ignored.
 */
function loadMessageFilters(): MessageFilterRule[] {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
    return defaultFilterRules;
  }
  const raw = window.localStorage.getItem(MESSAGE_FILTERS_STORAGE_KEY);
  if (!raw) return defaultFilterRules;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return defaultFilterRules;
    const overrides = new Map<string, boolean>();
    for (const entry of parsed as MessageFilterConfig[]) {
      if (entry && typeof entry.id === "string" && typeof entry.enabled === "boolean") {
        overrides.set(entry.id, entry.enabled);
      }
    }
    return defaultFilterRules.map((rule) =>
      overrides.has(rule.id) ? { ...rule, enabled: overrides.get(rule.id)! } : rule,
    );
  } catch {
    return defaultFilterRules;
  }
}

/** Serialize the enabled bits of every rule so a future load merges by id. */
function persistMessageFilters(rules: MessageFilterRule[]): void {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") return;
  const config: MessageFilterConfig[] = rules.map((r) => ({ id: r.id, enabled: r.enabled }));
  try {
    window.localStorage.setItem(MESSAGE_FILTERS_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Quota / access errors are non-fatal — the toggle still works in-memory
    // for this session; we just lose persistence.
  }
}

const SessionContext = createContext<SessionContextValue | null>(null);
// Walk the frozen log in bounded pages. A tail (including limit=0) can start
// midway through a message and leave old long sessions looking empty.
const HISTORY_REHYDRATE_LIMIT = 1000;

/**
 * #194-B1: merge the full rehydrated history under whatever the live message
 * list already holds. On refresh the SSE ring-buffer tail seeds a few recent
 * messages before history arrives; we must NOT discard the (complete) history
 * just because the list is non-empty. The persisted history is the base; we
 * append only the messages already shown that history doesn't contain (by id, or
 * by terminal identity for failure cards) — in-flight optimistic sends, or events
 * newer than the persisted file. Ordering matters: history first (chronological),
 * then the live-only tail.
 */
export function mergeRehydratedMessages(
  existing: ChatMessage[],
  history: ChatMessage[],
): ChatMessage[] {
  if (existing.length === 0) return history;
  const liveById = new Map(existing.map((m) => [m.id, m]));
  // Terminal diagnostics also join across row ids (see `terminalIdentityIds`):
  // the live tail may hold the standalone RUN_ERROR card keyed by the transport
  // event id while history holds the rich diagnostic that absorbed that very
  // same event id under its own stable id. Joining by row id alone appends the
  // live fallback and the user sees two recovery cards for one failure.
  const liveTerminals = existing.flatMap((message) => {
    const ids = terminalIdentityIds(message);
    return ids ? [{ id: message.id, ids }] : [];
  });
  const merged = history.map((saved) => {
    const live = liveById.get(saved.id);
    if (live) liveById.delete(saved.id);
    return foldLiveTerminalAliases(mergeLiveRow(saved, live), liveById, liveTerminals);
  });
  return [...merged, ...liveById.values()];
}

/**
 * Consume every live row that shares a terminal identity with `row` but is keyed
 * by a different id, so repeated live representations of one known failure
 * collapse into a single card. Genuinely distinct terminal event ids share no
 * identity and stay separate rows.
 */
function foldLiveTerminalAliases(
  row: ChatMessage,
  liveById: Map<string, ChatMessage>,
  liveTerminals: Array<{ id: string; ids: string[] }>,
): ChatMessage {
  let folded = row;
  let ids = terminalIdentityIds(folded);
  if (!ids) return folded;
  for (const entry of liveTerminals) {
    if (entry.id === folded.id) continue;
    const candidate = liveById.get(entry.id);
    if (!candidate) continue; // absent or already consumed by an earlier row
    // Annotated because `ids` is re-assigned from `current` below; without it TS
    // cannot break the self-referential inference (TS7022).
    const current: string[] = ids;
    if (!entry.ids.some((id) => current.includes(id))) continue;
    liveById.delete(entry.id);
    folded = mergeTerminalAliases(folded, candidate);
    ids = terminalIdentityIds(folded) ?? current;
  }
  return folded;
}

/** Reconcile one persisted row with the live row carrying the same id. */
function mergeLiveRow(saved: ChatMessage, live: ChatMessage | undefined): ChatMessage {
  if (!live) return saved;
  // Persisted history predates the RUN_ERROR that promoted this diagnostic in
  // the live tail; keep the terminal identity so the reload doesn't demote the
  // recovery card back to a plain error (and later re-append a phantom one).
  if (saved.kind === "system_message" || live.kind === "system_message") {
    return mergeTerminalIdentity(saved, live);
  }
  if (saved.kind !== "tool") {
    // A message can keep growing via SSE after the paged read froze its EOF.
    // Keep the longer live projection when both paths know the same row.
    return live.content.length > saved.content.length ? { ...saved, ...live } : saved;
  }
  // A terminal projection is monotonic: an older history START must never
  // resurrect a tool already ended by the live SSE tail (and vice versa).
  const eventTerminals = [live, saved].filter(
    (message) => message.streaming === false && message.toolTerminalSource === "event",
  );
  const terminalTime = (message: ChatMessage): number => {
    const parsed = Date.parse(message.completedAt ?? "");
    return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
  };
  const eventTerminal = eventTerminals.sort((a, b) => terminalTime(b) - terminalTime(a))[0];
  const terminal = eventTerminal
    ?? (live.streaming === false ? live : saved.streaming === false ? saved : undefined);
  if (!terminal) return saved;
  return {
    ...saved,
    ...terminal,
    streaming: false,
    completedAt: terminal.completedAt ?? live.completedAt ?? saved.completedAt,
    durationMs: terminal.durationMs ?? live.durationMs ?? saved.durationMs,
    toolStatus: terminal.toolStatus ?? live.toolStatus ?? saved.toolStatus,
    toolTerminalSource: terminal.toolTerminalSource ?? live.toolTerminalSource ?? saved.toolTerminalSource,
  };
}

/** Close stale tool cards using the session snapshot as lifecycle authority. */
export function reconcileActiveTools(
  messages: ChatMessage[],
  agents: Array<Record<string, unknown>>,
  at = new Date().toISOString(),
): ChatMessage[] {
  if (!agents.some((agent) => Array.isArray(agent.activeTools))) return messages;
  const active = new Set<string>();
  for (const agent of agents) {
    if (!Array.isArray(agent.activeTools)) continue;
    for (const value of agent.activeTools) {
      if (!value || typeof value !== "object") continue;
      const id = (value as Record<string, unknown>).toolCallId;
      if (typeof id === "string") active.add(id);
    }
  }
  let changed = false;
  const next = messages.map((message) => {
    if (message.kind !== "tool" || !message.streaming || active.has(message.id)) return message;
    changed = true;
    const duration = Date.parse(at) - Date.parse(message.createdAt);
    return {
      ...message,
      streaming: false,
      completedAt: at,
      durationMs: Math.max(0, Number.isFinite(duration) ? duration : 0),
      toolTerminalSource: "snapshot" as const,
    };
  });
  return changed ? next : messages;
}

/**
 * 遍历服务端返回的消息列表，确认所有真实 user 消息的 UUID 已送达。
 * 仅检查服务端数据，不依赖 React updater 内部状态。
 * @returns 是否有任何 UUID 被首次确认
 */
function acknowledgeIncomingUserMessages(
  sessionId: string,
  messages: readonly ChatMessage[],
): boolean {
  let acknowledged = false;
  for (const msg of messages) {
    if (msg.role === "user" && msg.id) {
      if (acknowledgePending(sessionId, msg.id)) {
        acknowledged = true;
      }
    }
  }
  return acknowledged;
}

interface FoldedSessionHistory {
  messages: ChatMessage[];
  trace: TraceGraph | null;
  agents: AgentStatus[] | null;
  tokenUsage: SessionTokenUsage | null;
}

interface HistoryLoadFailure {
  detail: string;
  updateRequired: boolean;
}

function foldSessionHistory(events: unknown[], sessionId: string, previous?: FoldedSessionHistory): FoldedSessionHistory {
  let messages: ChatMessage[] = previous?.messages ?? [];
  let trace: TraceGraph | null = previous?.trace ?? null;
  let lastAgents: AgentStatus[] | null = previous?.agents ?? null;
  let lastUsage: SessionTokenUsage | null = previous?.tokenUsage ?? null;

  for (const raw of events) {
    const ev = normalizeWebSocketEvent(raw);
    if (!ev) continue;
    messages = reduceMessagesForEvent(messages, ev);
    trace = reduceTraceForEvent(trace, ev, sessionId);
    if (ev.type === "CUSTOM" && ev.name === "session_state") {
      const v = (ev.value ?? {}) as Record<string, unknown>;
      if (Array.isArray(v.agents)) {
        lastAgents = (v.agents as Array<Record<string, unknown>>).map((agent) => ({
          name: String(agent.name ?? ""),
          status: String(agent.status ?? "idle"),
          task: String(agent.task ?? ""),
          updatedAt:
            typeof agent.updatedAt === "string"
              ? agent.updatedAt
              : new Date().toISOString(),
          alive: typeof agent.alive === "boolean" ? agent.alive : undefined,
          activeToolExecutions: Array.isArray(agent.activeToolExecutions)
            ? agent.activeToolExecutions.filter((id): id is string => typeof id === "string")
            : undefined,
          activeTools: Array.isArray(agent.activeTools)
            ? agent.activeTools as AgentStatus["activeTools"]
            : undefined,
        }));
      }
      const usage = parseTokenUsageValue(v.tokenUsage);
      if (usage) lastUsage = usage;
    }
  }

  return { messages, trace, agents: lastAgents, tokenUsage: lastUsage };
}

async function readFoldedHistory(sessionId: string, signal: AbortSignal): Promise<FoldedSessionHistory> {
  let folded: FoldedSessionHistory | undefined;
  await consumeHistoryPages(
    (cursor) => api.sessions.getHistory(sessionId, { cursor, limit: HISTORY_REHYDRATE_LIMIT, signal }),
    (events) => { folded = foldSessionHistory(events, sessionId, folded); },
    signal,
  );
  return folded ?? { messages: [], trace: null, agents: null, tokenUsage: null };
}

/**
 * Coerce a wire `session_state.tokenUsage` value into SessionTokenUsage, or
 * null when absent/malformed. Mirrors `normalizeSessionTokenUsage` in the
 * backend contract but works off the already-shaped CUSTOM event value.
 */
function parseTokenUsageValue(rawValue: unknown): SessionTokenUsage | null {
  if (rawValue == null || typeof rawValue !== "object") return null;
  const raw = rawValue as Record<string, unknown>;
  const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const one = (x: unknown) => {
    const u = (x ?? {}) as Record<string, unknown>;
    return {
      input: num(u.input),
      output: num(u.output),
      cacheRead: num(u.cacheRead),
      cacheWrite: num(u.cacheWrite),
      total: num(u.total),
    };
  };
  const byAgentRaw = (raw.byAgent ?? {}) as Record<string, unknown>;
  const byAgent: SessionTokenUsage["byAgent"] = {};
  for (const [name, value] of Object.entries(byAgentRaw)) byAgent[name] = one(value);
  return { total: one(raw.total), byAgent };
}

function defaultAgentFilter(agentName: string): AgentMessageFilter {
  const isTrace = agentName === "trace";
  return {
    hideMessages: isTrace,
    hideTools: isTrace,
    hideHooks: true,
  };
}

const EMPTY_TASKS: TaskRecord[] = [];

/**
 * Short, non-technical outcome for a wrap-up request that rejected. A timeout,
 * a dropped connection or a 5xx leaves delivery unknown — say so instead of
 * claiming failure; anything else (a 4xx, a malformed reply) is a real
 * failure. The raw error is never rendered.
 */
function wrapUpFailureNoticeKey(err: unknown): string {
  const timedOut =
    err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError");
  const network = err instanceof TypeError;
  const server = err instanceof ApiResponseError && err.status >= 500;
  return timedOut || network || server
    ? "ctx.session.wrapUpUnconfirmed"
    : "ctx.session.wrapUpFailed";
}

/** How long a transient wrap-up outcome stays on screen. */
const WRAP_UP_NOTICE_TTL_MS = 6000;

export function SessionProvider({ children }: { children: ReactNode }) {
  const { isAuthReady, user } = useAuth();
  const { currentSandbox } = useSandbox();
  const { connectSession, disconnectSession, queueRef, tick, connections } = useSSE();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [currentSessionId, setCurrentSessionIdState] = useState<string | null>(null);
  const currentSessionIdRef = useRef<string | null>(null);
  const [isDraft, setIsDraft] = useState(false);
  // #324 — session-list readiness. Draft auto-open and selection restore must
  // wait until the first list request has finished; the initial empty in-memory
  // list is not "no conversations exist".
  const [sessionsListStatus, setSessionsListStatus] = useState<SessionsListStatus>("idle");
  // Scoped list-load failure detail. Kept out of `error` so the sidebar can say
  // "the conversation list could not be loaded" without swallowing (or being
  // swallowed by) a run/Stop error from the active session.
  const [sessionsListError, setSessionsListError] = useState<string | null>(null);
  // Scoped history-load failure detail, keyed by session id so a failure on an
  // old session never leaks into the newly selected one.
  const [historyErrorBySession, setHistoryErrorBySession] = useState<Record<string, HistoryLoadFailure>>({});
  // Mirror of isDraft for reading inside callbacks that must not re-create when
  // the draft flag flips (e.g. refreshSessions, keyed only on isAuthReady).
  const isDraftRef = useRef(false);
  useEffect(() => {
    isDraftRef.current = isDraft;
  }, [isDraft]);
  const [messagesBySession, setMessagesBySession] = useState<Record<string, ChatMessage[]>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isInterrupting, setIsInterrupting] = useState(false);
  const interruptingRef = useRef(false);
  const interruptingToolsRef = useRef<Set<string>>(new Set());
  const [interruptingToolIds, setInterruptingToolIds] = useState<ReadonlySet<string>>(new Set());
  // Wrap-up ("先交付") is bound per session: the in-flight gate, the accepted
  // generations and the last outcome all live under a session id, so a late
  // reply after a switch can never block, re-submit or surface itself in the
  // conversation now on screen.
  const wrappingUpSessionsRef = useRef<Set<string>>(new Set());
  const [wrappingUpSessions, setWrappingUpSessions] = useState<ReadonlySet<string>>(new Set());
  // Exactly what the last committed render offered (session + task + assignee
  // + generation). A click is only honoured when it still matches this pin.
  const renderedWrapUpRef = useRef<{ sessionId: string; target: WrapUpTarget } | null>(null);
  const acceptedWrapUpsRef = useRef<Record<string, number>>({});
  const [acceptedWrapUps, setAcceptedWrapUps] = useState<Record<string, number>>({});
  // Transient feedback, at most one per session, each pinned to the target it
  // describes. Tokens let a scheduled auto-clear run without erasing a notice
  // that replaced it; timers are per session so a newer notice always wins.
  const [wrapUpNoticeBySession, setWrapUpNoticeBySession] = useState<Record<string, WrapUpNotice>>({});
  const wrapUpNoticeTokenRef = useRef(0);
  const wrapUpNoticeTimersRef = useRef<Map<string, { token: number; timer: ReturnType<typeof setTimeout> }>>(new Map());
  const [tasksBySession, setTasksBySession] = useState<Record<string, TaskRecord[]>>({});
  // Latest committed ledger, readable from async continuations that must judge
  // the CURRENT generation rather than the snapshot rendered at click time.
  const tasksBySessionRef = useRef<Record<string, TaskRecord[]>>({});
  useEffect(() => {
    tasksBySessionRef.current = tasksBySession;
  }, [tasksBySession]);
  // 记录因超时/网络错误显示但可能已送达的错误消息，用于迟到回执清理
  const pendingErrorsRef = useRef<Map<string, { sessionId: string; uuid: string; message: string }>>(new Map());
  // History loading is owned per session, not globally: the sequence number of
  // the newest in-flight history request for each session that has one (initial
  // hydration and manual refresh share the counter). The public
  // `isRefreshingMessages` boolean is derived from the ACTIVE session's entry
  // below, so a read left behind on an abandoned session can never keep the
  // newly opened one — or a draft — looking busy, and its own late completion
  // only clears its own entry.
  const [pendingHistoryBySession, setPendingHistoryBySession] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [agentDirError, setAgentDirError] = useState<AgentDirErrorDetails | null>(null);
  const [currentView, setCurrentView] = useState<"chat" | "agents" | "trace">("chat");
  // #134 — read currentView inside the SSE queue-drain effect (keyed on
  // session/tick, not view) to decide whether an incoming trace update should
  // raise the unread dot. A live trace_node that arrives while the user is
  // already on the Trace view is "seen", so it must not flag unread.
  const currentViewRef = useRef<"chat" | "agents" | "trace">("chat");
  useEffect(() => {
    currentViewRef.current = currentView;
  }, [currentView]);
  // Unsent textarea drafts live in a module-level store (see contexts/draftStore.ts)
  // so keystrokes don't re-render the whole chat subtree. Drafts are keyed by
  // session id and survive PromptComposer unmount (tab switches).
  const [agents, setAgents] = useState<AgentStatus[]>([]);
  const [subagents, setSubagents] = useState<SubagentStatus[]>([]);
  // runState is PI-only. workState is the authoritative whole-session signal
  // used for completion/timing and includes delegated/background execution.
  // Keep the last sequence across a switch but require fresh evidence
  // before a previous session can display review results again.
  const progressBySession = useRef(new Map<string, ResearchProgress>());
  const snapshotEpoch = useRef(0);
  const [liveProgress, setLiveProgress] = useState<{ id: string; progress: ResearchProgress }>();
  const observeProgress = useCallback((id: string, snapshot: {
    researchProgress?: ResearchProgress; runState?: { active: boolean; runId: string | null };
  }) => {
    if (currentSessionIdRef.current !== id) return false;
    const progress = snapshot.researchProgress;
    if (progress && olderProgress(progress, progressBySession.current.get(id))) return false;
    if (progress) progressBySession.current.set(id, progress);
    const mismatch = snapshot.runState?.active && progress?.runId && snapshot.runState.runId !== progress.runId;
    setLiveProgress(progress && !mismatch ? { id, progress } : undefined);
    return true;
  }, []);
  const [runActive, setRunActive] = useState<Foreground | null>(null);
  const taskDelivery = useMemo(() => new TaskDelivery(
    JSON.stringify(["bp.web.taskDelivery.v1", user?.id, currentSandbox?.id]),
  ), [user?.id, currentSandbox?.id]);
  const [workActive, setWorkActive] = useState<{ active: boolean; atMs: number } | null>(null);
  // Cumulative real token usage for the current session, fed from session_state.
  const [tokenUsage, setTokenUsage] = useState<SessionTokenUsage | null>(null);
  const [agentFilters, setAgentFilters] = useState<Record<string, AgentMessageFilter>>({});
  // Issue #278 — messageFilters seed merges persisted `{id, enabled}` overrides
  // (localStorage) onto the in-code defaults. Persisted through the setter
  // wrapper below so a user's disable of "fold agent errors" survives reloads.
  const [messageFilters, setMessageFilters] = useState<MessageFilterRule[]>(() => loadMessageFilters());
  // Issue #278 — per-session count of non-fatal agent errors that the
  // `hide-non-fatal-agent-errors` rule folded out of the main chat stream,
  // plus whether the user has already looked at the Agents panel since the
  // last one arrived. The pair drives the Agents-tab red dot in DesktopShell.
  const [hiddenErrorsBySession, setHiddenErrorsBySession] = useState<
    Record<string, { count: number; seen: boolean }>
  >({});
  // Ref mirror of messageFilters so the SSE queue drain (keyed on
  // session/tick, not filters) can read the CURRENT rule state without
  // re-subscribing on every toggle.
  const messageFiltersRef = useRef<MessageFilterRule[]>(messageFilters);
  useEffect(() => {
    messageFiltersRef.current = messageFilters;
  }, [messageFilters]);
  // #79: live Graph of Trace per session. Seeded by a fetch on session change,
  // then kept live by CUSTOM:trace_node SSE events (see the queue drain below).
  const [traceBySession, setTraceBySession] = useState<Record<string, TraceGraph>>({});
  // #134 — per-session "trace changed since you last looked" flag. Set only by
  // live CUSTOM:trace_node events while the user is NOT on the Trace view;
  // cleared when they open Trace for that session. Hydration/seed paths never
  // set it, so a freshly-opened session with existing trace shows no false dot.
  const [traceUnreadBySession, setTraceUnreadBySession] = useState<Record<string, boolean>>({});


  const currentSession = useMemo(
    () => sessions.find((session) => session.id === currentSessionId) ?? null,
    [currentSessionId, sessions],
  );
  const messages = currentSessionId ? messagesBySession[currentSessionId] ?? [] : [];

  const isConnected = currentSessionId
    ? connections.get(currentSessionId) === "open"
    : false;

  useEffect(() => {
    if (!isConnected) {
      snapshotEpoch.current++;
      setRunActive(null);
      setLiveProgress(undefined);
    }
  }, [isConnected]);
  useEffect(() => {
    if (currentSessionId) taskDelivery.reconcile(currentSessionId, messages);
  }, [taskDelivery, currentSessionId, messages]);

  // #324 follow-up — request bookkeeping for the two overlapping reads.
  //
  // `sessionsRequestSeqRef` numbers session-list requests, and
  // `historyRequestSeqRef` numbers history requests per session id (initial
  // hydration and manual refresh share one counter). Only the newest request may
  // publish its outcome — status, scoped error or metadata — so a slow older
  // read can neither replace a newer result nor resurrect an error the newer
  // read already cleared. Loading ownership is tracked separately (see
  // `pendingHistoryBySession`): staleness decides who may COMMIT data, while the
  // pending record decides who still owns loading, and is cleared immediately
  // when a selection change aborts the request.
  const sessionsRequestSeqRef = useRef(0);
  const historyRequestSeqRef = useRef<Map<string, number>>(new Map());
  const historyRequestsRef = useRef<Map<string, {
    seq: number; kind: "initial" | "manual"; controller: AbortController; promise?: Promise<void>;
  }>>(new Map());

  const cancelHistoryRequest = useCallback((sessionId: string | null, seq?: number) => {
    if (!sessionId) return;
    const owner = historyRequestsRef.current.get(sessionId);
    if (!owner || (seq !== undefined && owner.seq !== seq)) return;
    historyRequestsRef.current.delete(sessionId);
    owner.controller.abort();
    setPendingHistoryBySession((current) => {
      if (current[sessionId] !== owner.seq) return current;
      const next = { ...current };
      delete next[sessionId];
      return next;
    });
  }, []);

  // Keep the selection ref current in the same turn as every selection change.
  // A late page must never commit between a click and the passive effect.
  const setCurrentSessionId = useCallback((next: string | null | ((current: string | null) => string | null)) => {
    const previous = currentSessionIdRef.current;
    const selected = typeof next === "function" ? next(previous) : next;
    if (selected !== previous) {
      cancelHistoryRequest(previous);
      snapshotEpoch.current++;
      setLiveProgress(undefined);
      setRunActive(null);
      setWorkActive(null);
    }
    currentSessionIdRef.current = selected;
    setCurrentSessionIdState(selected);
  }, [cancelHistoryRequest]);

  /** Allocate the next sequence for `sessionId` and record it as pending. */
  const beginHistoryRequest = useCallback((sessionId: string, kind: "initial" | "manual") => {
    cancelHistoryRequest(sessionId);
    const seq = (historyRequestSeqRef.current.get(sessionId) ?? 0) + 1;
    historyRequestSeqRef.current.set(sessionId, seq);
    const owner = { seq, kind, controller: new AbortController(), promise: undefined as Promise<void> | undefined };
    historyRequestsRef.current.set(sessionId, owner);
    setPendingHistoryBySession((current) => ({ ...current, [sessionId]: seq }));
    return owner;
  }, [cancelHistoryRequest]);

  /**
   * Release the pending record this request owns. Only the entry that still
   * equals `seq` is dropped, so an older completion can never clear a newer
   * request for the same session, and never touches another session at all.
   * Called unconditionally in `finally` by both read paths — including reads
   * whose session is no longer selected, which must still settle their own
   * bookkeeping instead of leaking a permanently busy entry.
   */
  const finishHistoryRequest = useCallback((sessionId: string, seq: number) => {
    const owner = historyRequestsRef.current.get(sessionId);
    if (owner?.seq !== seq) return;
    historyRequestsRef.current.delete(sessionId);
    setPendingHistoryBySession((current) => {
      if (current[sessionId] !== seq) return current;
      const next = { ...current };
      delete next[sessionId];
      return next;
    });
  }, []);

  /** False once a newer request for the same session has started. */
  const isLatestHistoryRequest = useCallback(
    (sessionId: string, seq: number) => historyRequestsRef.current.get(sessionId)?.seq === seq,
    [],
  );

  useEffect(() => () => {
    for (const owner of historyRequestsRef.current.values()) owner.controller.abort();
    historyRequestsRef.current.clear();
    // 页面卸载时清理所有未确认记录
    clearAllPending();
  }, []);

  const refreshSessions = useCallback(async () => {
    const seq = (sessionsRequestSeqRef.current += 1);
    if (!isAuthReady) {
      setSessions([]);
      setCurrentSessionId(null);
      setIsDraft(false);
      setSessionsListStatus("idle");
      setSessionsListError(null);
      return;
    }

    setIsLoading(true);
    setSessionsListStatus("loading");
    // NOTE: the previous failure is deliberately NOT cleared here — the sidebar
    // keeps its notice (and its focused Retry button) mounted and busy while the
    // retry runs, and only success clears it. `error` is untouched either way:
    // it still belongs to the last run/action.
    try {
      const nextSessions = await api.sessions.list();
      // Hydrate tab-local attachment metadata before deciding whether to restore
      // an attachment-only draft. Unsupported browsers can still use old chats.
      await draftTickets.bind(user?.id ?? "").catch(()=>undefined);
      // A newer list request (or a sign-out reset) started while this one was in
      // flight: its outcome wins, so drop this reply entirely.
      if (sessionsRequestSeqRef.current !== seq) return;
      const sorted = [...nextSessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      setSessions(sorted);
      // #324 — restore preferred / fallback only after the list is ready.
      // Never open a draft from the pre-list empty array; preserve intentional drafts.
      const resolved = resolveSessionSelection({
        listStatus: "ready",
        sessions: sorted,
        preferredId: loadLastSessionId(),
        currentSessionId: currentSessionIdRef.current,
        isDraft: isDraftRef.current,
        hasRecoverableDraft:
          draftStore.has(DRAFT_SESSION_ID) || attachmentStore.has(DRAFT_SESSION_ID) || draftTickets.files().length>0,
      });
      setIsDraft(resolved.isDraft);
      setCurrentSessionId(resolved.sessionId);
      if (resolved.sessionId) {
        saveLastSessionId(resolved.sessionId);
      }
      setSessionsListStatus("ready");
      setSessionsListError(null);
    } catch (err) {
      // A superseded failure must not overwrite the newest outcome.
      if (sessionsRequestSeqRef.current !== seq) return;
      // Keep the cached `sessions` rows on screen; only flag the failure.
      setSessionsListError(err instanceof Error ? err.message : tg("ctx.session.loadFailed"));
      setSessionsListStatus("error");
    } finally {
      if (sessionsRequestSeqRef.current === seq) setIsLoading(false);
    }
  }, [isAuthReady, setCurrentSessionId, user?.id]);

  useEffect(() => {
    void refreshSessions();
  }, [refreshSessions]);

  // Sessions whose persisted history has already been pulled this page-load.
  // Guards against re-hydrating on every tab switch — once SSE is attached we
  // own the up-to-date state and don't want to refetch the .jsonl tail.
  const hydratedSessionsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!currentSessionId) {
      return;
    }
    const sessionId = currentSessionId;
    let cancelled = false;

    async function loadHistory() {
      const owner = beginHistoryRequest(sessionId, "initial");
      const { seq } = owner;
      // Superseded by a newer read for this same session (e.g. a manual refresh
      // overtaking this one) — that request owns the outcome from then on.
      const stale = () => cancelled || currentSessionIdRef.current !== sessionId || !isLatestHistoryRequest(sessionId, seq);
      // A previous failure stays visible (with a busy Retry) until this attempt
      // succeeds — see the success clear below.
      try {
        const { messages: nextMessages, trace: nextTrace, agents: lastAgents, tokenUsage: lastUsage } =
          await readFoldedHistory(sessionId, owner.controller.signal);
        if (stale()) return;

        // Each page was folded into the projected transcript/trace/state and
        // released before the next page was requested.
        hydratedSessionsRef.current.add(sessionId);
        setHistoryErrorBySession((current) => {
          if (!(sessionId in current)) return current;
          const next = { ...current };
          delete next[sessionId];
          return next;
        });
        if (lastUsage) setTokenUsage((current) =>
          current && current.total.total >= lastUsage.total.total ? current : lastUsage,
        );

        // Merge the full history under whatever SSE / optimistic messages have
        // already landed — do NOT bail just because the list is non-empty
        // (#194-B1). On refresh the SSE ring-buffer tail arrives first and seeds
        // a few recent messages; the old `length > 0 → skip` guard then dropped
        // the entire rehydrated history, leaving only those few. The persisted
        // history is the complete log, so use it as the base and append only the
        // messages SSE already showed that the history doesn't contain (by id) —
        // in-flight optimistic sends, or events newer than the persisted file.

        // 在 setMessagesBySession 外确认服务端消息 UUID
        const wasAcknowledged = acknowledgeIncomingUserMessages(sessionId, nextMessages);

        setMessagesBySession((current) => {
          const merged = mergeRehydratedMessages(current[sessionId] ?? [], nextMessages);
          return { ...current, [sessionId]: merged };
        });

        // 在 updater 外清理失败回填的草稿和错误状态
        if (wasAcknowledged) {
          clearAcknowledgedError(sessionId);
          if (clearRecoveryDraftIfAcknowledged(sessionId, draftStore.get(sessionId), attachmentStore.get(sessionId).length > 0)) {
            draftStore.set(sessionId, "");
            attachmentStore.delete(sessionId);
          }
        }
        if (nextTrace) {
          setTraceBySession((current) => {
            const live = current[sessionId];
            return live && (live.revision ?? -1) >= (nextTrace.revision ?? -1)
              ? current : { ...current, [sessionId]: nextTrace };
          });
        }
        // Only seed agents when the current panel is empty — live SSE may have
        // already pushed an authoritative session_state since selection.
        if (lastAgents && lastAgents.length > 0) {
          setAgents((current) => (current.length === 0 ? lastAgents! : current));
          setAgentFilters((current) => {
            let changed = false;
            const next = { ...current };
            for (const agent of lastAgents) {
              if (!next[agent.name]) {
                changed = true;
                next[agent.name] = defaultAgentFilter(agent.name);
              }
            }
            return changed ? next : current;
          });
        }
      } catch (err) {
        // Don't swallow this: an unreachable/unreadable transcript used to leave
        // a silently blank or partial conversation (console.warn only). Record a
        // scoped, retryable failure for THIS session — cached and live SSE
        // messages are left untouched, and the generic run `error` is not used
        // so a real run/Stop failure can't be masked by (or mask) this one.
        if (stale()) return;
        console.warn(`[SessionContext] history rehydrate failed for ${sessionId}:`, err);
        const detail = err instanceof Error ? err.message : String(err);
        setHistoryErrorBySession((current) => ({
          ...current, [sessionId]: { detail, updateRequired: err instanceof HistoryPaginationUnavailableError },
        }));
      } finally {
        // Unconditional: this request settles its own pending record even when
        // it was cancelled or superseded, so the session it belongs to never
        // keeps a stale busy entry. `finishHistoryRequest` ignores the call if a
        // newer request for this session already took ownership.
        finishHistoryRequest(sessionId, seq);
      }
    }

    void loadHistory();
    return () => {
      cancelled = true;
      const owner = historyRequestsRef.current.get(sessionId);
      if (owner?.kind === "initial") cancelHistoryRequest(sessionId, owner.seq);
    };
  }, [currentSessionId, beginHistoryRequest, isLatestHistoryRequest, finishHistoryRequest, cancelHistoryRequest]);

  const selectSession = useCallback((sessionId: string) => {
    console.log(`[SessionContext] selectSession: ${sessionId}`);
    const changed = currentSessionIdRef.current !== sessionId;
    setIsDraft(false);
    setCurrentSessionId(sessionId);
    saveLastSessionId(sessionId);
    setCurrentView("chat");
    if (changed) {
      setTokenUsage(null); // drop the previous session's token totals
      setAgentDirError(null);
    }
    connectSession(sessionId);
  }, [connectSession]);

  // Open a fresh, unpersisted conversation. Idempotent: if a draft is already
  // open, this just keeps it. The real session is created on first send.
  const startDraftSession = useCallback(() => {
    // 切草稿时关闭之前会话的 SSE 流，避免后台迟到响应抢回实时订阅
    const previousSessionId = currentSessionIdRef.current;
    if (previousSessionId) {
      disconnectSession(previousSessionId);
    }
    setIsDraft(true);
    setCurrentSessionId(null);
    setCurrentView("chat");
    setAgentDirError(null);
  }, [disconnectSession]);

  const updateSessionTitle = useCallback(async (sessionId: string, title: string) => {
    setError(null);
    try {
      const updated = await api.sessions.update(sessionId, title);
      setSessions((current) =>
        [updated, ...current.filter((session) => session.id !== sessionId)].sort((a, b) =>
          b.updatedAt.localeCompare(a.updatedAt),
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : tg("ctx.session.updateFailed"));
      throw err;
    }
  }, []);

  const updateSessionThinking = useCallback(async (sessionId: string, thinkingLevel: ThinkingLevel) => {
    setError(null);
    try {
      const updated = await api.sessions.updateThinking(sessionId, thinkingLevel);
      setSessions((current) => current.map((session) => session.id === sessionId ? updated : session));
    } catch (err) {
      setError(err instanceof Error ? err.message : tg("ctx.session.updateFailed"));
      throw err;
    }
  }, []);

  const updateSessionResources = useCallback(async (sessionId: string, resources: SessionResources) => {
    setError(null);
    try {
      const updated = await api.sessions.updateResources(sessionId, resources);
      setSessions((current) => current.map((session) => session.id === sessionId ? updated : session));
    } catch (err) {
      setError(err instanceof Error ? err.message : tg("ctx.session.updateFailed"));
      throw err;
    }
  }, []);

  const deleteSession = useCallback(async (sessionId: string) => {
    setError(null);
    try {
      await api.sessions.remove(sessionId);
      disconnectSession(sessionId);
      // 清理该会话的未确认发送记录
      clearPending(sessionId);
      taskDelivery.remove(sessionId);
      progressBySession.current.delete(sessionId);
      setSessions((current) => {
        const next = current.filter((session) => session.id !== sessionId);
        setCurrentSessionId((currentId) => {
          if (currentId !== sessionId) return currentId;
          const fallback = next[0]?.id ?? null;
          if (fallback) {
            saveLastSessionId(fallback);
          } else {
            clearLastSessionId();
          }
          return fallback;
        });
        return next;
      });
      setMessagesBySession((current) => {
        const next = { ...current };
        delete next[sessionId];
        return next;
      });
      // Drop any unsent draft so re-creating a session with the same id (rare,
      // but possible) doesn't resurrect stale text.
      draftStore.delete(sessionId);
      attachmentStore.delete(sessionId);
      hydratedSessionsRef.current.delete(sessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : tg("ctx.session.deleteFailed"));
      throw err;
    }
  }, [disconnectSession, taskDelivery]);

  const createSession = useCallback(
    async (title = "New research session", opts: { providerId?: string; modelId?: string; domainResources?: DomainResources; resources?: SessionResources; thinkingLevel?: ThinkingLevel } = {}, beforeSelect?: (session:Session)=>boolean, attachments:DraftAttachment[]=[], zh=true) => {
      if (!currentSandbox || currentSandbox.status !== "running") {
        setError(tg("ctx.session.startSandbox"));
        return null;
      }

      setIsLoading(true);
      setError(null);
      setAgentDirError(null);
      try {
        const session = await api.sessions.create(title, {...opts, draft:{sandboxId:currentSandbox.id,attachments,zh}});
        if (beforeSelect && !beforeSelect(session)) return null;
        draftTickets.finish();
        for(const file of attachments)draftTickets.forget(file);
        setSessions((current) => [session, ...current.filter((item) => item.id !== session.id)]);
        setIsDraft(false);
        setCurrentSessionId(session.id);
        saveLastSessionId(session.id);
        setMessagesBySession((current) => ({ ...current, [session.id]: current[session.id] ?? [] }));
        return session;
      } catch (err) {
        const agentDir = agentDirFailure(err);
        setAgentDirError(agentDir);
        setError(agentDir ? null : err instanceof Error ? err.message : tg("ctx.session.createFailed"));
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [currentSandbox],
  );

  // #324 — only auto-open a draft after the session list has confirmed empty.
  // Sandbox must be running (same gate as before) so the composer can send later.
  useEffect(() => {
    if (
      shouldAutoStartDraft(
        sessionsListStatus,
        sessions.length,
        currentSessionId,
        isDraft,
        currentSandbox?.status === "running",
      )
    ) {
      startDraftSession();
    }
  }, [
    sessionsListStatus,
    sessions.length,
    currentSandbox,
    currentSessionId,
    isDraft,
    startDraftSession,
  ]);

  const sendPrompt = useCallback(
    async (content: string, opts: { draftItems?:DraftAttachment[]; draftZh?:boolean; plainFollowUp?: boolean; reviewed?: ReviewedSend; citationTitle?:string; providerId?: string; modelId?: string; domainResources?: DomainResources; resources?: SessionResources; thinkingLevel?: ThinkingLevel } = {}) => {
      const trimmed = content.trim();
      let targetSessionId = currentSession?.id;
      let attempt: { uuid: string; timestamp: string; content: string; recordedAt: number; delivered?: boolean } | undefined;

      if (!trimmed) {
        return { ok: false };
      }
      // A draft has no SSE connection yet — the session is created and
      // connected below. Only block on connection for an already-persisted
      // session.
      if (!currentSession && !isDraft) {
        setError(tg("ctx.session.noConnection"));
        return { ok: false };
      }
      if (currentSession && !isConnected) {
        setError(tg("ctx.session.noConnection"));
        return { ok: false };
      }

      setIsSending(true);
      setError(null);
      setAgentDirError(null);
      try {
        // The title uses the handwritten question only. No selection or local
        // handle is serialized into session metadata.
        const {reviewed,plainFollowUp,draftItems,draftZh,citationTitle,...nativeOptions}=opts;
        const session = currentSession ?? (await createSession(deriveSessionTitle(reviewed?.question ?? citationTitle ?? trimmed), nativeOptions,
          created => !currentSessionIdRef.current && isDraftRef.current && (!reviewed || reviewed.promote(created)),draftItems,draftZh));
        if (!session) {
          return { ok: false };
        }
        targetSessionId = session.id;
        // Freshly created (draft → persisted): open the SSE stream so the
        // assistant's streamed reply is received.
        if (!currentSession) {
          connectSession(session.id);
          // The composer has captured the submitted values. Clear the sentinel
          // scope now; if postMessage fails, sendPrompt returns session.id so
          // the composer restores those values under the real conversation.
          draftStore.delete(DRAFT_SESSION_ID);
          attachmentStore.delete(DRAFT_SESSION_ID);
        }

        if (reviewed && (!await reviewed.authorize(session) || currentSessionIdRef.current !== session.id)) {
          return {ok:false,sessionId:session.id};
        }
        // 检查是否有未确认的发送记录，内容完全一致则复用 UUID 和时间
        const pending = getPending(session.id);
        const reuseExisting = pending && pending.content === trimmed;
        // 若已收到 SSE 回执，直接消费这次确认并返回成功，不发第二次 POST
        if (reuseExisting && pending.delivered) {
          clearPending(session.id);
          return { ok: true, queued: false, messageId: pending.uuid, sessionId: session.id };
        }
        const timestamp = reuseExisting ? pending.timestamp : new Date().toISOString();
        const uuid = reuseExisting ? pending.uuid : generateUUID();

        // 准备 attempt 并在发送前记录，保存同一引用
        attempt = { uuid, timestamp, content: trimmed, recordedAt: Date.now() };
        recordPending(session.id, attempt);

        const userMessage: ChatMessage = {
          id: uuid,
          role: "user",
          content: trimmed,
          createdAt: timestamp,
          agent: "user",
        };
        // Do not optimistically insert the message yet: the response tells us
        // whether it belongs in the Pi queue above the composer or in the
        // transcript. Runtime's SSE event may also arrive first; stable UUID
        // dedupe keeps either ordering safe.
        if (plainFollowUp && !reviewed) {
          taskDelivery.followUp(session.id, runActive?.runId ?? null, uuid, timestamp, trimmed);
        }
        reviewed?.posting();
        const result = await api.sessions.postMessage(session.id, { content: trimmed, uuid, timestamp });
        if (!result.accepted) {
          throw new Error(tg("ctx.session.sendFailed"));
        }
        // 发送成功：若仍是该 UUID 才清理记录
        if (targetSessionId && getPending(targetSessionId)?.uuid === uuid) {
          clearPending(targetSessionId);
        }
        if (plainFollowUp && !reviewed) {
          if (result.queued) {
            // Legacy queued:true may precede queue admission.
            const queued = result.delivery === "followUp" && result.runId === runActive?.runId;
            taskDelivery.finish(session.id, uuid, queued ? "waiting" : "unknown");
          } else {
            taskDelivery.remove(session.id, uuid);
          }
        }
        if (!result.queued) {
          // Normal/idle send: surface it after acceptance unless SSE already
          // delivered the same stable user-message id.
          setMessagesBySession((current) => {
            const messages = current[session.id] ?? [];
            return messages.some((message) => message.id === uuid)
              ? current
              : { ...current, [session.id]: [...messages, userMessage] };
          });
        }
        return { ok: true, queued: result.queued === true, messageId: uuid, sessionId: session.id };
      } catch (err) {
        // AbortSignal.timeout() rejects with a TimeoutError (and a hard abort
        // with AbortError). Surface a clear, retryable message instead of the
        // raw DOMException text, and let `finally` release isSending so the
        // composer never stays stuck on "正在准备发送".
        const isTimeout =
          err instanceof DOMException &&
          (err.name === "TimeoutError" || err.name === "AbortError");
        const isNetworkError =
          err instanceof TypeError && err.message.includes("fetch");
        // 409 且特定 reason 表示幂等冲突或送达状态未知
        const is409Unknown =
          err instanceof ApiResponseError &&
          err.status === 409 &&
          err.reason === "message_delivery_unknown";
        const is5xx =
          err instanceof ApiResponseError &&
          err.status >= 500 && err.status < 600;
        const agentDir = agentDirFailure(err);
        setAgentDirError(agentDir);

        // 若在 POST 失败前/期间已收到 SSE 回执，视为成功送达
        if (targetSessionId && attempt?.delivered && getPending(targetSessionId)?.uuid === attempt.uuid) {
          clearPending(targetSessionId);
          return { ok: true, queued: false, messageId: attempt.uuid, sessionId: targetSessionId };
        }

        if (attempt && targetSessionId && opts.plainFollowUp && !agentDir) {
          const declined = err instanceof ApiResponseError && err.status >= 400 && err.status < 500 && !is409Unknown;
          taskDelivery.finish(targetSessionId, attempt.uuid, declined ? "rejected" : "unknown");
          if (getPending(targetSessionId)?.uuid === attempt.uuid) clearPending(targetSessionId);
          return { ok: false, sessionId: targetSessionId, recoveryStored: true };
        }
        if (attempt && targetSessionId && opts.plainFollowUp) taskDelivery.remove(targetSessionId, attempt.uuid);
        // timeout/AbortError/TypeError/5xx 与 409 message_delivery_unknown 保留原记录供重试复用
        // attempt 已在 try 开头记录，catch 中绝不重新生成 UUID
        // 明确客户端拒绝（4xx 除 409 未知）可清记录
        const shouldKeepPending = isTimeout || isNetworkError || is5xx || is409Unknown;
        if (!shouldKeepPending && targetSessionId && attempt) {
          clearPending(targetSessionId);
        }

        const sendError = agentDir
          ? null
          : is409Unknown
            ? tg("ctx.session.sendConflict")
            : isTimeout
              ? tg("ctx.session.sendTimeout")
              : err instanceof Error
                ? err.message
                : tg("ctx.session.sendFailed");

        // 记录可能已送达的错误，供迟到回执清理
        if (shouldKeepPending && attempt && targetSessionId && sendError) {
          const errorKey = `${targetSessionId}:${attempt.uuid}`;
          pendingErrorsRef.current.set(errorKey, {
            sessionId: targetSessionId,
            uuid: attempt.uuid,
            message: sendError,
          });
        }

        setError(sendError);
        return { ok: false, sessionId: targetSessionId };
      } finally {
        setIsSending(false);
      }
    },
    [createSession, currentSession, isConnected, isDraft, connectSession, taskDelivery, runActive],
  );

  const interruptCurrent = useCallback(
    async () => {
      if (!currentSession || interruptingRef.current) return;
      const sid = currentSession.id;
      // #90: NOT optimistic. Wait for the interrupt to actually land before
      // touching the UI — the old code optimistically forced every agent idle
      // and inserted a "stopped" message even when the request hit the wrong
      // endpoint and failed, permanently masking the failure while the runtime
      // kept the agent running. We never speculatively mutate agent state now, so
      // a failed interrupt leaves the true (still-running) state visible via the
      // authoritative SSE session_state stream.
      try {
        interruptingRef.current = true;
        setIsInterrupting(true);
        const { interrupted, reason } = await api.sessions.interrupt(sid);
        if (!interrupted) {
          if (reason === "already_idle") return;
          // Nothing was running to interrupt (or the session is gone). Surface it
          // rather than pretending the task stopped.
          setError(tg("ctx.session.interruptFailed"));
          return;
        }
        taskDelivery.state(sid, null, false, true);
        setRunActive(current => current?.sessionId === sid ? null : current);
        // #330 — do NOT insert a client-only stop row. The runtime emits one
        // canonical system_message with a stable id (interrupt:session:runId)
        // that persists to events.jsonl and dedupes across history + SSE replay.
        // A local UUID status bubble would vanish on reload and conflict with it.
        // Fence any still-streaming assistant partial so content freezes at the
        // interrupt boundary; the acknowledgement arrives via SSE.
        setMessagesBySession((current) => {
          const msgs = current[sid] ?? [];
          return { ...current, [sid]: finalizeAssistant(msgs) };
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : tg("ctx.session.interruptFailed"));
      } finally {
        interruptingRef.current = false;
        setIsInterrupting(false);
      }
    },
    [currentSession, taskDelivery],
  );

  /**
   * Remember that this exact generation is settled — accepted, or definitively
   * closed by the runtime — so neither a lagging SSE snapshot nor a stale click
   * can offer or send it again. A newer generation has a different resume_count
   * and is unaffected.
   */
  const settleWrapUpGeneration = useCallback((key: string, generation: number) => {
    acceptedWrapUpsRef.current = { ...acceptedWrapUpsRef.current, [key]: generation };
    setAcceptedWrapUps(acceptedWrapUpsRef.current);
  }, []);

  /**
   * Withdraw the scheduled auto-clear for a session. When `token` is given,
   * only the timer that belongs to that exact notice is withdrawn — a stale
   * cleanup must never disarm the timer of a notice that replaced it.
   */
  const clearWrapUpNoticeTimer = useCallback((sessionId: string, token?: number) => {
    const entry = wrapUpNoticeTimersRef.current.get(sessionId);
    if (!entry) return;
    if (token !== undefined && entry.token !== token) return;
    clearTimeout(entry.timer);
    wrapUpNoticeTimersRef.current.delete(sessionId);
  }, []);

  /**
   * Set (or withdraw) the one transient wrap-up outcome for a session. A
   * notice may pin the target it describes; its scheduled withdrawal is
   * token-guarded, so cleanup can never erase a notice that replaced it.
   */
  const setWrapUpNotice = useCallback(
    (sessionId: string, message: string | null, target: WrapUpTarget | null = null) => {
      clearWrapUpNoticeTimer(sessionId);
      if (message === null) {
        setWrapUpNoticeBySession((current) => {
          if (!(sessionId in current)) return current;
          const next = { ...current };
          delete next[sessionId];
          return next;
        });
        return;
      }
      const token = ++wrapUpNoticeTokenRef.current;
      setWrapUpNoticeBySession((current) => ({
        ...current,
        [sessionId]: { token, message, target },
      }));
      wrapUpNoticeTimersRef.current.set(sessionId, {
        token,
        timer: setTimeout(() => {
          // Only the owner of the slot may release it.
          if (wrapUpNoticeTimersRef.current.get(sessionId)?.token === token) {
            wrapUpNoticeTimersRef.current.delete(sessionId);
          }
          setWrapUpNoticeBySession((current) => {
            // A newer notice took the slot: this timer is obsolete.
            if (current[sessionId]?.token !== token) return current;
            const next = { ...current };
            delete next[sessionId];
            return next;
          });
        }, WRAP_UP_NOTICE_TTL_MS),
      });
    },
    [clearWrapUpNoticeTimer],
  );

  // Feedback is withdrawn when the conversation changes: coming back must not
  // resurrect an outcome from the conversation you already left.
  useEffect(() => {
    wrapUpNoticeTimersRef.current.forEach((entry) => clearTimeout(entry.timer));
    wrapUpNoticeTimersRef.current.clear();
    setWrapUpNoticeBySession((current) => (Object.keys(current).length === 0 ? current : {}));
  }, [currentSessionId]);

  // A notice pinned to a task generation is withdrawn the moment that task
  // completes or resumes into a newer generation — it must not outlive what it
  // describes. Unpinned situational notices rely on their timer alone.
  useEffect(() => {
    if (!currentSessionId) return;
    const notice = wrapUpNoticeBySession[currentSessionId];
    if (!notice || !notice.target) return;
    const ledger = tasksBySession[currentSessionId] ?? EMPTY_TASKS;
    if (isWrapUpTargetCurrent(ledger, notice.target)) return;
    clearWrapUpNoticeTimer(currentSessionId, notice.token);
    setWrapUpNoticeBySession((current) => {
      if (current[currentSessionId]?.token !== notice.token) return current;
      const next = { ...current };
      delete next[currentSessionId];
      return next;
    });
  }, [currentSessionId, tasksBySession, wrapUpNoticeBySession, clearWrapUpNoticeTimer]);

  useEffect(() => {
    const timers = wrapUpNoticeTimersRef.current;
    return () => {
      timers.forEach((entry) => clearTimeout(entry.timer));
      timers.clear();
    };
  }, []);

  /**
   * Soft "先交付": ask the ONE bound expert task to return its best current
   * result on the next step. Unlike interruptCurrent this never aborts a turn;
   * the runtime emits the partial handoff through the normal task channel.
   *
   * The click is pinned to the session / task / assignee / generation that
   * were on screen: a late reply is only surfaced while that exact generation
   * is still the pending one in THIS conversation, so it can never paint a
   * notice onto a finished task, a newer generation, or another session. The
   * runtime answers a same-turn repeat after an accepted request with 409
   * no_pending_task, and a closed generation (already_completed /
   * no_pending_task / not_running) is retired immediately so a lagging
   * snapshot cannot put the button back. Only 5xx / timeout / network
   * failures leave the generation retryable.
   */
  const wrapUpCurrent = useCallback(
    async (taskId?: string) => {
      const sid = currentSessionIdRef.current;
      const rendered = renderedWrapUpRef.current;
      if (!sid || !rendered || rendered.sessionId !== sid) return;
      const target = rendered.target;
      if (taskId && taskId !== target.id) {
        setWrapUpNotice(sid, tg("ctx.session.wrapUpChanged"));
        return;
      }
      // Re-check the live ledger: the task must still be the exact pending
      // generation that was rendered.
      const live = bindWrapUpTask(tasksBySession[sid] ?? EMPTY_TASKS, target.id);
      if (!live || live.resumeCount !== target.resumeCount || live.name !== target.name) {
        setWrapUpNotice(sid, tg("ctx.session.wrapUpChanged"));
        return;
      }
      const key = wrapUpAcceptedKey(sid, target.id);
      const generation = target.resumeCount;
      if (acceptedWrapUpsRef.current[key] === generation) return;
      // Synchronous guard: a second click before the first render batch lands
      // (or a retry while the request is still open) must not send again.
      if (wrappingUpSessionsRef.current.has(sid)) return;

      // The captured target is the only thing this attempt may speak about,
      // and only while it is still current.
      const stillCurrent = (): boolean =>
        currentSessionIdRef.current === sid &&
        isWrapUpTargetCurrent(tasksBySessionRef.current[sid] ?? EMPTY_TASKS, target);

      wrappingUpSessionsRef.current.add(sid);
      setWrappingUpSessions(new Set(wrappingUpSessionsRef.current));
      setWrapUpNotice(sid, null);
      try {
        const result = await api.sessions.wrapUp(sid, target.name, target.id, generation);
        if (result.wrapped) {
          if (typeof result.task_id === "string" && result.task_id !== target.id) {
            if (stillCurrent()) setWrapUpNotice(sid, tg("ctx.session.wrapUpChanged"));
            return;
          }
          settleWrapUpGeneration(key, generation);
          if (stillCurrent()) setWrapUpNotice(sid, tg("ctx.session.wrapUpSent"), target);
          return;
        }
        // A typed 409 is the runtime closing this generation (already
        // completed / no pending task / not running). Retire it now: the SSE
        // snapshot may still say "pending", and it must not re-offer the
        // button for a generation that can never be delivered.
        settleWrapUpGeneration(key, generation);
        if (stillCurrent()) setWrapUpNotice(sid, tg("ctx.session.wrapUpChanged"));
      } catch (err) {
        // 5xx / timeout / network: delivery is unknown, the generation stays
        // open, and the button remains for a safe retry.
        if (stillCurrent()) setWrapUpNotice(sid, tg(wrapUpFailureNoticeKey(err)));
      } finally {
        wrappingUpSessionsRef.current.delete(sid);
        setWrappingUpSessions(new Set(wrappingUpSessionsRef.current));
      }
    },
    [settleWrapUpGeneration, setWrapUpNotice, tasksBySession],
  );

  const interruptSubagent = useCallback(async (childId: string): Promise<boolean> => {
    const sid = currentSession?.id;
    if (!sid || !childId) return false;
    try {
      const { interrupted } = await api.sessions.interrupt(sid, childId);
      if (!interrupted) setError(tg("ctx.session.interruptFailed"));
      return interrupted;
    } catch (err) {
      setError(err instanceof Error ? err.message : tg("ctx.session.interruptFailed"));
      return false;
    }
  }, [currentSession]);

  const interruptTool = useCallback(async (toolCallId: string) => {
    const sid = currentSession?.id;
    if (!sid || interruptingToolsRef.current.has(toolCallId)) return;
    interruptingToolsRef.current.add(toolCallId);
    setInterruptingToolIds((current) => new Set(current).add(toolCallId));
    try {
      const result = await api.sessions.interruptTool(sid, toolCallId);
      if (!result.interrupted) {
        if (result.reason === "already_finished") return;
        setError(
          result.reason === "not_cancellable"
            ? tg("ctx.session.toolNotCancellable")
            : result.reason === "timeout"
              ? tg("ctx.session.toolInterruptTimeout")
              : tg("ctx.session.interruptFailed"),
        );
        return;
      }
      // Persistence has completed before HTTP success. Close immediately if
      // SSE delivery is delayed; the authoritative END timestamp wins later.
      setMessagesBySession((current) => ({
        ...current,
        [sid]: (current[sid] ?? []).map((message) => {
          if (message.id !== toolCallId || !message.streaming) return message;
          return {
            ...message,
            streaming: false,
          };
        }),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : tg("ctx.session.interruptFailed"));
    } finally {
      interruptingToolsRef.current.delete(toolCallId);
      setInterruptingToolIds((current) => {
        const next = new Set(current);
        next.delete(toolCallId);
        return next;
      });
    }
  }, [currentSession]);

  const respondToInput = useCallback(
    async (requestId: string, answer: string) => {
      const sid = currentSession?.id;
      if (!sid || !requestId) return;
      // Optimistically move to submitting so the composer cannot submit twice,
      // but do not call it answered until the runtime confirms it.
      setMessagesBySession((current) => {
        const msgs = current[sid] ?? [];
        return {
          ...current,
          [sid]: msgs.map((m) =>
            m.kind === "ask_user" && m.askUser?.requestId === requestId
              ? { ...m, askUser: { ...m.askUser, answer, status: "submitting" } }
              : m,
          ),
        };
      });
      try {
        const result = await api.sessions.respondToInput(sid, { requestId, answer });
        setMessagesBySession((current) => {
          const msgs = current[sid] ?? [];
          return {
            ...current,
            [sid]: msgs.map((m) => {
              if (m.kind !== "ask_user" || m.askUser?.requestId !== requestId) return m;
              // SSE may already have delivered the authoritative terminal event.
              if (m.askUser.status === "answered" || m.askUser.status === "cancelled") return m;
              return result.status === "ok"
                ? { ...m, askUser: { ...m.askUser, answer, status: "answered" } }
                : {
                    ...m,
                    askUser: {
                      ...m.askUser,
                      answer: undefined,
                      status: "cancelled",
                      cancellationReason: "stale",
                    },
                  };
            }),
          };
        });
        if (result.status === "stale") setError(tg("chat.ask.expired"));
      } catch (err) {
        // Transport failures are not proof that the request expired. Restore
        // the picker only if no authoritative SSE terminal event arrived.
        setMessagesBySession((current) => {
          const msgs = current[sid] ?? [];
          return {
            ...current,
            [sid]: msgs.map((m) =>
              m.kind === "ask_user"
                && m.askUser?.requestId === requestId
                && m.askUser.status === "submitting"
                ? { ...m, askUser: { ...m.askUser, answer: undefined, status: "pending" } }
                : m,
            ),
          };
        });
        setError(err instanceof Error ? err.message : tg("ctx.session.sendFailed"));
      }
    },
    [currentSession],
  );

  /**
   * 精确清理已确认送达的错误：仅当 pending UUID 匹配且错误消息精确匹配时清理。
   * 不清理用户新输入产生的其他错误，不清理已被其他错误覆盖的状态。
   */
  const clearAcknowledgedError = useCallback((sessionId: string) => {
    const pending = getPending(sessionId);
    if (!pending || !pending.delivered) return;
    const errorKey = `${sessionId}:${pending.uuid}`;
    const recorded = pendingErrorsRef.current.get(errorKey);
    if (!recorded) return;
    // 仅当错误消息精确匹配时清理（防止清除新输入产生的其他错误）
    setError((prev) => (prev === recorded.message ? null : prev));
    pendingErrorsRef.current.delete(errorKey);
  }, []);

  const refreshMessages = useCallback(async () => {
    if (!currentSession || currentSessionIdRef.current !== currentSession.id) return;
    const sessionId = currentSession.id;
    const existing = historyRequestsRef.current.get(sessionId);
    // Repeated Retry clicks join the same manual read. A manual refresh may
    // supersede initial hydration, which had no user-initiated retry intent.
    if (existing?.kind === "manual" && existing.promise) return existing.promise;
    console.log(`[SessionContext] refreshMessages: ${sessionId}`);
    const owner = beginHistoryRequest(sessionId, "manual");
    const { seq } = owner;
    // The existing failure notice stays mounted (Retry busy) until this attempt
    // succeeds. Scoped to history — the run/action `error` is left alone.
    const work = (async () => {
      try {
        const { messages: nextMessages, trace: nextTrace, agents: nextAgents, tokenUsage: nextUsage } =
          await readFoldedHistory(sessionId, owner.controller.signal);
        // The user may have switched conversations while this was in flight;
        // a late response must not overwrite the now-active session's messages,
        // trace, agents or usage. A newer read of THIS session supersedes us too.
        if (currentSessionIdRef.current !== sessionId) return;
        if (!isLatestHistoryRequest(sessionId, seq)) return;

        setHistoryErrorBySession((current) => {
          if (!(sessionId in current)) return current;
          const next = { ...current };
          delete next[sessionId];
          return next;
        });
        if (nextUsage) setTokenUsage((current) =>
          current && current.total.total >= nextUsage.total.total ? current : nextUsage,
        );

        // 在 setMessagesBySession 外确认服务端消息 UUID
        const wasAcknowledged = acknowledgeIncomingUserMessages(sessionId, nextMessages);

        setMessagesBySession((current) => {
          const merged = mergeRehydratedMessages(current[sessionId] ?? [], nextMessages);
          return { ...current, [sessionId]: merged };
        });

        // 在 updater 外清理失败回填的草稿和错误状态
        if (wasAcknowledged) {
          clearAcknowledgedError(sessionId);
          if (clearRecoveryDraftIfAcknowledged(sessionId, draftStore.get(sessionId), attachmentStore.get(sessionId).length > 0)) {
            draftStore.set(sessionId, "");
            attachmentStore.delete(sessionId);
          }
        }
        if (nextTrace) {
          setTraceBySession((current) => {
            const live = current[sessionId];
            return live && (live.revision ?? -1) >= (nextTrace.revision ?? -1)
              ? current : { ...current, [sessionId]: nextTrace };
          });
        }
        if (nextAgents && nextAgents.length > 0) {
          setAgents((current) => current.length === 0 ? nextAgents : current);
          setAgentFilters((current) => {
            let changed = false;
            const next = { ...current };
            for (const agent of nextAgents) {
              if (!next[agent.name]) {
                changed = true;
                next[agent.name] = defaultAgentFilter(agent.name);
              }
            }
            return changed ? next : current;
          });
        }
        hydratedSessionsRef.current.add(sessionId);

        // Re-connect the SSE stream so live updates continue after the disk
        // history has refreshed the local cache.
        disconnectSession(sessionId);
        connectSession(sessionId);
      } catch (err) {
        // Same scoped, retryable state the initial hydration uses; cached/live
        // messages stay on screen. A superseded attempt stays silent so it cannot
        // re-flag a session a newer read already loaded successfully.
        if (!isLatestHistoryRequest(sessionId, seq)) return;
        const detail = err instanceof Error ? err.message : tg("ctx.session.refreshFailed");
        setHistoryErrorBySession((current) => ({
          ...current, [sessionId]: { detail, updateRequired: err instanceof HistoryPaginationUnavailableError },
        }));
      } finally {
        // Loading is owned per session, so this read always releases its own
        // pending record — even when the user has since switched away. The old
        // "still active AND still newest" guard belonged to a single global flag;
        // under per-session ownership it only stranded the abandoned session in a
        // permanently busy state. `finishHistoryRequest` keeps the newest request
        // for this session in charge if one has started since.
        finishHistoryRequest(sessionId, seq);
      }
    })();
    owner.promise = work;
    return work;
  }, [currentSession, disconnectSession, connectSession, beginHistoryRequest, isLatestHistoryRequest, finishHistoryRequest]);

  useEffect(() => {
    if (!currentSession?.id) {
      setAgents([]);
      setSubagents([]);
      return;
    }
    let cancelled = false;
    // Backstop fetch in case the SSE first-frame CUSTOM:session_state hasn't
    // arrived yet (e.g. tab restore while SSE is reconnecting). The same
    // payload arrives via SSE moments later and overwrites this wholesale.
    const started = snapshotEpoch.current;
    void api.sessions.state(currentSession.id).then((snap) => {
      if (!cancelled && started === snapshotEpoch.current && observeProgress(currentSession.id, snap)) {
        setAgents(snap.agents.map((agent) => ({
          ...agent,
          updatedAt: agent.updatedAt || new Date().toISOString(),
        })));
        setSubagents(snap.subagents ?? []);
      }
    }).catch(() => {
      if (!cancelled && started === snapshotEpoch.current) {
        setAgents([]);
        setSubagents([]);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentSession?.id]);

  // #79: seed the Graph of Trace once per session. Live updates thereafter
  // arrive incrementally via CUSTOM:trace_node (queue drain below), so no poll.
  const refreshTrace = useCallback(async (sessionId: string) => {
    try {
      const graph = await api.sessions.getTrace(sessionId);
      setTraceBySession((current) => {
        const live = current[sessionId];
        // SSE can advance while this request is in flight. Rolling back its
        // revision would make every following patch look like a missing delta.
        if (live && (live.revision ?? -1) > (graph.revision ?? -1)) return current;
        return { ...current, [sessionId]: graph };
      });
    } catch {
      // Non-fatal — the panel shows an empty graph until events arrive.
    }
  }, []);

  useEffect(() => {
    const sid = currentSession?.id;
    if (!sid) return;
    void refreshTrace(sid);
  }, [currentSession?.id, refreshTrace]);

  // Auto-connect SSE whenever the current session changes. Other connections
  // are kept open so background sessions continue receiving events.
  useEffect(() => {
    if (currentSessionId) {
      connectSession(currentSessionId);
    }
  }, [currentSessionId, connectSession]);

  // Drain the SSE event queue for the current session on every tick.
  useEffect(() => {
    if (!currentSessionId || !queueRef.current) {
      return;
    }
    const sid = currentSessionId;
    const queue = queueRef.current.get(sid) || [];
    if (queue.length === 0) {
      return;
    }
    // Atomically clear the queue so events added during processing are handled
    // in the next effect run.
    queueRef.current.set(sid, []);

    console.log(`[SessionContext] draining queue: sid=${sid}, events=${queue.length}`);

    // Process session title updates
    for (const event of queue) {
      if (event.type === "CUSTOM" && event.name === "session_title") {
        const newTitle = (event.value as { title: string })?.title;
        if (newTitle) {
          setSessions((current) =>
            current.map((s) =>
              s.id === sid ? { ...s, title: newTitle } : s,
            ),
          );
        }
        continue;
      }
    }

    // Flat task ledger: budgets, partial flags, and resumed edges drive the
    // expert-group summary and the "continue" affordance.
    const taskEvents = queue.filter(
      (event) => event.type === "CUSTOM" && event.name === "task_state",
    );
    if (taskEvents.length > 0) {
      setTasksBySession((current) => {
        let next = current[sid] ?? [];
        for (const event of taskEvents) next = applyTaskStateEdge(next, event.value);
        return { ...current, [sid]: next };
      });
    }

    // Process session-state events first so agents state is up to date
    // before any UI tied to spinner / agent list re-renders.
    for (const event of queue) {
      if (event.type === "CUSTOM" && event.name === "message_delivery" && (eventSessionId(event) ?? sid) === sid) {
        taskDelivery.uncertain(sid, event.value);
      }
      if (event.type === "CUSTOM" && event.name === "session_state") {
        if ((eventSessionId(event) ?? sid) !== sid) continue;
        // Authoritative live state from the sandbox. Replaces the agents list
        // wholesale on every occurrence — same payload arrives via SSE first
        // frame on reconnect and on every semantic transition thereafter.
        const value = (event.value ?? {}) as Record<string, unknown>;
        const stateSnapshot = normalizeSessionState(value);
        if (!observeProgress(sid, stateSnapshot)) continue;
        snapshotEpoch.current++;
        const agentsRaw = Array.isArray(value.agents) ? (value.agents as Array<Record<string, unknown>>) : [];
        const nextAgents = agentsRaw.map((agent) => ({
          name: String(agent.name ?? ""),
          status: String(agent.status ?? "idle"),
          task: String(agent.task ?? ""),
          updatedAt: typeof agent.updatedAt === "string" ? agent.updatedAt : new Date().toISOString(),
          alive: typeof agent.alive === "boolean" ? agent.alive : undefined,
          activeToolExecutions: Array.isArray(agent.activeToolExecutions)
            ? agent.activeToolExecutions.filter((id): id is string => typeof id === "string")
            : undefined,
          activeTools: Array.isArray(agent.activeTools)
            ? agent.activeTools as AgentStatus["activeTools"]
            : undefined,
        }));
        setAgents(nextAgents);
        setSubagents(stateSnapshot.subagents ?? []);
        const tsRaw = typeof value.lastActivityTs === "string" ? Date.parse(value.lastActivityTs) : NaN;
        const atMs = Number.isNaN(tsRaw) ? Date.now() : tsRaw;
        taskDelivery.state(sid, stateSnapshot.runState.active ? stateSnapshot.runState.runId : null,
          stateSnapshot.workState.active || stateSnapshot.runState.active);
        setRunActive({
          sessionId: sid,
          ...stateSnapshot.runState,
          atMs,
        });
        setWorkActive({
          active: stateSnapshot.workState.active,
          atMs,
        });
        // Cumulative real token usage rides on the same frame (optional).
        const usage = parseTokenUsageValue(value.tokenUsage);
        if (usage) setTokenUsage(usage);
        // Apply default filters for newly discovered agents:
        // - trace agent: hide messages and tools by default
        // - all agents: hide hooks by default
        setAgentFilters((current) => {
          let changed = false;
          const next = { ...current };
          for (const agent of nextAgents) {
            const existing = current[agent.name];
            if (!existing) {
              changed = true;
              next[agent.name] = defaultAgentFilter(agent.name);
            }
          }
          return changed ? next : current;
        });
        // 当 agent_runtime 进程重建（container restart / eviction）后，
        // 内存中的 SessionState 被 hydrate_from_fold 重置为 idle。
        // 向前端插入系统提示，避免用户误以为 agent 仍在运行。
        if (value.recovered === true) {
          setMessagesBySession((current) => {
            const msgs = current[sid] ?? [];
            const recoveredMsg: ChatMessage = {
              id: generateUUID(),
              role: "system",
              content: "⚠️ Session connection recovered. Agent states may have been reset due to a runtime restart.",
              createdAt: new Date().toISOString(),
              kind: "status",
            };
            return { ...current, [sid]: [...msgs, recoveredMsg] };
          });
        }
        continue;
      }
      if (event.type === "CUSTOM" && event.name === "subagent_state") {
        const child = normalizeSessionState({
          runState: { active: false, runId: null },
          agents: [],
          subagents: [event.value],
          lastActivityTs: "",
        }).subagents?.[0];
        if (child) {
          setSubagents((current) => {
            const index = current.findIndex((item) => item.id === child.id);
            if (index < 0) return [...current, child];
            const next = current.slice();
            next[index] = child;
            return next;
          });
        }
        continue;
      }
      // session_heartbeat carries only timestamps — no agents / run touch.
      // Currently no UI binds to last_activity_ts; placeholder for the future
      // "session has gone silent for N seconds" indicator.
      if (event.type === "CUSTOM" && event.name === "session_heartbeat") {
        continue;
      }
    }

    // #70: keep the Agents panel live between session_state snapshots by merging
    // standalone agent_status_update events. session_state (above) remains the
    // wholesale authority; this applies single-agent deltas on top so the panel
    // updates on the first run without a reload/reselect. The queue is already
    // scoped to the current session (queueRef.get(sid)), so background-session
    // events don't leak in here.
    setAgents((current) => {
      let nextAgents = current;
      const appended: AgentStatus[] = [];
      for (const event of queue) {
        if (event.type !== "agent_status_update") continue;
        const before = nextAgents;
        nextAgents = reduceAgentsForEvent(nextAgents, event);
        if (nextAgents.length > before.length) {
          appended.push(nextAgents[nextAgents.length - 1]!);
        }
      }
      if (appended.length > 0) {
        // Apply the same default filters session_state uses for newly seen
        // agents (trace: hide messages/tools; all: hide hooks).
        setAgentFilters((cur) => {
          let changed = false;
          const nf = { ...cur };
          for (const agent of appended) {
            if (!cur[agent.name]) {
              changed = true;
              nf[agent.name] = defaultAgentFilter(agent.name);
            }
          }
          return changed ? nf : cur;
        });
      }
      return nextAgents;
    });

    // #79: fold CUSTOM:trace_node events into the live Graph of Trace. The queue
    // is already scoped to the current session, so only this session's graph
    // updates. reduceTraceForEvent ignores non-trace events (same reference).
    setTraceBySession((current) => {
      const start = current[sid] ?? null;
      let graph: TraceGraph | null = start;
      let newActivity = false;
      for (const event of queue) {
        const next = reduceTraceForEvent(graph, event, sid);
        newActivity ||= isNewTraceActivity(graph, next, event);
        graph = next;
      }
      if (graph && graph !== start) {
        // The SSE stream now also seeds a current snapshot on reconnect. Only
        // new activity should raise a dot, not that initial authoritative seed.
        // trace and agents views are both part of the joint research page, so
        // neither should raise an unread badge when visible.
        if (newActivity && currentViewRef.current !== "trace" && currentViewRef.current !== "agents") {
          setTraceUnreadBySession((u) => (u[sid] ? u : { ...u, [sid]: true }));
        }
        return { ...current, [sid]: graph };
      }
      return current;
    });

    // Process all events through the message reducer. While we're at it, count
    // any newly-appended non-fatal system_message per session so the Agents-tab
    // red dot (issue #278) reflects hidden errors even though the message
    // stream folded them out. We diff by id so coalesced updates to an
    // existing bubble don't double-count.
    const hiddenAdds = new Map<string, number>();

    // 在 setMessagesBySession 外遍历 queue 确认真实 incoming user UUID
    const acknowledgedSessions = new Map<string, boolean>();
    for (const event of queue) {
      if (event.type === "TEXT_MESSAGE_START" || event.type === "TEXT_MESSAGE_CHUNK") {
        const msgId = (event as any).messageId;
        const role = (event as any).role;
        const eventSid = eventSessionId(event) ?? sid;
        if (msgId && typeof msgId === "string" && role === "user") {
          if (acknowledgePending(eventSid, msgId)) {
            acknowledgedSessions.set(eventSid, true);
          }
        }
      }
    }

    const foldRuleEnabled = messageFiltersRef.current.some(
      (r) => r.id === HIDE_NON_FATAL_AGENT_ERRORS && r.enabled,
    );

    // 在 updater 外预计算 hiddenAdds：仅当折叠开启且 queue 含 system_message 时，
    // 对受影响会话取当前快照、仅归并 system_message、按 id 差集计算新增隐藏数。
    if (foldRuleEnabled && queue.some((e) => e.type === "system_message")) {
      const affectedSessions = new Set([sid]);
      for (const event of queue) {
        const eventSid = eventSessionId(event);
        if (eventSid && eventSid !== sid) affectedSessions.add(eventSid);
      }

      for (const sessionId of affectedSessions) {
        const beforeSnapshot = messagesBySession[sessionId] ?? [];
        let afterSnapshot = [...beforeSnapshot];

        for (const event of queue) {
          if (event.type !== "system_message") continue;
          const eventSid = eventSessionId(event);
          if (eventSid && eventSid !== sessionId) continue;
          if (!eventSid && sessionId !== sid) continue;

          afterSnapshot = reduceMessagesForEvent(afterSnapshot, event);
        }

        const beforeIds = new Set(
          beforeSnapshot.filter(isNonFatalAgentErrorMessage).map((m) => m.id),
        );
        let added = 0;
        for (const m of afterSnapshot) {
          if (isNonFatalAgentErrorMessage(m) && !beforeIds.has(m.id)) {
            added += 1;
          }
        }
        if (added > 0) {
          hiddenAdds.set(sessionId, (hiddenAdds.get(sessionId) ?? 0) + added);
        }
      }
    }

    setMessagesBySession((current) => {
      let messages = current[sid] ?? [];

      for (const event of queue) {
        const eventSid = eventSessionId(event);
        if (eventSid && eventSid !== sid) {
          // Background session event — also update its message list.
          const before = current[eventSid] ?? [];
          const next = reduceMessagesForEvent(before, event);
          current = { ...current, [eventSid]: next };
          continue;
        }
        messages = reduceMessagesForEvent(messages, event);
        if (event.type === "CUSTOM" && event.name === "session_state") {
          const value = (event.value ?? {}) as Record<string, unknown>;
          const agentsRaw = Array.isArray(value.agents)
            ? value.agents as Array<Record<string, unknown>>
            : [];
          const at = typeof value.lastActivityTs === "string"
            ? value.lastActivityTs
            : new Date().toISOString();
          messages = reconcileActiveTools(messages, agentsRaw, at);
        }
      }

      return { ...current, [sid]: messages };
    });

    // 在 updater 外清理失败回填的草稿和错误状态
    for (const [sessionId] of acknowledgedSessions) {
      clearAcknowledgedError(sessionId);
      if (clearRecoveryDraftIfAcknowledged(sessionId, draftStore.get(sessionId), attachmentStore.get(sessionId).length > 0)) {
        draftStore.set(sessionId, "");
        attachmentStore.delete(sessionId);
      }
    }
    if (hiddenAdds.size > 0) {
      setHiddenErrorsBySession((cur) => {
        const next = { ...cur };
        for (const [sessionId, added] of hiddenAdds.entries()) {
          const prev = cur[sessionId] ?? { count: 0, seen: true };
          // Landing new hidden errors flips `seen` back to false so the dot
          // re-appears, except when the user is already on the research page
          // (trace or agents view) for this session—then mark as seen immediately.
          const isViewingResearch = sessionId === sid &&
            (currentViewRef.current === "trace" || currentViewRef.current === "agents");
          next[sessionId] = { count: prev.count + added, seen: isViewingResearch };
        }
        return next;
      });
    }
  }, [currentSessionId, tick, taskDelivery]);

  const setAgentFilter = useCallback(
    (agentName: string, hideMessages: boolean, hideTools: boolean, hideHooks?: boolean) => {
      setAgentFilters((current) => {
        const prev = current[agentName] ?? { hideMessages: false, hideTools: false, hideHooks: true };
        return {
          ...current,
          [agentName]: { hideMessages, hideTools, hideHooks: hideHooks ?? prev.hideHooks },
        };
      });
    },
    [],
  );

  // Issue #278 — toggle a filter rule and persist. Also marks any pending
  // hidden-error badge for the current session as seen when the "fold agent
  // errors" rule is disabled — the user has explicitly opted to see errors
  // inline again, so the "you have hidden errors" hint is no longer useful.
  const setMessageFilterEnabled = useCallback(
    (ruleId: string, enabled: boolean) => {
      setMessageFilters((current) => {
        let changed = false;
        const next = current.map((rule) => {
          if (rule.id !== ruleId || rule.enabled === enabled) return rule;
          changed = true;
          return { ...rule, enabled };
        });
        if (!changed) return current;
        persistMessageFilters(next);
        return next;
      });
      if (ruleId === HIDE_NON_FATAL_AGENT_ERRORS && !enabled && currentSessionId) {
        setHiddenErrorsBySession((cur) => {
          const entry = cur[currentSessionId];
          if (!entry || entry.seen) return cur;
          return { ...cur, [currentSessionId]: { ...entry, seen: true } };
        });
      }
    },
    [currentSessionId],
  );

  const currentTrace = useMemo(
    () => (currentSessionId ? (traceBySession[currentSessionId] ?? null) : null),
    [currentSessionId, traceBySession],
  );

  // #134 & #278 — trace and agents views form a unified research page. Entering
  // either view clears both the trace unread dot and the hidden-errors badge,
  // since the user can see both signals from either entry point.
  useEffect(() => {
    if ((currentView !== "trace" && currentView !== "agents") || !currentSessionId) return;
    setTraceUnreadBySession((u) => (u[currentSessionId] ? { ...u, [currentSessionId]: false } : u));
    setHiddenErrorsBySession((cur) => {
      const entry = cur[currentSessionId];
      if (!entry || entry.seen) return cur;
      return { ...cur, [currentSessionId]: { ...entry, seen: true } };
    });
  }, [currentView, currentSessionId]);

  const traceUnread = currentSessionId ? (traceUnreadBySession[currentSessionId] ?? false) : false;
  const hiddenErrorsEntry = currentSessionId ? hiddenErrorsBySession[currentSessionId] : undefined;
  const hiddenErrorsCount = hiddenErrorsEntry?.count ?? 0;
  const hiddenErrorsUnread = !!(hiddenErrorsEntry && hiddenErrorsEntry.count > 0 && !hiddenErrorsEntry.seen);
  // Per-session history failure, resolved for the active session only.
  const historyFailure = currentSessionId ? historyErrorBySession[currentSessionId] : undefined;
  const historyLoadError = historyFailure?.detail ?? null;
  const historyUpdateRequired = historyFailure?.updateRequired ?? false;
  // Busy only when the conversation on screen has a history read of its own
  // outstanding. A draft (or no selection) has nothing to load, so it reports
  // false no matter what is still in flight for a session in the background.
  const isRefreshingMessages = currentSessionId
    ? pendingHistoryBySession[currentSessionId] !== undefined
    : false;

  const researchProgress = isConnected && liveProgress?.id === currentSessionId && !historyLoadError && !isRefreshingMessages
    ? liveProgress?.progress : undefined;
  const tasks = currentSessionId ? (tasksBySession[currentSessionId] ?? EMPTY_TASKS) : EMPTY_TASKS;

  // One explicit deliver-now target for THIS session, or none. Requires an
  // open stream and a trusted (not mid-refresh) task snapshot; a disconnected
  // or abandoned session never keeps offering the previous target.
  const wrapUpTarget = useMemo(
    () => selectWrapUpTarget({
      sessionId: currentSessionId,
      isConnected,
      isRefreshing: isRefreshingMessages,
      tasks,
      agents,
      accepted: acceptedWrapUps,
    }),
    [currentSessionId, isConnected, isRefreshingMessages, tasks, agents, acceptedWrapUps],
  );

  // Pin exactly what this committed render offered. A click reads this ref, so
  // a target computed for an older session or generation cannot be submitted.
  useEffect(() => {
    renderedWrapUpRef.current = wrapUpTarget && currentSessionId
      ? { sessionId: currentSessionId, target: wrapUpTarget }
      : null;
  }, [currentSessionId, wrapUpTarget]);

  const wrapUpNotice = currentSessionId
    ? (wrapUpNoticeBySession[currentSessionId]?.message ?? null)
    : null;
  const isWrappingUp = currentSessionId ? wrappingUpSessions.has(currentSessionId) : false;

  const value = useMemo(
    () => ({
      sessions,
      sessionsListStatus,
      sessionsListError,
      currentSession,
      messages,
      historyLoadError,
      historyUpdateRequired,
      isLoading,
      isSending,
      isRefreshingMessages,
      isConnected,
      isDraft,
      error,
      agentDirError,
      currentView,
      agents,
      subagents,
      runActive,
      taskDelivery,
      researchProgress,
      workActive,
      tokenUsage,
      agentFilters,
      currentTrace,
      traceUnread,
      refreshTrace,
      selectSession,
      createSession,
      startDraftSession,
      updateSessionTitle,
      updateSessionThinking,
      updateSessionResources,
      deleteSession,
      sendPrompt,
      interruptCurrent,
      interruptSubagent,
      interruptTool,
      isInterrupting,
      interruptingToolIds,
      tasks,
      wrapUpTarget,
      wrapUpNotice,
      wrapUpCurrent,
      isWrappingUp,
      respondToInput,
      refreshSessions,
      refreshMessages,
      setCurrentView,
      setAgentFilter,
      messageFilters,
      setMessageFilterEnabled,
      hiddenErrorsCount,
      hiddenErrorsUnread,
    }),
    [
      sessions,
      sessionsListStatus,
      sessionsListError,
      currentSession,
      messages,
      historyLoadError,
      historyUpdateRequired,
      isLoading,
      isSending,
      isRefreshingMessages,
      isConnected,
      isDraft,
      error,
      agentDirError,
      currentView,
      agents,
      subagents,
      runActive,
      taskDelivery,
      researchProgress,
      workActive,
      tokenUsage,
      agentFilters,
      currentTrace,
      traceUnread,
      refreshTrace,
      selectSession,
      createSession,
      startDraftSession,
      updateSessionTitle,
      updateSessionThinking,
      updateSessionResources,
      deleteSession,
      sendPrompt,
      interruptCurrent,
      interruptSubagent,
      interruptTool,
      isInterrupting,
      interruptingToolIds,
      tasks,
      wrapUpTarget,
      wrapUpNotice,
      wrapUpCurrent,
      isWrappingUp,
      respondToInput,
      refreshSessions,
      refreshMessages,
      setCurrentView,
      setAgentFilter,
      messageFilters,
      setMessageFilterEnabled,
      hiddenErrorsCount,
      hiddenErrorsUnread,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSessions() {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error("useSessions must be used within SessionProvider");
  }
  return value;
}
