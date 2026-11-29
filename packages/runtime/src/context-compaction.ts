/**
 * Guard every Pi model request, including requests made inside one tool loop.
 * Pi 0.84 checks its compaction threshold only after agent_end and before a new
 * top-level prompt. At this boundary all tool results have been persisted, so
 * Pi's own compactor can rebuild a paired, durable session context safely.
 */
type Message = {
  role: string;
  timestamp?: number;
  stopReason?: string;
  usage?: { totalTokens?: number; input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
};

type SessionEntry = { id?: string; type: string; timestamp?: string };

type SessionProjection = {
  messages: Message[];
  entries: Array<{ sourceEntry: { id?: string; type: string }; messages: Message[] }>;
};

type PiContextSession = {
  model?: { contextWindow?: number; maxTokens?: number };
  settingsManager: { getCompactionSettings(): { enabled: boolean; reserveTokens: number } };
  sessionManager: {
    getBranch(): SessionEntry[];
    buildSessionProjection?(): SessionProjection;
  };
  agent: {
    state: { messages: Message[] };
    transformContext?: (messages: Message[], signal?: AbortSignal) => Promise<Message[]>;
    prepareNextTurnWithContext?: (
      turn: { context: { messages: Message[] } },
      signal?: AbortSignal,
    ) => Promise<{ context?: { messages: Message[]; [key: string]: unknown }; [key: string]: unknown } | undefined>;
  };
  _runAutoCompaction(reason: "threshold", willRetry: false): Promise<boolean>;
  _checkCompaction(message: { errorMessage?: string }, skipAbortedCheck?: boolean): Promise<boolean>;
  _getSummarizationRequestAuth(model: unknown): Promise<unknown>;
  abortCompaction(): void;
  subscribe(listener: (event: {
    type: string;
    reason?: string;
    aborted?: boolean;
    errorMessage?: string;
    result?: unknown;
  }) => void): () => void;
};

function calculateContextTokens(usage: NonNullable<Message["usage"]>): number {
  return usage.totalTokens || (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
}

/** Index of the last assistant usage Pi would trust, or -1. Mirrors compaction.js:68-105. */
function lastAssistantUsageIndex(messages: Message[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role === "assistant" &&
        message.stopReason !== "error" &&
        message.stopReason !== "aborted" &&
        message.usage &&
        calculateContextTokens(message.usage) > 0) {
      return i;
    }
  }
  return -1;
}

/**
 * Pi 1.7.0 trusts the last assistant usage only when the source entry that
 * produced it comes after the latest context-invalidating entry.
 * estimateProjectedContextTokens() maps the usage message back to its source
 * entry, finds the newest context_edit or compaction entry, and re-estimates
 * from messages when the usage is older (compaction.js:137-169). The decision
 * is entry order, not timestamps: a post-compaction message can carry an older
 * (or missing) timestamp and its usage is still valid.
 */
export function isLastUsageInvalidatedByEntryOrder(
  messages: Message[],
  projection: SessionProjection | undefined,
  branch: SessionEntry[],
): boolean {
  const usageIndex = lastAssistantUsageIndex(messages);
  if (usageIndex < 0) return false;
  let latestInvalidatingEntryIndex = -1;
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry?.type === "context_edit" || entry?.type === "compaction") {
      latestInvalidatingEntryIndex = i;
      break;
    }
  }
  // No context edit or compaction exists, so nothing can invalidate the usage.
  if (latestInvalidatingEntryIndex < 0) return false;
  // Without provenance we cannot prove the usage is post-compaction. Fall back
  // to the conservative full estimate instead of trusting a possibly stale one.
  if (!projection) return true;
  const usageMessage = messages[usageIndex];
  // Pi's sessionEntryToContextMessages() returns the stored message object for
  // message entries, so identity lookup matches the provenance lookup in
  // estimateProjectedContextTokens().
  const projectedUsageIndex = projection.messages.indexOf(usageMessage!);
  if (projectedUsageIndex < 0) return true;
  let projectedMessageIndex = 0;
  let usageEntryId: string | undefined;
  for (const entry of projection.entries) {
    const nextMessageIndex = projectedMessageIndex + entry.messages.length;
    if (projectedUsageIndex < nextMessageIndex) {
      usageEntryId = entry.sourceEntry.id;
      break;
    }
    projectedMessageIndex = nextMessageIndex;
  }
  const usageEntryIndex = usageEntryId ? branch.findIndex((entry) => entry.id === usageEntryId) : -1;
  return usageEntryIndex <= latestInvalidatingEntryIndex;
}

