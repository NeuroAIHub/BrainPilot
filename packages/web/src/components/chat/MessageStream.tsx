import {AtlasCitationHistory,type CitationOwner} from "./AtlasCitationReturn";
import { MeasurementReceipt } from "./MeasurementReview";
import { AlertCircle, Check, ChevronDown, Copy } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChatMessage } from "../../contracts/backend";
import type { TaskRecord } from "@brainpilot/protocol";
import { buildRenderItems } from "../../contexts/messageGroups";
import { runtimeConfig } from "../../config";
import { useT } from "../../i18n/useT";
import { workspaceAgentName } from "./agentName";
import { TaskResultCard, taskCardKind } from "./TaskResultCard";
import { MarkdownMessage } from "./MarkdownMessage";
import type { WorkspaceFileTarget } from "./workspaceFileLink";
import { SystemMessageBubble } from "./SystemMessageBubble";
import { AskUserCard } from "./AskUserCard";
import { AutoRetryIndicator } from "./AutoRetryIndicator";
import { formatToolName, formatPayloadWithImageOmission } from "../../utils/toolDisplay";
import { deliveryToolLabelKey, formatTraceToolName } from "../session/traceLayout";
import { getActivityIcon, getToolIcon } from "../../utils/traceIcons";
import { getAgentIcon } from "../session/agentNetworkShared";
import { formatElapsed } from "../../utils/format";
import { getChatScroll, setChatScroll, resolveScrollTop } from "./chatScrollMemory";
import { findFailedPrompt } from "../../contexts/errorRecovery";
import {
  copyFailureMessageKey,
  copyTextToClipboard,
  type CopyFailureReason,
} from "../../utils/copyToClipboard";
import { buildTurnActivityGroups, pairToolResults } from "./turnActivityGroups";
import { TurnActivity } from "./TurnActivity";
import { localRetrievalOutcome } from "./toolOutcome";

// Exact built-ins only. An external server can expose an identically named
// command, so a namespaced call must always keep the server's identity.
const toolActions = new Map([
  ["dispatch_task", "network.tool.dispatch_task"],
  ["complete_task", "chat.action.submit"],
  ["submit_result", "chat.action.submit"],
  ["resume_task", "chat.action.resume"],
  ["cancel_task", "chat.action.cancel"],
  ["report_progress", "chat.action.progress"],
  ["ask_user", "chat.action.ask"],
  ["skill_search", "chat.action.skills"],
  ["search_papers_local", "chat.action.papers"],
  ["get_domain_knowledge_local", "chat.action.knowledge"],
  ["create_agent", "network.tool.create_agent"],
  ["destroy_agent", "network.tool.destroy_agent"],
  ["search_web", "network.tool.search_web"],
  ["fetch_url", "network.tool.fetch_url"],
  ["read_session_history", "network.tool.read_session_history"],
  ["run_in_background", "chat.action.background"],
  ["start_monitor", "chat.action.monitor"],
  ["stop_monitor", "chat.action.stopMonitor"],
  ["list_monitors", "chat.action.listMonitors"],
  ["spawn_subagent", "chat.action.delegate"],
  ["wait_subagent", "chat.action.wait"],
  ["cancel_subagent", "chat.action.stop"],
  ["get_subagent", "chat.action.inspect"],
  ["list_subagent_profiles", "chat.action.profiles"],
  ["submit_audit_report", "chat.action.report"],
]);

function toolAction(name: string | undefined, t: (key: string) => string): string {
  if (!name) return t("trace.tool.other");
  if (name.startsWith("mcp__")) return formatToolName(name);
  const action = toolActions.get(name);
  if (action) return t(action);
  if (Object.prototype.hasOwnProperty.call(Object.prototype, name.toLowerCase())) return formatToolName(name);
  // Reuse the Process vocabulary for file, shell and web operations.
  const label = formatTraceToolName(name, t);
  return label === t("trace.tool.other") ? formatToolName(name) : label;
}


