import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
// TODO(dead-code): SessionEventEntry removed with pre-AG-UI polling protocol.
import { AgentStatus, SubagentStatus, ChatMessage, DomainResources, MessageFilterConfig, MessageFilterRule, Session, SessionResources, SessionTokenUsage, ThinkingLevel, TraceGraph, normalizeSessionState, normalizeWebSocketEvent } from "../contracts/backend";
import type { TaskRecord } from "@brainpilot/protocol";
import { ApiResponseError, api, type AgentDirErrorDetails } from "../utils/api";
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
  return {
    id: task.id,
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
  runActive: { active: boolean; atMs: number } | null;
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
  sendPrompt: (content: string, opts?: { providerId?: string; modelId?: string; domainResources?: DomainResources; resources?: SessionResources; thinkingLevel?: ThinkingLevel }) => Promise<{ ok: boolean; queued?: boolean; messageId?: string; sessionId?: string }>;
  interruptCurrent: () => Promise<void>;
  interruptSubagent: (childId: string) => Promise<boolean>;
  interruptTool: (toolCallId: string) => Promise<void>;
  isInterrupting: boolean;
  interruptingToolIds: ReadonlySet<string>;
  /** Flat task ledger for the current session (budgets, partial handoffs). */
  tasks: TaskRecord[];
  /** Ask the running expert(s) to hand back their best current result next step. */
  wrapUpCurrent: (taskId?: string) => Promise<void>;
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

export function SessionProvider({ children }: { children: ReactNode }) {
  const { isAuthReady } = useAuth();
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
  const wrappingUpRef = useRef(false);
  const [isWrappingUp, setIsWrappingUp] = useState(false);
  const [tasksBySession, setTasksBySession] = useState<Record<string, TaskRecord[]>>({});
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
  const [runActive, setRunActive] = useState<{ active: boolean; atMs: number } | null>(null);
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
    if (selected !== previous) cancelHistoryRequest(previous);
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
          draftStore.has(DRAFT_SESSION_ID) || attachmentStore.has(DRAFT_SESSION_ID),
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
  }, [isAuthReady, setCurrentSessionId]);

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
    if (hydratedSessionsRef.current.has(sessionId)) {
      return;
    }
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
        setMessagesBySession((current) => ({
          ...current,
          [sessionId]: mergeRehydratedMessages(current[sessionId] ?? [], nextMessages),
        }));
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
    setIsDraft(false);
    setCurrentSessionId(sessionId);
    saveLastSessionId(sessionId);
    setCurrentView("chat");
    setRunActive(null); // #99: drop the previous session's turn-active signal
    setWorkActive(null);
    setTokenUsage(null); // drop the previous session's token totals
    setAgentDirError(null);
    connectSession(sessionId);
  }, [connectSession]);

  // Open a fresh, unpersisted conversation. Idempotent: if a draft is already
  // open, this just keeps it. The real session is created on first send.
  const startDraftSession = useCallback(() => {
    setIsDraft(true);
    setCurrentSessionId(null);
    setCurrentView("chat");
    setAgentDirError(null);
  }, []);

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
  }, [disconnectSession]);

  const createSession = useCallback(
    async (title = "New research session", opts: { providerId?: string; modelId?: string; domainResources?: DomainResources; resources?: SessionResources; thinkingLevel?: ThinkingLevel } = {}) => {
      if (!currentSandbox || currentSandbox.status !== "running") {
        setError(tg("ctx.session.startSandbox"));
        return null;
      }

      setIsLoading(true);
      setError(null);
      setAgentDirError(null);
      try {
        const session = await api.sessions.create(title, opts);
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
    async (content: string, opts: { providerId?: string; modelId?: string; domainResources?: DomainResources; resources?: SessionResources; thinkingLevel?: ThinkingLevel } = {}) => {
      const trimmed = content.trim();
      let targetSessionId = currentSession?.id;
      console.log(`[SessionContext] sendPrompt: "${trimmed.slice(0, 40)}...", isConnected=${isConnected}, isDraft=${isDraft}`);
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
        const session = currentSession ?? (await createSession(deriveSessionTitle(trimmed), opts));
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

        const timestamp = new Date().toISOString();
        const uuid = generateUUID();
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
        console.log(`[SessionContext] posting message to ${session.id}`);
        const result = await api.sessions.postMessage(session.id, { content: trimmed, uuid, timestamp });
        if (!result.accepted) throw new Error(tg("ctx.session.sendFailed"));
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
        console.log(`[SessionContext] postMessage success`);
        return { ok: true, queued: result.queued === true, messageId: uuid, sessionId: session.id };
      } catch (err) {
        console.error(`[SessionContext] sendPrompt error:`, err);
        // AbortSignal.timeout() rejects with a TimeoutError (and a hard abort
        // with AbortError). Surface a clear, retryable message instead of the
        // raw DOMException text, and let `finally` release isSending so the
        // composer never stays stuck on "正在准备发送".
        const isTimeout =
          err instanceof DOMException &&
          (err.name === "TimeoutError" || err.name === "AbortError");
        const agentDir = agentDirFailure(err);
        setAgentDirError(agentDir);
        setError(
          agentDir
            ? null
            : isTimeout
              ? tg("ctx.session.sendTimeout")
              : err instanceof Error
                ? err.message
                : tg("ctx.session.sendFailed"),
        );
        return { ok: false, sessionId: targetSessionId };
      } finally {
        setIsSending(false);
      }
    },
    [createSession, currentSession, isConnected, isDraft, connectSession],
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
    [currentSession],
  );

  /**
   * Soft "先交付": ask the running expert(s) to return their best current
   * result on the next step. Unlike interruptCurrent this never aborts a turn;
   * the runtime emits the partial handoff through the normal task channel.
   */
  const wrapUpCurrent = useCallback(
    async (taskId?: string) => {
      const sid = currentSession?.id;
      if (!sid || wrappingUpRef.current) return;
      const ledger = tasksBySession[sid] ?? [];
      const targetTask = taskId
        ? ledger.find((task) => task.id === taskId)
        : [...ledger].reverse().find((task) => task.status === "pending");
      const targetAssigned = typeof targetTask?.assigned_to === "string"
        ? targetTask.assigned_to.trim()
        : "";
      const names = targetAssigned
        ? [targetAssigned]
        : agents
          .filter((agent) => agent.status === "running" && agent.name !== "trace" && agent.name !== "principal")
          .map((agent) => agent.name)
          .filter((name): name is string => typeof name === "string" && name.length > 0);
      // Never guess "principal" when a specialist task exists: the runtime only
      // wraps an agent that actually has a pending assignment.
      const targets = names.length > 0 ? names : ["principal"];
      try {
        wrappingUpRef.current = true;
        setIsWrappingUp(true);
        const results = await Promise.all(
          targets.map((name) => api.sessions.wrapUp(sid, name, taskId)),
        );
        if (results.every((result) => !result.wrapped)) {
          setError(tg("ctx.session.wrapUpUnavailable"));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : tg("ctx.session.wrapUpFailed"));
      } finally {
        wrappingUpRef.current = false;
        setIsWrappingUp(false);
      }
    },
    [agents, currentSession, tasksBySession],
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
        setMessagesBySession((current) => ({
          ...current,
          [sessionId]: mergeRehydratedMessages(current[sessionId] ?? [], nextMessages),
        }));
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
    void api.sessions.state(currentSession.id).then((snap) => {
      if (!cancelled) {
        setAgents(snap.agents.map((agent) => ({
          ...agent,
          updatedAt: agent.updatedAt || new Date().toISOString(),
        })));
        setSubagents(snap.subagents ?? []);
      }
    }).catch(() => {
      if (!cancelled) {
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
      if (event.type === "CUSTOM" && event.name === "session_state") {
        // Authoritative live state from the sandbox. Replaces the agents list
        // wholesale on every occurrence — same payload arrives via SSE first
        // frame on reconnect and on every semantic transition thereafter.
        const value = (event.value ?? {}) as Record<string, unknown>;
        const stateSnapshot = normalizeSessionState(value);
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
        setRunActive({
          active: stateSnapshot.runState.active,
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
        if (newActivity && currentViewRef.current !== "trace") {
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
    const foldRuleEnabled = messageFiltersRef.current.some(
      (r) => r.id === HIDE_NON_FATAL_AGENT_ERRORS && r.enabled,
    );
    setMessagesBySession((current) => {
      let messages = current[sid] ?? [];
      const countHiddenAdds = (from: ChatMessage[], to: ChatMessage[], sessionId: string) => {
        if (!foldRuleEnabled) return;
        const beforeIds = new Set(
          from.filter(isNonFatalAgentErrorMessage).map((m) => m.id),
        );
        let added = 0;
        for (const m of to) {
          if (!isNonFatalAgentErrorMessage(m)) continue;
          if (!beforeIds.has(m.id)) added += 1;
        }
        if (added > 0) {
          hiddenAdds.set(sessionId, (hiddenAdds.get(sessionId) ?? 0) + added);
        }
      };
      for (const event of queue) {
        const eventSid = eventSessionId(event);
        if (eventSid && eventSid !== sid) {
          // Background session event — also update its message list.
          const before = current[eventSid] ?? [];
          const next = reduceMessagesForEvent(before, event);
          countHiddenAdds(before, next, eventSid);
          current = { ...current, [eventSid]: next };
          messages = current[sid] ?? [];
          continue;
        }
        const before = messages;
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
        countHiddenAdds(before, messages, sid);
      }
      return { ...current, [sid]: messages };
    });
    if (hiddenAdds.size > 0) {
      setHiddenErrorsBySession((cur) => {
        const next = { ...cur };
        for (const [sessionId, added] of hiddenAdds.entries()) {
          const prev = cur[sessionId] ?? { count: 0, seen: true };
          // Landing new hidden errors flips `seen` back to false so the dot
          // re-appears even if the user cleared it earlier this session.
          next[sessionId] = { count: prev.count + added, seen: false };
        }
        return next;
      });
    }
  }, [currentSessionId, tick]);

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

  // #134 — opening the Trace view for a session marks its trace as seen, so the
  // tab dot clears. Keyed on (session, view) so it also clears when a trace
  // update arrives while already on the view (the drain guards that case too).
  useEffect(() => {
    if (currentView !== "trace" || !currentSessionId) return;
    setTraceUnreadBySession((u) => (u[currentSessionId] ? { ...u, [currentSessionId]: false } : u));
  }, [currentView, currentSessionId]);

  // Issue #278 — opening the Agents view marks any hidden-error badge for the
  // current session as seen. Mirrors the traceUnread clear above.
  useEffect(() => {
    if (currentView !== "agents" || !currentSessionId) return;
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

  const tasks = currentSessionId ? (tasksBySession[currentSessionId] ?? []) : [];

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
