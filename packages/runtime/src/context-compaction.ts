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

export type ContextCompactionFailureCode =
  | "CONTEXT_COMPACTION_NO_CUT_POINT"
  | "CONTEXT_COMPACTION_SUMMARY_FAILED"
  | "CONTEXT_COMPACTION_EMPTY_SUMMARY"
  | "CONTEXT_COMPACTION_BUDGET_EXCEEDED";

/**
 * Compaction failures carry a machine-readable code in the message so it
 * survives Pi's string-only error plumbing and reaches the AG-UI RUN_ERROR.
 * The detail stays human-readable; the UI replaces the headline with localized
 * copy and keeps this text under "details".
 */
export class ContextCompactionError extends Error {
  readonly code: ContextCompactionFailureCode;

  constructor(code: ContextCompactionFailureCode, detail: string) {
    super(`Context compaction failed: [${code}] ${detail}`);
    this.name = "ContextCompactionError";
    this.code = code;
  }
}

export function contextCompactionFailureCode(
  message: string | undefined,
): ContextCompactionFailureCode | undefined {
  return /\[(CONTEXT_COMPACTION_(?:NO_CUT_POINT|SUMMARY_FAILED|EMPTY_SUMMARY|BUDGET_EXCEEDED))\]/
    .exec(message ?? "")?.[1] as ContextCompactionFailureCode | undefined;
}

type SessionEntry = { id?: string; type: string; timestamp?: string };

type SessionProjection = {
  messages: Message[];
  entries: Array<{ sourceEntry: { id?: string; type: string }; messages: Message[] }>;
};

type PiContextSession = {
  model?: { contextWindow?: number; maxTokens?: number };
  settingsManager: { getCompactionSettings(): { enabled: boolean; reserveTokens: number; keepRecentTokens?: number } };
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
    if (message.errorMessage?.startsWith("Context compaction failed")) return false;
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
    // Pi's native threshold is contextTokens > contextWindow - reserveTokens
    // (compaction.js:173-176). The guard historically also reserved
    // model.maxTokens so output could not consume the request budget. Keep that
    // protection only while a cut point is still reachable: at the trigger,
    // non-system history must exceed keepRecent, and after compaction the
    // system prompt + retained history + summary must fit. Otherwise lower the
    // reserve to the largest feasible value instead of firing before Pi can
    // find anything to summarize (the 32K / 16K-default dead zone).
    const keepRecent = settings.keepRecentTokens ?? 0;
    const systemTokens = latest
      .filter((message) => message.role === "system")
      .reduce((sum, message) => sum + estimateTokens(message), 0);
    const summaryHeadroom = Math.min(4_096, Math.max(1, Math.floor(window * 0.125)));
    const requestedReserve = Math.max(settings.reserveTokens, model?.maxTokens ?? 0);
    const cutReserve = keepRecent > 0
      ? window - systemTokens - keepRecent - summaryHeadroom
      : Number.POSITIVE_INFINITY;
    const budgetReserve = keepRecent > 0
      ? Math.floor(window * 0.6) - keepRecent
      : Number.POSITIVE_INFINITY;
    const reserve = Math.max(
      1,
      Math.min(
        requestedReserve,
        Math.max(1, Math.floor(window / 2)),
        cutReserve,
        budgetReserve,
      ),
    );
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

    // A new user message after the latest compaction makes the branch end in
    // "message", so the check above misses it. Those post-compaction entries
    // are only the current user turn (retained messages belong to older branch
    // entries). The stale pre-compaction usage can still look over budget;
    // trust the rebuilt full estimate and release the request when it fits.
    // If it does not fit, fall through: Pi may still have a cut, and the
    // post-check below reports a budget overrun if compaction succeeds.
    const lastCompactionBranchIndex = branch.map((entry) => entry.type).lastIndexOf("compaction");
    if (lastCompactionBranchIndex >= 0) {
      const afterIds = new Set(
        branch.slice(lastCompactionBranchIndex + 1)
          .map((entry) => entry.id)
          .filter((id): id is string => Boolean(id)),
      );
      const afterMessages = projection?.entries
        .filter((entry) => entry.sourceEntry.id && afterIds.has(entry.sourceEntry.id))
        .flatMap((entry) => entry.messages) ?? [];
      if (afterMessages.length > 0
        && afterMessages.every((message) => message.role === "user" || message.role === "system")) {
        const after = estimateRequestTokens(latest, estimateTokens, true);
        if (after <= window - reserve) return previous(messages, signal);
      }
    }

    // Pi needs keepRecentTokens of non-system history to place a cut. System
    // messages participate in its accumulator but are never cut points, so a
    // large system prompt can make the trigger no-op. Detect that here and
    // report a distinct cause instead of asking Pi for a summary it cannot
    // build.
    if (keepRecent > 0) {
      const nonSystemTokens = estimated - systemTokens;
      if (nonSystemTokens <= keepRecent) {
        throw new ContextCompactionError(
          "CONTEXT_COMPACTION_NO_CUT_POINT",
          "the conversation is too short to summarize, but the request already exceeds the safe context budget "
            + `(only ${nonSystemTokens} recent tokens are available, ${keepRecent} must be kept)`,
        );
      }
    }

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
    if (outcome?.aborted) {
      throw new Error("Context compaction failed: cancelled");
    }
    if (outcome?.errorMessage) {
      // Pi reports summary failures on compaction_end but otherwise swallows
      // them. Raise the actual upstream cause so the run terminates and cannot
      // request the same overfull context repeatedly.
      const detail = outcome.errorMessage.replace(/^Auto-compaction failed:\s*/i, "");
      throw new ContextCompactionError(
        "CONTEXT_COMPACTION_SUMMARY_FAILED",
        `Summary request failed: ${detail}`,
      );
    }
    if (!outcome?.result) {
      // No event at all: prepareCompaction() returned undefined. This is the
      // 32K dead zone, not an upstream summary error.
      throw new ContextCompactionError(
        "CONTEXT_COMPACTION_NO_CUT_POINT",
        "the conversation is too short to summarize, but the request already exceeds the safe context budget "
          + "(no compaction event was produced)",
      );
    }
    const summary = (outcome.result as { summary?: unknown }).summary;
    if (typeof summary !== "string" || summary.trim() === "") {
      // A normal stop with empty text used to be accepted and written as a
      // checkpoint, silently dropping the conversation. Reject it explicitly.
      throw new ContextCompactionError(
        "CONTEXT_COMPACTION_EMPTY_SUMMARY",
        "Summary request returned an empty summary",
      );
    }
    needsContextRefresh = true;
    const rebuilt = pi.agent.state.messages.slice();
    // The compaction just appended is the latest invalidating entry, so every
    // usage still present in the rebuilt context predates it. Force the full
    // estimate rather than trusting those pre-compaction usages.
    const after = estimateRequestTokens(rebuilt, estimateTokens, true);
    if (after > window - reserve) {
      throw new ContextCompactionError(
        "CONTEXT_COMPACTION_BUDGET_EXCEEDED",
        `summary still exceeds the safe model-request budget (${after} > ${window - reserve} tokens)`,
      );
    }
    return previous(rebuilt, signal);
  };
}