type CopyFeedback =
  | { id: string; status: "success" }
  | { id: string; status: "error"; reason: CopyFailureReason };

interface MessageStreamProps {
  citationOwner?:CitationOwner;
  /** Already filtered / time-sliced by the host. */
  messages: ChatMessage[];
  /** Pin to bottom as new messages arrive (live chat). Default false. */
  autoScroll?: boolean;
  /**
   * #89 — session id used to remember scroll position/pinned intent across
   * tab switches (Chat is unmounted when Agents/Trace is active). When set, the
   * stream restores its prior position on mount instead of replaying a visible
   * top-to-bottom scroll. Omit in read-only contexts (demo replay).
   */
  scrollKey?: string;
  /** Legacy option retained for callers. No separate transcript toolbar. */
  showToolbarCount?: boolean;
  /** Show per-agent elapsed timers + total conversation time. Live chat only. */
  showTiming?: boolean;
  /**
   * #99: whole-turn timing (user input → all agents finished). When provided,
   * the activity row shows this authoritative turn duration instead of a per-message
   * span estimate. `running` drives a live ticking display.
   */
  turnTiming?: {
    running: boolean;
    elapsedMs: number | null;
    lastDurationMs: number | null;
    turnId: string | null;
    status: "running" | "completed" | "interrupted" | null;
  };
  className?: string;
  ariaLabel?: string;
  /** 修正6 — cancel a pending auto-retry. Omitted in read-only contexts. */
  onRetryCancel?: () => void;
  /** Recovery actions for a terminal provider/run failure. */
  onRetryMessage?: (prompt: string) => void;
  onEditMessage?: (prompt: string) => void;
  onChangeModel?: (prompt?: string) => void;
  onOpenProviderSettings?: () => void;
  onNewChat?: (prompt?: string) => void;
  recoveryBusy?: boolean;
  /**
   * Names of agents whose run is currently active (RUN_STARTED..RUN_FINISHED).
   * Keeps a folded activity block "in progress" across ReAct rounds even when
   * no single step is momentarily streaming. Omitted in read-only contexts
   * (demo replay), where messages are already terminal.
   */
  runningAgents?: ReadonlySet<string>;
  /** Flat task ledger (budgets / partial flags) for the expert-group summary. */
  tasks?: TaskRecord[];
  /** Live session id, used by the result card's continue action. */
  sessionId?: string;
  /**
   * #219 — fold non-PI (specialist) agent activity into collapsible per-run
   * groups so the Principal narrative reads cleanly by default. Off by default
   * so demo replay keeps its flat, curated presentation.
   */
  groupExpertActivity?: boolean;
  workspaceFileSessionId?: string;
  /** Open a workspace path referenced by an assistant Markdown link. */
  onOpenWorkspaceFile?: (target: WorkspaceFileTarget) => void;
}

// Whether this message participates in same-agent avatar merging. User
// prompts, errors, hooks and status notes always stand on their own; only
// assistant/system text rows fold under a shared avatar.
function isMergeable(message: ChatMessage): boolean {
  if (message.role === "user" || message.partial || (message.kind && message.kind !== "text")) return false;
  return true;
}

function mergeName(message: ChatMessage): string {
  return message.agent || (message.role === "system" ? "system" : "principal");
}


/**
 * Presentational chat message stack — message bubbles, agent rows, hook notes,
 * and folded reasoning/tool "activity" blocks. Extracted from PromptComposer so
 * the live chat and the demo replay render identically. Owns its own copy state
 * so callers don't have to thread clipboard logic.
 */