/**
 * Estimate request context the way Pi 1.7.0 does (compaction.js:110-135): trust
 * the last valid assistant usage and estimate only the messages after it.
 * `usageIsInvalidated` forces the conservative full-message fallback when the
 * usage predates a compaction/context edit (see
 * isLastUsageInvalidatedByEntryOrder).
 */
export function estimateRequestTokens(
  messages: Message[],
  estimateTokens: (message: Message) => number,
  usageIsInvalidated = false,
): number {
  const usageIndex = lastAssistantUsageIndex(messages);
  const usage = usageIndex >= 0 ? messages[usageIndex]?.usage : undefined;
  if (!usage || usageIsInvalidated) {
    return messages.reduce((sum, item) => sum + estimateTokens(item), 0);
  }
  return calculateContextTokens(usage) +
    messages.slice(usageIndex + 1).reduce((sum, item) => sum + estimateTokens(item), 0);
}

export function installContextCompactionGuard(
  session: unknown,
  estimateTokens: (message: Message) => number,
): void {
  const pi = session as PiContextSession;
  if (typeof pi.agent?.transformContext !== "function" ||
      typeof pi._runAutoCompaction !== "function" ||
      typeof pi._checkCompaction !== "function" ||
      typeof pi._getSummarizationRequestAuth !== "function" ||
      typeof pi.abortCompaction !== "function") {
    throw new Error("Installed Pi SDK lacks the model-request compaction boundary");
  }
  const previous = pi.agent.transformContext.bind(pi.agent);
  const previousSummaryAuth = pi._getSummarizationRequestAuth.bind(pi);
  let boundarySignal: AbortSignal | undefined;
  pi._getSummarizationRequestAuth = async (model) => {
    const auth = await previousSummaryAuth(model);
    // Pi creates its compaction AbortController only after this awaited auth
    // resolution. Stop during that gap must prevent a late summary request.
    if (boundarySignal?.aborted) throw new DOMException("Aborted", "AbortError");
    return auth;
  };
  const previousCheck = pi._checkCompaction.bind(pi);
  pi._checkCompaction = async (message, skipAbortedCheck) => {
    // Pi otherwise tries the same failed summary again in _handlePostAgentRun
    // after agent-core converts our boundary error into an assistant message.
    if (message.errorMessage?.startsWith("Context compaction failed:")) return false;
    return previousCheck(message, skipAbortedCheck);
  };
  const previousPrepare = pi.agent.prepareNextTurnWithContext?.bind(pi.agent);
  let needsContextRefresh = false;
  // The core loop owns a separate currentContext snapshot. After Pi rebuilds
  // state from the compaction entry, replace that snapshot at the next turn
  // edge. Later turns inherit it and keep their own context modifications.
  pi.agent.prepareNextTurnWithContext = async (turn, signal) => {
    const snapshot = await previousPrepare?.(turn, signal);
    if (!needsContextRefresh) return snapshot;
    needsContextRefresh = false;
    const context = snapshot?.context ?? turn.context;
    return { ...snapshot, context: { ...context, messages: pi.agent.state.messages.slice() } };
  };
  pi.agent.transformContext = async (messages, signal) => {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const settings = pi.settingsManager.getCompactionSettings();
    const model = pi.model;
    const window = model?.contextWindow ?? 0;
    if (!settings.enabled || window <= 0) return previous(messages, signal);
    // The reserve protects the model's output budget, but it must also leave
    // room for the request itself. Pi's native threshold is
    // contextTokens > contextWindow - settings.reserveTokens
    // (compaction.js:173-176). A reserve >= window makes that threshold <= 0
    // and used to hard-fail every request here. Because the default maxTokens
    // is 32,768 (pi-provider.ts:54), every window <= 32,768 hit that error
    // before its first model request. Cap the guard reserve at half the window:
    // compaction still runs, and at least half the window stays available for
    // input. Wider windows (64k+) keep their existing reserve.
    const requestedReserve = Math.max(settings.reserveTokens, model?.maxTokens ?? 0);
    const reserve = Math.min(requestedReserve, Math.max(1, Math.floor(window / 2)));

    const branch = pi.sessionManager.getBranch();
    // Only a compaction/context_edit can invalidate a usage. Building the full
    // projection is otherwise unnecessary on every request.
    const hasInvalidatingEntry = branch.some((entry) => entry.type === "compaction" || entry.type === "context_edit");
    const projection = hasInvalidatingEntry ? pi.sessionManager.buildSessionProjection?.() : undefined;
    // Pi 1.7.0 compacts at the turn boundary before this hook
    // (_compactBeforeNextAssistantResponse, agent-session.js:482-490, 599). Only
    // message/compaction entries describe conversational context; ignore other
    // custom entry types so they cannot mask the boundary compaction.
    const lastContextEntry = branch
      .slice()
      .reverse()
      .find((entry) => entry.type === "message" || entry.type === "compaction");
    const latest = pi.agent.state.messages;
    // Pi invalidates usage by entry order, not by timestamp
    // (compaction.js:137-169); a post-compaction usage can legitimately carry an
    // older timestamp. Only a usage whose source entry predates the latest
    // compaction/context edit falls back to the full message estimate.
    const usageIsInvalidated = isLastUsageInvalidatedByEntryOrder(latest, projection, branch);
    const estimated = estimateRequestTokens(latest, estimateTokens, usageIsInvalidated);
    if (estimated <= window - reserve) return previous(messages, signal);
    // If that boundary compaction is still the last context entry, this request
    // has already been compacted. A second _runAutoCompaction would hand
    // prepareCompaction() a branch ending in compaction, get undefined
    // (compaction.js:612-615), emit no compaction_end, and make the check below
    // report "no usable summary was produced". Release the request instead;
    // Pi's overflow recovery handles any provider-side budget mismatch.
    if (lastContextEntry?.type === "compaction") return previous(messages, signal);

    let outcome: { aborted?: boolean; errorMessage?: string; result?: unknown } | undefined;
    const unsubscribe = pi.subscribe((event) => {
      if (event.type === "compaction_end" && event.reason === "threshold") outcome = event;
    });
    const abort = () => pi.abortCompaction();
    signal?.addEventListener("abort", abort, { once: true });
    boundarySignal = signal;
    try {
      await pi._runAutoCompaction("threshold", false);
    } finally {
      boundarySignal = undefined;
      signal?.removeEventListener("abort", abort);
      unsubscribe();
    }
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (!outcome?.result || outcome.aborted || outcome.errorMessage) {
      // Pi reports summary failures on compaction_end but otherwise swallows
      // them. Raise the actual cause so the run terminates and cannot request
      // the same overfull context repeatedly.
      throw new Error(`Context compaction failed: ${outcome?.errorMessage ?? (outcome?.aborted ? "cancelled" : "no usable summary was produced")}`);
    }
    needsContextRefresh = true;
    const rebuilt = pi.agent.state.messages.slice();
    // The compaction just appended is the latest invalidating entry, so every
    // usage still present in the rebuilt context predates it. Force the full
    // estimate rather than trusting those pre-compaction usages.
    const after = estimateRequestTokens(rebuilt, estimateTokens, true);
    if (after > window - reserve) {
      throw new Error(`Context compaction failed: summary still exceeds the safe model-request budget (${after} > ${window - reserve} tokens).`);
    }
    return previous(rebuilt, signal);
  };
}