function MessageStreamImpl({
  messages,
  autoScroll = false,
  scrollKey,
  showTiming = false,
  turnTiming,
  className,
  ariaLabel,
  onRetryCancel,
  onRetryMessage,
  onEditMessage,
  onChangeModel,
  onOpenProviderSettings,
  onNewChat,
  recoveryBusy = false,
  runningAgents,
  tasks,
  groupExpertActivity = false,
  sessionId,
  citationOwner,
  workspaceFileSessionId,
  onOpenWorkspaceFile,
}: MessageStreamProps) {
  const t = useT();
  const language = t("languageCode") === "en-US" ? "en-US" : "zh-CN";
  // #329 — success or error feedback for Copy; never claim success on failure.
  const [copyFeedback, setCopyFeedback] = useState<CopyFeedback | null>(null);
  const copyFeedbackTimerRef = useRef<number | null>(null);
  const stackRef = useRef<HTMLDivElement | null>(null);
  const isPinnedRef = useRef(true);

  const renderItems = useMemo(
    () => buildRenderItems(pairToolResults(messages), runningAgents, groupExpertActivity),
    [messages, runningAgents, groupExpertActivity],
  );

  const { rows: turnItems, byGroup: resultTasksByGroup } = useMemo(
    () => buildTurnActivityGroups(renderItems, tasks),
    [renderItems, tasks],
  );

  const turnElapsed = showTiming && turnTiming && turnTiming.elapsedMs !== null
    ? t(
        turnTiming.running
          ? "chat.turnTimeRunning"
          : turnTiming.status === "interrupted"
            ? "chat.turnTimeInterrupted"
            : "chat.totalTime",
        { time: formatElapsed(turnTiming.elapsedMs) },
      )
    : undefined;

  // Avatar merging: a mergeable assistant/system row whose immediately
  // preceding render item is a mergeable single from the same agent hides its
  // repeated avatar + name. Activity blocks, user prompts, errors and hooks
  // all break the run.
  const continuationIds = useMemo(() => {
    const set = new Set<string>();
    const walk = (items: typeof renderItems | typeof turnItems) => {
      let prevName: string | null = null;
      for (const item of items) {
        if (item.type === "single" && isMergeable(item.message)) {
          const name = mergeName(item.message);
          if (prevName === name) {
            set.add(item.message.id);
          }
          prevName = name;
        } else if (item.type === "expertGroup" || item.type === "turnActivity") {
          // A group is its own merge scope: the first row inside always shows
          // its avatar, and the group boundary breaks the outer run.
          walk(item.items);
          prevName = null;
        } else {
          prevName = null;
        }
      }
    };
    walk(turnItems);
    return set;
  }, [turnItems]);

  // Last assistant/system message that is still streaming — gets the live
  // left-to-right highlight sweep.
  const liveStreamingId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.streaming && m.role !== "user") return m.id;
    }
    return null;
  }, [messages]);

  // #99: per-message timer is shown ONLY on the live streaming message — it is a
  // live "this run has been going for Ns" indicator, never attached to a
  // completed message or a user bubble (which previously drifted with wall-clock
  // age). The authoritative whole-turn duration appears in the activity row.
  const anyStreaming = liveStreamingId !== null;
  const [, setNow] = useState(0);
  useEffect(() => {
    if (!showTiming || !anyStreaming) return;
    const id = window.setInterval(() => setNow((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [showTiming, anyStreaming]);

  const elapsedLabel = (message: ChatMessage): string | null => {
    if (!showTiming) return null;
    // Only the currently-streaming message carries a live timer.
    if (message.id !== liveStreamingId) return null;
    const startMs = message.createdAt ? Date.parse(message.createdAt) : NaN;
    if (Number.isNaN(startMs)) return null;
    return formatElapsed(Date.now() - startMs);
  };

  // #89 — restore scroll position on (re)mount BEFORE the browser paints, so
  // returning to Chat from another tab lands at the right place with no visible
  // top-to-bottom replay. Reads the per-session memory: pinned/fresh → bottom,
  // otherwise the saved history position. A double rAF re-applies after async
  // layout (Markdown, images) settles, in case scrollHeight grew post-mount.
  useLayoutEffect(() => {
    const node = stackRef.current;
    if (!node) return;
    const mem = getChatScroll(scrollKey);
    isPinnedRef.current = mem ? mem.pinned : true;
    const apply = () => {
      const n = stackRef.current;
      if (!n) return;
      // #133 — force an instant jump for the restore. The container CSS no
      // longer sets `scroll-behavior: smooth`, but pin it locally too so a
      // future global rule (or an inherited one) can never turn this restore
      // into a visible top-to-bottom replay through the history.
      n.style.scrollBehavior = "auto";
      n.scrollTop = resolveScrollTop(mem, n.scrollHeight);
    };
    apply();
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      apply();
      raf2 = window.requestAnimationFrame(apply);
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
    // Mount-only restore; live append is handled by the autoScroll effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollKey]);

  useEffect(() => {
    if (!autoScroll) {
      return;
    }
    const node = stackRef.current;
    if (!node || !isPinnedRef.current) {
      return;
    }
    // #133 — pinned-bottom live append also jumps instantly (no smooth replay).
    node.style.scrollBehavior = "auto";
    node.scrollTop = node.scrollHeight;
  }, [messages, autoScroll]);

  const handleScroll = () => {
    const node = stackRef.current;
    if (!node) {
      return;
    }
    const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
    isPinnedRef.current = distanceFromBottom < 24;
    // #89 — persist intent so a tab switch (which unmounts Chat) can restore it.
    setChatScroll(scrollKey, { scrollTop: node.scrollTop, pinned: isPinnedRef.current });
  };

  const clearCopyFeedbackTimer = () => {
    if (copyFeedbackTimerRef.current !== null) {
      window.clearTimeout(copyFeedbackTimerRef.current);
      copyFeedbackTimerRef.current = null;
    }
  };

  useEffect(() => () => clearCopyFeedbackTimer(), []);

  const scheduleCopyFeedbackClear = (id: string, ms: number) => {
    clearCopyFeedbackTimer();
    copyFeedbackTimerRef.current = window.setTimeout(() => {
      setCopyFeedback((current) => (current?.id === id ? null : current));
      copyFeedbackTimerRef.current = null;
    }, ms);
  };

  const handleCopy = async (id: string, text: string) => {
    const result = await copyTextToClipboard(text);
    if (result.ok) {
      setCopyFeedback({ id, status: "success" });
      scheduleCopyFeedbackClear(id, 2000);
      return;
    }
    setCopyFeedback({ id, status: "error", reason: result.reason });
    scheduleCopyFeedbackClear(id, 3000);
  };

  const copyAnnounce =
    copyFeedback?.status === "success"
      ? t("chat.copied")
      : copyFeedback?.status === "error"
        ? t(copyFailureMessageKey(copyFeedback.reason))
        : "";

  const copyButtonFor = (message: ChatMessage) => {
    const fb = copyFeedback?.id === message.id ? copyFeedback : null;
    const isCopied = fb?.status === "success";
    const isError = fb?.status === "error";
    const label = isCopied
      ? t("chat.copied")
      : isError
        ? t(copyFailureMessageKey(fb.reason))
        : t("chat.aria.copyMessage");
    return (
      <button
        className={`message-card__copy${isCopied ? " is-copied" : ""}${isError ? " is-error" : ""}`}
        onClick={(event) => {
          event.stopPropagation();
          void handleCopy(message.id, message.content || "");
        }}
        title={
          isCopied
            ? t("chat.copied")
            : isError
              ? t(copyFailureMessageKey(fb.reason))
              : t("chat.copy")
        }
        aria-label={label}
        type="button"
      >
        {isCopied ? <Check size={12} /> : isError ? <AlertCircle size={12} /> : <Copy size={12} />}
      </button>
    );
  };

  // Circular agent icon. Uses getAgentIcon so chat and the Agents view agree on
  // each identity; principal uses the info accent, experts the success accent. When
  // `ghost` is set (a continuation row) the avatar is rendered as an invisible
  // placeholder so the body stays aligned but the monogram isn't repeated.
  const renderAvatar = (agent: string | undefined, isExpert: boolean, ghost = false) => {
    const name = agent || "principal";
    const Icon = getAgentIcon(name);
    if (ghost) {
      return <div className="message-avatar message-avatar--ghost" aria-hidden="true" />;
    }
    return (
      <div
        className={`message-avatar ${isExpert ? "message-avatar--expert" : ""}`}
        aria-hidden="true"
        title={name}
      >
        <Icon size={14} aria-hidden="true" />
      </div>
    );
  };

  // A standalone message: user prompts (right-aligned bubble), every assistant
  // text reply from Principal or Expert agents (borderless row with avatar +
  // name), errors, and hook diagnostics. Only reasoning and tool calls/results
  // fold into activity blocks via buildRenderItems().
  const renderSingle = (message: ChatMessage, isContinuation = false) => {
    // 修正6 — new-UI kinds render via their dedicated components.
    if (message.kind === "system_message" && message.systemMessage) {
      const failedPrompt = message.systemMessage.terminal
        ? findFailedPrompt(messages, message.id)
        : undefined;
      return (
        <SystemMessageBubble
          key={message.id}
          view={message.systemMessage}
          failedPrompt={failedPrompt}
          busy={recoveryBusy}
          onRetry={onRetryMessage}
          onEdit={onEditMessage}
          onChangeModel={onChangeModel}
          onOpenProviderSettings={onOpenProviderSettings}
          onNewChat={onNewChat}
        />
      );
    }
    if (message.kind === "ask_user" && message.askUser) {
      // #272: the stream card is a record only; answering happens in the
      // composer takeover (AskUserComposer). See AskUserCard.
      return <AskUserCard key={message.id} view={message.askUser} />;
    }
    if (message.kind === "auto_retry" && message.autoRetry) {
      return (
        <AutoRetryIndicator
          key={message.id}
          view={message.autoRetry}
          onCancel={() => onRetryCancel?.()}
        />
      );
    }

    if (message.kind === "hook") {
      const levelIcon =
        message.hookLevel === "error" ? "❌" :
        message.hookLevel === "warning" ? "⚠️" :
        message.hookLevel === "debug" ? "·" :
        "🪝";
      return (
        <div
          className={`message-hook message-hook--${message.hookLevel ?? "info"}`}
          key={message.id}
        >
          <details>
            <summary>
              <span className="message-hook__label">
                {levelIcon} hook · {message.hookFamily ?? "?"} · {message.hookPhase ?? "?"}
                {message.agent ? ` · ${message.agent}` : ""}
              </span>
              <span className="message-hook__text">{message.content}</span>
            </summary>
            {message.hookData && Object.keys(message.hookData).length > 0 ? (
              <pre>{JSON.stringify(message.hookData, null, 2)}</pre>
            ) : null}
          </details>
        </div>
      );
    }

    if (message.kind === "progress") {
      const stepLabel = message.progressStep !== undefined
        ? message.progressMax !== undefined
          ? t("chat.expertGroup.progressStep", { step: message.progressStep, max: message.progressMax })
          : t("chat.expertGroup.progressStepNoMax", { step: message.progressStep })
        : "";
      return (
        <div className="message-row message-row--progress" key={message.id} role="note">
          <span className="message-row__progress-dot" aria-hidden="true" />
          {message.agent ? <span className="message-row__progress-agent">{workspaceAgentName(message.agent, t)}</span> : null}
          {stepLabel ? <span className="message-row__progress-step">{stepLabel}</span> : null}
          <span className="message-row__progress-text">{message.content}</span>
        </div>
      );
    }

    if (message.role === "user") {
      return (
        <div className="message-row message-row--user" key={message.id}>
            <AtlasCitationHistory owner={citationOwner} sessionId={sessionId} message={message} zh={language==="zh-CN"}>
            <MeasurementReceipt sessionId={sessionId} id={message.id} text={message.content}
              fallback={message.streaming ? t("chat.generating") : ""}/>
            </AtlasCitationHistory>
          <div className="message-row__user-actions">{copyButtonFor(message)}</div>
        </div>
      );
    }

    const isExpert = message.role === "assistant" && !!message.agent && message.agent !== "principal";
    const displayName = message.agent
      ? workspaceAgentName(message.agent, t)
      : (message.role === "system" ? "system" : workspaceAgentName("principal", t));
    const isLive = message.id === liveStreamingId;
    const timing = elapsedLabel(message);
    const hasContent = !!message.content.trim();
    const displayContent = hasContent ? message.content : (message.streaming ? t("chat.streamingPending") : "");
    const content = (
      <div className={`message-row__content ${message.streaming && !hasContent ? "message-row__content--pending" : ""}`}>
        {message.kind === "error" ? (
          <p className="message-card__content--plain message-row__error">{displayContent}</p>
        ) : (
          <MarkdownMessage
            cloudSandbox={!runtimeConfig.localMode}
            content={displayContent}
            sandboxLocalLabel={t("chat.link.sandboxLocal")}
            workspaceFileSessionId={workspaceFileSessionId}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
            streaming={message.role === "assistant" && !!message.streaming}
            showWorkspacePlots={
              message.role === "assistant"
              && !message.streaming
              && !!sessionId
              && sessionId === workspaceFileSessionId
              && !!onOpenWorkspaceFile
            }
          />
        )}
        {message.streaming && message.kind !== "error" ? (
          <span className="message-row__streaming-cursor" aria-hidden="true" />
        ) : null}
      </div>
    );
    return (
      <div
        className={`message-row message-row--${message.role} ${isExpert ? "message-row--expert" : ""} ${isContinuation ? "message-row--continuation" : ""} ${isLive ? "message-row--live" : ""}`}
        key={message.id}
      >
        {renderAvatar(displayName, isExpert, isContinuation)}
        <div className="message-row__body">
          {isContinuation ? copyButtonFor(message) : (
            <div className="message-row__head">
              <span className={`message-row__name ${isExpert ? "message-row__name--expert" : ""}`}>
                {displayName}
              </span>
              {message.partial ? <span className="message-row__partial">{t("chat.errorRecovery.partial")}</span> : null}
              {timing ? <span className="message-row__timer">· {timing}</span> : null}
              {message.streaming ? <span className="message-row__streaming">{t("chat.streaming")}</span> : null}
              {copyButtonFor(message)}
            </div>
          )}
          {content}
        </div>
      </div>
    );
  };

  // One folded step inside an activity block (reasoning, tool call/result, or
  // intermediate assistant text).
  const renderActivityStep = (step: ChatMessage) => {
    const isExpert = !!step.agent && step.agent !== "principal";
    if (step.kind === "tool") {
      // #84: render a friendly tool name (mcp__server__tool → server · tool) and
      // un-escaped payloads. The raw name stays in `title` for debugging/copy.
      const friendly = toolAction(step.toolName, t);
      const ToolIcon = getToolIcon(step.toolName);
      // Local retrieval tools get a plain-language state instead of a bare
      // "completed" badge: the researcher needs to know whether the library is
      // missing, the query matched nothing, or the call failed.
      const local = localRetrievalOutcome(step, language);
      const obstacle = local && ["not-ready", "no-match", "failed", "empty"].includes(local.state)
        ? local
        : null;
      // Show the plain-language explanation for every local-retrieval state, so
      // an expanded row is never just a raw-record toggle.
      const explanation = local;
      const lifecycle = local
        ? local.short
        : step.streaming
          ? t("chat.turnActivity.processing")
          : step.toolStatus === "failed" || step.toolStatus === "interrupted"
            ? t(`chat.toolStatus.${step.toolStatus}`)
            : "";
      const input = formatPayloadWithImageOmission(step.toolInput, t("chat.imageOmitted"));
      const result = formatPayloadWithImageOmission(step.toolResult, t("chat.imageOmitted"));
      // Raw identifiers and payloads are evidence, not the first thing a
      // researcher should read, so they live one level deeper.
      const rawId = step.toolName && friendly !== step.toolName ? step.toolName : null;
      const hasTechnical = Boolean(rawId || input || result);
      return (
        <div className={`activity-step${local ? " activity-step--local" : ""}`} key={step.id}>
          <details>
            <summary title={deliveryToolLabelKey(step.toolName) ? friendly : step.toolName || undefined}>
              <ChevronDown size={14} className="activity-summary__chevron" aria-hidden="true" />
              <ToolIcon size={14} className="activity-step__icon" aria-hidden="true" />
              <span className="activity-step__name">{friendly}</span>
              {lifecycle && (
                <span className={`turn-activity__badge${obstacle ? " activity-step__state--obstacle" : ""}`}>
                  {lifecycle}
                </span>
              )}
            </summary>
            {explanation && (
              <div className={`activity-step__outcome activity-step__outcome--${explanation.state}`} role="note">
                <p className="activity-step__impact">{explanation.impact}</p>
                {explanation.next ? <p className="activity-step__next">{explanation.next}</p> : null}
              </div>
            )}
            {hasTechnical && (
              <details className="activity-step__technical">
                <summary>{t("chat.system.details")}</summary>
                <div className="activity-step__technical-body">
                  {rawId ? <code className="turn-activity__tool-id">{step.toolName}</code> : null}
                  {input ? (
                    <div className="activity-step__io">
                      <span className="activity-step__io-label">{t("chat.toolArgs")}</span>
                      <pre>{input}</pre>
                    </div>
                  ) : null}
                  {result ? (
                    <div className="activity-step__io">
                      <span className="activity-step__io-label">{t("chat.toolResult")}</span>
                      <pre>{result}</pre>
                    </div>
                  ) : null}
                </div>
              </details>
            )}
          </details>
        </div>
      );
    }
    if (step.kind === "thinking") {
      return (
        <div className="activity-step" key={step.id}>
          <p className="message-card__content--plain">{step.reasoning || step.content}</p>
        </div>
      );
    }
    return (
      <div className="activity-step" key={step.id}>
        {isExpert ? <span className="message-card__agent-badge">{workspaceAgentName(step.agent, t)}</span> : null}
        <MarkdownMessage
          cloudSandbox={!runtimeConfig.localMode}
          content={step.content || (step.streaming ? t("chat.streamingPending") : "")}
          sandboxLocalLabel={t("chat.link.sandboxLocal")}
          workspaceFileSessionId={workspaceFileSessionId}
          onOpenWorkspaceFile={onOpenWorkspaceFile}
        />
      </div>
    );
  };

  // Collapsed by default; while streaming the summary shows a live one-line
  // preview of the latest step instead of a step count.
  const activitySubtitle = (steps: ChatMessage[], streaming: boolean) => {
    if (!streaming) return t("chat.thinkingSteps", { count: steps.length });
    const last = steps[steps.length - 1];
    if (last?.kind === "tool") return toolAction(last.toolName, t);
    const text = (last?.reasoning || last?.content || "").trim();
    if (text) return text.length > 80 ? `${text.slice(0, 80)}…` : text;
    return t("chat.thinking");
  };

  // A folded reasoning/tool activity block. Extracted so it renders identically
  // at the top level and nested inside an expert group (#219).
  const renderActivityBlock = (id: string, steps: ChatMessage[], streaming: boolean) => {
    // Tool summaries are disclosures already. Do not hide them behind
    // another generic "Thinking · 1 step" header.
    if (steps.every((step) => step.kind === "tool")) {
      return <div className="turn-activity__tools" key={id}>{steps.map(renderActivityStep)}</div>;
    }
    const ActivityIcon = getActivityIcon(steps);
    return (
    <div className="activity-block" key={id}>
      <details>
        <summary className="activity-summary" title={t("chat.aria.expandThinking")}>
          {streaming ? <span className="activity-summary__dot" /> : null}
          <ChevronDown size={14} className="activity-summary__chevron" aria-hidden="true" />
          <ActivityIcon size={14} className="activity-summary__icon" aria-hidden="true" />
          <span className="activity-summary__subtitle">{activitySubtitle(steps, streaming)}</span>
        </summary>
        <div className="activity-steps">{steps.map(renderActivityStep)}</div>
      </details>
    </div>
    );
  };

  // Render one top-level or nested render item (single row or activity block).
  // expertGroup is handled by renderExpertGroup, not here.
  const renderItem = (item: (typeof renderItems)[number]) => {
    if (item.type === "single") {
      return renderSingle(item.message, continuationIds.has(item.message.id));
    }
    if (item.type === "activity") {
      return renderActivityBlock(item.id, item.steps, item.streaming);
    }
    if (item.type === "expertGroup") {
      return renderExpertGroup(item);
    }
    return null;
  };

  // Pending actions sit immediately behind the turn summary. Read-only
  // handoffs stay with their owner, above its optional raw tool details.
  const renderExpertGroup = (item: Extract<(typeof renderItems)[number], { type: "expertGroup" }>) => {
    const GroupIcon = getAgentIcon(item.agents[0]);
    const owned = resultTasksByGroup.get(item.id) ?? [];
    const history = owned.filter((task) => ["final", "resumed"].includes(taskCardKind(task)));
    const failed = item.items.some((it) => it.type === "activity" &&
      it.steps.some((step) => step.toolStatus === "failed" || step.toolStatus === "interrupted"));
    const name = workspaceAgentName(item.agents[0], t);
    const summaryWithState = item.agents[0] === "principal"
      ? t("chat.turnActivity.principalSteps", { agent: name })
      : name;
    return (
      <div className={item.agents[0] === "principal" ? "expert-group expert-group--principal" : "expert-group"} key={item.id}>
        <details>
          <summary className="expert-group__summary" title={t("chat.aria.expandExpert")}>
            {item.streaming ? <span className="activity-summary__dot" /> : null}
            <ChevronDown size={14} className="activity-summary__chevron" aria-hidden="true" />
            <GroupIcon size={13} className="expert-group__icon" aria-hidden="true" />
            <span className="activity-summary__subtitle">{summaryWithState}</span>
            {failed && <span className="turn-activity__badge">{t("chat.turnActivity.failure")}</span>}
          </summary>
          <div className="expert-group__body">
            {history.length > 0 && (
              <p className="expert-group__scope">
                {language === "zh-CN"
                  ? "该助手的阶段交付 · 只代表这一步，不代表整轮对话。"
                  : "This assistant’s stage hand-off · covers this step only, not the whole turn."}
              </p>
            )}
            {history.map((task) => (
              <TaskResultCard key={task.id} task={task} sessionId={sessionId} showFinal />
            ))}
            {item.items.map((child) =>
              child.type === "single" && isMergeable(child.message)
                ? renderSingle(child.message, true)
                : renderItem(child),
            )}
          </div>
        </details>
      </div>
    );
  };

  return (
    <div
      className={`message-stack ${className ?? ""}`}
      aria-label={ariaLabel ?? t("chat.aria.messages")}
      onScroll={handleScroll}
      ref={stackRef}
    >
      {/* #329 — polite live region for copy success/failure; never false success. */}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {copyAnnounce}
      </span>
      {turnItems.map((item) => {
        if (item.type === "turnActivity") {
          return (
            <TurnActivity
              key={JSON.stringify([sessionId ?? scrollKey, item.id])}
              group={item}
              renderItem={renderItem}
              timing={item.current ? turnElapsed : undefined}
              sessionId={sessionId}
            />
          );
        }
        return renderSingle(item.message, continuationIds.has(item.message.id));
      })}
    </div>
  );
}

// Memoized so unrelated parent re-renders (slash menu toggling, model select
// updates, agent-running toast state) don't traverse the whole message list.
// Callers pass a `messages` array that's stable across re-renders thanks to
// useMemo upstream, so default shallow compare is correct.
export const MessageStream = memo(MessageStreamImpl);
