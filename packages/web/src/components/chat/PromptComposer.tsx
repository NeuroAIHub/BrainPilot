import { LoadingShape } from "../LoadingShape";
import {draftFilename, draftTickets, listForDraft, nameKey} from "../../utils/draftTickets";
import { ResearchTeamProgress } from "./ResearchTeamProgress";
import { TaskDeliveryBar } from "./TaskDeliveryBar";
import {getPending} from "../../contexts/deliveryReceipt";
import {MeasurementBar,finalText,type Review} from "./MeasurementReview";
import {useMeasurements,measurements,active,checkMeasurement,startTransfer,adopt,settle} from "./measurements";
import {composeDraftPayload,splitDraftPayload,workspaceReferenceStore} from "./workspaceReferences";
import {composeCitations,splitCitations} from "./atlasCitationState";
import { isTechnicalComposerError, composerErrorSummaryKey } from "./composerStatus";
import { AgentDirErrorNotice } from "./AgentDirErrorNotice";
import { BookOpen, Bot, CircleAlert, Hand, MapPin, Paperclip, ScanLine, Settings2, Square, Waves, X } from "lucide-react";
import { FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AskUserView, ChatMessage, ThinkingLevel } from "../../contracts/backend";
import { useSandbox } from "../../contexts/SandboxContext";
import { DRAFT_SESSION_ID, useSessions } from "../../contexts/SessionContext";
import { latestDurableUserTurn, useTurnTimer } from "../../contexts/useTurnTimer";
import { draftStore } from "../../contexts/draftStore";
import {citationTitle,recordSent,type CitationOwner} from "./AtlasCitationReturn";
import { writeRecoveryDraft } from "../../contexts/errorRecovery";
import { applyMessageFilters } from "../../contexts/messageFilters";
import { runningToastLabel } from "../../contexts/runningToast";
import { useT } from "../../i18n/useT";
import { usePreferences } from "../../contexts/PreferencesContext";
import { runtimeConfig } from "../../config";
import { api, isUploadAbortError, uploadSizeError, type UploadProgress, DEFAULT_UPLOAD_MAX_BYTES, formatUploadSize } from "../../utils/api";
import { IconButton } from "../primitives/IconButton";
import { isUntitledSessionTitle } from "../shell/sessionDisplay";
import { UploadProgressBar } from "../primitives/UploadProgressBar";
import { useRetryFocus, type RememberRetryFocus, type RetryFocusResource } from "../primitives/useRetryFocus";
import { AskUserComposer } from "./AskUserComposer";
import { workspaceAgentName } from "./agentName";
import {
  attachmentStore,
  deleteScopedAttachmentFile,
  reconcileAttachmentScope,
  reconcileVisibleAttachments,
  useAttachments,
} from "./attachmentScopes";
import { reservePastedImages } from "./clipboardImages";
import { ComposerInput, type MentionSources } from "./ComposerInput";
import { recoverFailedSubmission } from "./composerRecovery";
import { ComposerSendButton } from "./ComposerSendButton";
import { ComposerSendTools } from "./ComposerSendTools";
import { SessionResourcesControl, SessionToolTogglesControl } from "./SessionQuickControls";
import { ResourceChip } from "./ResourceChip";
import { RunProgress } from "./RunProgress";
import {
  emptyResourceSelection,
  resourcesForRequest,
  resourcesForUpdate,
  selectedResourceChips,
  visibleResourceChips,
  selectionFromSession,
  toggleCatalogResource,
  type SessionResourceSelection,
  type SessionResourceTab,
} from "./sessionResources";
import { useSessionResourcesCatalog } from "./useSessionResourcesCatalog";
import {
  ProviderModelControl,
  selectedModelStatus,
  selectedModelSupportsReasoning,
} from "./ProviderModelControl";
import { MessageStream } from "./MessageStream";
import type { WorkspaceFileTarget } from "./workspaceFileLink";
import { RunningScriptsPanel } from "./RunningScriptsPanel";
import { selectActiveScripts } from "./runningScripts";
import { resolveComposerProviderNotice, type ProviderListPhase } from "./noProviderBanner";
import { resolveComposerStatus, SENT_WAIT_SLOW_MS } from "./composerStatus";
import { reduceSentWait, type SentWaitState } from "./sentWait";
import { DEFAULT_SUGGESTION_KEYS } from "./defaultSuggestions";

const EXAMPLE_ENTRY_META = [
  { icon: MapPin, shortKey: "chat.suggestion.short.1" },
  { icon: Waves, shortKey: "chat.suggestion.short.2" },
  { icon: ScanLine, shortKey: "chat.suggestion.short.3" },
  { icon: BookOpen, shortKey: "chat.suggestion.short.4" },
] as const;
import { shouldClearQueuedPromptsForSession } from "./queuedPromptState";
import { OnboardingCard } from "./OnboardingCard";
import {
  providerNoticeVisible,
  readOnboardingDismissed,
  resolveOnboardingView,
  writeOnboardingDismissed,
} from "./onboarding";
import { useComposerProviders } from "./useComposerProviders";
import {
  composerPlaceholderKey,
  placeholderAvailabilityFromSources,
  type MentionFile,
  type MentionPlugin,
  type SourceStatus,
} from "./mentionLogic";

// The provider-list loading model and the selection helpers live in
// useComposerProviders; re-exported here because they are imported from this
// module (see __tests__/thinkingSupport.test.ts).
export { mergeProviderHealth, selectAvailableDraftModel } from "./useComposerProviders";

/** #305: in-flight attachment upload state for the progress row. */
type ComposerUploadState = {
  filename: string;
  fileIndex: number;
  fileCount: number;
  fileSize: number;
  percent: number | null;
  phase: UploadProgress["phase"];
};

type ComposerAttachment = {
  name: string;
  type?: string;
  previewUrl?: string;
};

type QueuedUpload = {
  file: File;
  uploadId: string;
  scopeId: string;
};

type QueuedPrompt = { id: string; content: string };

function attachmentOperationKey(scopeId: string, filename: string): string {
  return `${scopeId}\0${filename}`;
}

export function shouldClearQueuedPrompts(runActive: { active: boolean } | null): boolean {
  return runActive?.active !== true;
}

export function resolveComposerReasoningSupport(input: {
  isDraft: boolean;
  sessionReasoningSupported?: boolean;
  selectedModel: string;
  activeProviderModels: readonly string[];
  activeProviderReasoningModels?: readonly string[];
}): boolean {
  if (!input.isDraft) return input.sessionReasoningSupported === true;
  return Boolean(
    input.selectedModel
    && (input.activeProviderReasoningModels ?? input.activeProviderModels).includes(input.selectedModel),
  );
}

export function resolveComposerCanSend(input: {
  sandboxRunning: boolean;
  isSending: boolean;
  uploading: boolean;
  connectedOrDraft: boolean;
  draftModelUnavailable: boolean;
  /** A brand-new draft: nothing is pinned, so a selection has to exist. */
  isDraft?: boolean;
  /**
   * A provider *and* a model are chosen (from a fresh pick or a valid cached
   * selection). Only consulted for drafts; an existing session's provider and
   * model are pinned server-side and stay usable. Optional — callers that do
   * not know yet keep the previous transport-only behaviour.
   */
  hasProviderSelection?: boolean;
}): boolean {
  // A draft with no provider/model cannot run anywhere, so a ready sandbox and
  // a live socket must not light up Send: the send would fail after the fact.
  if (input.isDraft && input.hasProviderSelection === false) return false;
  return input.sandboxRunning &&
    !input.isSending &&
    !input.uploading &&
    input.connectedOrDraft &&
    !input.draftModelUnavailable;
}

/**
 * Whether the provider/model picker should be operable.
 *
 * It is disabled while the first load is still pending, and also when that load
 * *failed with nothing cached*: an enabled picker would open onto an empty list
 * that reads as "you have no providers, add one" — a wrong diagnosis of a failed
 * request. The load-failed notice above it carries the retry instead. A
 * confirmed-empty success keeps the picker (and its Add Provider onboarding),
 * and cached profiles stay pickable through a failed refresh.
 */
export function resolveModelPickerEnabled(input: {
  phase: ProviderListPhase;
  hasCachedProfiles: boolean;
}): boolean {
  if (input.phase === "pending") return false;
  if (input.phase === "failed") return input.hasCachedProfiles;
  return true;
}

function revokeAttachmentPreview(attachment: ComposerAttachment): void {
  if (attachment.previewUrl && typeof URL !== "undefined" && "revokeObjectURL" in URL) {
    URL.revokeObjectURL(attachment.previewUrl);
  }
}

/** The newest ask_user that is still pending in the current user turn. */
export function latestPendingAskUser(
  messages: readonly Pick<ChatMessage, "role" | "kind" | "askUser">[],
): AskUserView | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    // A question from before the latest user turn cannot still be live: that
    // turn either answered it or interrupted the run that asked.
    if (message.role === "user") break;
    if (
      message.kind === "ask_user"
      && message.askUser
      && (message.askUser.status
        ?? (message.askUser.answer === undefined ? "pending" : "answered")) === "pending"
    ) {
      return message.askUser;
    }
  }
  return null;
}

type PromptComposerProps = {
  citationOwner?:CitationOwner;
  /** Open Settings deep-linked to the Providers tab — wired to the
   *  no-provider banner's CTA. Optional so the composer still renders standalone
   *  (e.g. in tests). */
  onOpenProviderSettings?: (trigger?: HTMLElement) => void;
  onOpenWorkspaceFile?: (target: WorkspaceFileTarget) => void;
  /** Open Settings at a specific section; used by the "更多设置" link. */
  onOpenSettings?: (tab: "providers" | "mcp" | "plugins" | "knowledgeBase" | "preferences" | "account", trigger?: HTMLElement) => void;
};

/** The ask_user takeover replaces the form, but the prompt region remains mounted. */
export function rememberComposerRetryFocus(
  remember: RememberRetryFocus,
  trigger: HTMLElement,
  form: HTMLFormElement | null,
  region: HTMLElement | null,
): void {
  remember(trigger, form ?? region);
}

/** A null startup scope is valid; undefined means no retry has been recorded. */
export function useScopedComposerRetryFocus(
  scope: string | null,
  resource: RetryFocusResource,
): RememberRetryFocus {
  const recordedScopeRef = useRef<string | null | undefined>(undefined);
  const remember = useRetryFocus(
    recordedScopeRef.current !== undefined && recordedScopeRef.current === scope,
    resource,
  );
  return (trigger, target) => {
    recordedScopeRef.current = scope;
    remember(trigger, target);
  };
}

export function HistoryLoadNotice({
  error, updateRequired, hasMessages, isRefreshingMessages, localMode, onRetry, onRetryFocus, t,
}: {
  error: string;
  updateRequired: boolean;
  hasMessages: boolean;
  isRefreshingMessages: boolean;
  localMode: boolean;
  onRetry: () => void;
  onRetryFocus?: (trigger: HTMLElement) => void;
  t: (key: string) => string;
}) {
  const messageKey = updateRequired
    ? localMode ? "chat.history.updateLocal" : "chat.history.updateHosted"
    : hasMessages ? "chat.history.refreshFailed" : "chat.history.loadFailed";
  return (
    <div className="composer-notice" role="alert" data-testid="history-load-failed">
      <CircleAlert aria-hidden="true" className="composer-notice__icon" size={16} />
      <span className="composer-notice__text">
        {t(messageKey)}
        <details>
          <summary>{t("chat.system.details")}</summary>
          <code>{error}</code>
        </details>
      </span>
      <button
        type="button"
        className="composer-notice__cta"
        aria-busy={isRefreshingMessages}
        aria-disabled={isRefreshingMessages}
        data-testid="history-load-retry"
        onClick={(event) => {
          if (isRefreshingMessages) return;
          onRetryFocus?.(event.currentTarget);
          onRetry();
        }}
      >
        {t(isRefreshingMessages ? "chat.history.retrying" : updateRequired ? "chat.history.retryAfterUpdate" : "chat.history.retry")}
      </button>
    </div>
  );
}

export function PromptComposer({ citationOwner, onOpenProviderSettings, onOpenWorkspaceFile, onOpenSettings }: PromptComposerProps = {}) {
  const t = useT();
  const { language } = usePreferences();
  const zh=language==="zh-CN";
  const [suggestedTasks, setSuggestedTasks] = useState<string[]>([]);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>("medium");
  // 可用命令（已通过真实 API 测试 /context ✅ /cost ✅；/compact 由 SDK 内置 ✅）
  // 不可用命令（已移除）：/usage ❌ /clear ❌ /init ❌
  const DEFAULT_SLASH_COMMANDS = ["/compact", "/context", "/cost"];
  // issue #43: temporarily hide the whole slash-command button until the
  // dynamic command list (GET /sessions/:id/commands) is implemented backend
  // side. Flip to true to restore. Code below is kept intact for that.
  const SHOW_SLASH_COMMANDS = false;
  const [slashCommands, setSlashCommands] = useState<string[]>(DEFAULT_SLASH_COMMANDS);

  const [showCommands, setShowCommands] = useState(false);
  const commandsRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  // #47: file upload — names of files uploaded into the workspace this turn,
  // shown as removable chips and announced to the agent on send. (Restored: the
  // backend upload chain — writeFile route + #60 staging/drain — was always
  // present; only this composer UI was removed in #160. It now lives in the
  // left tool cluster, not the send cluster guarded by composerSendTools.test.)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [queuedPromptsBySession, setQueuedPromptsBySession] = useState<Record<string, QueuedPrompt[]>>({});
  const attachmentsRef = useRef<ComposerAttachment[]>([]);
  // #305: replace boolean busy with full progress UI state; null = idle.
  const [uploadState, setUploadState] = useState<ComposerUploadState | null>(null);
  const [queuedUploadCount, setQueuedUploadCount] = useState(0);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const uploadQueueRef = useRef<QueuedUpload[]>([]);
  const uploadWorkerRef = useRef<Promise<void> | null>(null);
  const pendingUploadKeysRef = useRef(new Set<string>());
  const reservedUploadNamesRef = useRef(new Set<string>());
  const { status: sandboxStatus, currentSandbox, reloadConfig } = useSandbox();
  const [composerError, setComposerError] = useState<string | null>(null);
  const [stagingError, setStagingError] = useState<string | null>(null);
  const [draftStagingReady, setDraftStagingReady] = useState(false);
  const [stagingRetry,recheckDraft]=useState(0);
  const sendingDraft=useRef(false);
  const [removingAttachmentKeys, setRemovingAttachmentKeys] = useState<ReadonlySet<string>>(new Set());
  const uploading = uploadState != null || queuedUploadCount > 0;
  const { currentSession, sessions, messages, researchProgress, isSending, error, agentDirError, sendPrompt, updateSessionThinking, updateSessionResources, isConnected, isDraft, startDraftSession, agents, runActive, workActive, agentFilters, interruptCurrent, interruptTool, isInterrupting, interruptingToolIds, wrapUpCurrent, isWrappingUp, tasks, respondToInput, messageFilters, historyLoadError, historyUpdateRequired, isRefreshingMessages, refreshMessages, wrapUpTarget, wrapUpNotice } = useSessions();
  const sessionId = currentSession?.id ?? (isDraft ? DRAFT_SESSION_ID : null);
  // The runtime MCP probe runs only while the resource popover is open.
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const resourceCatalog = useSessionResourcesCatalog(
    undefined,
    resourcesOpen,
    sandboxStatus === "running",
    {
      name: t("chat.resources.localKnowledgeBase.name"),
      description: t("chat.resources.localKnowledgeBase.description"),
    },
    language,
    t("chat.resources.unsupported"),
  );
  const [resourceSelection, setResourceSelection] = useState<SessionResourceSelection>(emptyResourceSelection);
  const [resourcesDirty, setResourcesDirty] = useState(false);
  const [resourceChipsExpanded, setResourceChipsExpanded] = useState(false);
  const initializedResourceScopeRef = useRef<string | null>(null);
  // Deliberately keyed on conversation + catalog readiness, not on
  // `currentSession.resources`: a PATCH response for our own toggle must not
  // re-seed the local selection and undo a newer click mid-flight. Switching
  // conversations or a reload still re-reads the persisted scope.
  const resourceScopeKey = [
    currentSession?.id ?? DRAFT_SESSION_ID,
    resourceCatalog.loading ? "loading" : "ready",
    resourceCatalog.skills.length,
    resourceCatalog.knowledgeBases.length,
    resourceCatalog.tools.length,
  ].join("|");
  useLayoutEffect(() => {
    if (resourceCatalog.loading || initializedResourceScopeRef.current === resourceScopeKey) return;
    // A late skills response must not reset this draft's other choices or
    // overwrite a local change while a session PATCH is still in flight.
    const sameSession = initializedResourceScopeRef.current?.startsWith(`${currentSession?.id ?? DRAFT_SESSION_ID}|`);
    initializedResourceScopeRef.current = resourceScopeKey;
    if (sameSession && resourcesDirty) return;
    setResourceSelection(selectionFromSession(currentSession, resourceCatalog));
    setResourcesDirty(false);
    setResourceChipsExpanded(false);
  }, [resourceScopeKey, resourceCatalog, currentSession, resourcesDirty]);
  // Serialize replacement PATCHes: rapid toggles must reach the backend in the
  // order the user clicked, otherwise a slow earlier response can win and leave
  // a stale scope behind.
  const resourcePersistRef = useRef<Promise<void>>(Promise.resolve());
  const persistResourceSelection = (next: SessionResourceSelection) => {
    setResourceSelection(next);
    setResourcesDirty(true);
    if (!currentSession || isDraft) return;
    const sessionId = currentSession.id;
    resourcePersistRef.current = resourcePersistRef.current
      .then(() => updateSessionResources(sessionId, resourcesForUpdate(next)))
      .catch((reason: unknown) => {
        setComposerError(reason instanceof Error ? reason.message : String(reason));
      });
  };
  const removeResourceChip = (tab: SessionResourceTab, id: string) => {
    // A merged skill chip stands for the whole equivalent group, so removal
    // clears every stored id of that group in this one update.
    persistResourceSelection(toggleCatalogResource(resourceSelection, tab, id, false, resourceCatalog));
  };
  // "Sent, waiting for the model" is display-only. The 15s timer below switches
  // the copy; it never aborts, retries or mutates the request (the idle timeout
  // belongs to the runtime's BP_PROMPT_IDLE_TIMEOUT_MS).
  const [sentWait, setSentWait] = useState<SentWaitState | null>(null);
  const [sentWaitSlow, setSentWaitSlow] = useState(false);
  // First connect is not a "drop": remember which conversations have had an
  // open stream so only a real break gets the reconnect copy.
  const everConnectedSessionsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const id = currentSession?.id;
    if (id && isConnected) everConnectedSessionsRef.current.add(id);
  }, [currentSession?.id, isConnected]);
  useEffect(() => {
    setSentWait((current) => reduceSentWait(current, {
      type: "session-changed",
      sessionId: sessionId ?? DRAFT_SESSION_ID,
    }));
  }, [sessionId]);
  useEffect(() => {
    if (!sentWait) {
      setSentWaitSlow(false);
      return;
    }
    const remaining = SENT_WAIT_SLOW_MS - (Date.now() - sentWait.startedAt);
    if (remaining <= 0) {
      setSentWaitSlow(true);
      return;
    }
    setSentWaitSlow(false);
    const timer = window.setTimeout(() => setSentWaitSlow(true), remaining);
    return () => window.clearTimeout(timer);
  }, [sentWait]);
  useEffect(() => {
    if (!sentWait || sentWait.sessionId !== sessionId) return;
    const userIndex = messages.findIndex((message) => message.id === sentWait.userMessageId);
    if (userIndex < 0) return;
    if (messages.slice(userIndex + 1).some((message) => message.role !== "user")) {
      setSentWait((current) => reduceSentWait(current, { type: "model-event" }));
    }
  }, [messages, sentWait, sessionId]);
  useEffect(() => {
    if (!sentWait) return;
    if (runActive && !runActive.active) {
      setSentWait((current) => reduceSentWait(current, { type: "turn-ended", atMs: runActive.atMs }));
    } else if (workActive && !workActive.active) {
      setSentWait((current) => reduceSentWait(current, { type: "turn-ended", atMs: workActive.atMs }));
    }
  }, [runActive, workActive, sentWait]);
  useEffect(() => {
    if (sentWait && error) {
      setSentWait((current) => reduceSentWait(current, { type: "turn-error" }));
    }
  }, [error, sentWait]);

  const resourceChips = selectedResourceChips(resourceSelection, resourceCatalog);
  const resourceChipView = visibleResourceChips(resourceChips, resourceChipsExpanded);
  const showResourceChips = resourceChips.length > 0;
  const promptRegionRef = useRef<HTMLElement | null>(null);
  const composerFormRef = useRef<HTMLFormElement | null>(null);
  const persistedAttachmentNames = useAttachments(sessionId);
  const attachmentScopeRef = useRef<string | null>(sessionId);
  const activeTools = useMemo(
    () => agents.some((agent) => agent.activeTools !== undefined)
      ? agents.flatMap((agent) => agent.activeTools ?? [])
      : undefined,
    [agents],
  );
  // Provider list + model selection. The list, its optional health decoration and
  // the saved-model preference are loaded independently, so neither a failing
  // health probe nor a failing settings read can empty the picker or make an API
  // error look like "no provider configured".
  const {
    list: providerList,
    profiles: providerProfiles,
    activeProvider,
    selectedModel,
    phase: providerPhase,
    retry: retryProviderLoad,
    selectProviderModel,
    markProviderActive,
  } = useComposerProviders({
    isDraft,
    sessionKey: sessionId,
    sessionProviderId: currentSession?.providerId,
    sessionModelId: currentSession?.modelId,
    fallbackError: t("chat.provider.loadFailed"),
  });
  const rememberProviderRetryFocus = useScopedComposerRetryFocus(sessionId, providerList);
  const rememberHistoryRetryFocus = useScopedComposerRetryFocus(
    currentSession?.id ?? null,
    { status: isRefreshingMessages ? "loading" : historyLoadError ? "error" : "ready" },
  );
  // P0-1: the first-run checklist is dismissed for good, but only if storage is
  // usable. The initializer swallows a blocked localStorage and returns false,
  // so the guide still appears on every visit instead of breaking the screen.
  const [onboardingDismissed, setOnboardingDismissed] = useState(() => readOnboardingDismissed());
  const draftModelUnavailable = isDraft &&
    Boolean(activeProvider && selectedModel) &&
    selectedModelStatus(activeProvider, selectedModel) === "unavailable";
  // In draft mode there's no session/connection yet. Allow the first send only
  // after recovered attachments have finished staging and unless health already
  // says the selected model cannot run.
  const canSend = resolveComposerCanSend({
    sandboxRunning: sandboxStatus === "running",
    isSending,
    uploading,
    connectedOrDraft: isConnected || isDraft,
    draftModelUnavailable,
    isDraft,
    hasProviderSelection: Boolean(activeProvider && selectedModel),
  }) && (!isDraft || (draftStagingReady && removingAttachmentKeys.size===0));
  const reasoningSupported = resolveComposerReasoningSupport({
    isDraft,
    sessionReasoningSupported: currentSession?.reasoningSupported,
    selectedModel,
    activeProviderModels: activeProvider?.models ?? [],
    activeProviderReasoningModels: activeProvider?.reasoningModels,
  });

  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  useEffect(() => {
    const reconciled = reconcileVisibleAttachments(
      attachmentsRef.current,
      persistedAttachmentNames,
      attachmentScopeRef.current === sessionId,
    );
    attachmentScopeRef.current = sessionId;
    attachmentsRef.current = reconciled.attachments;
    reconciled.revoked.forEach(revokeAttachmentPreview);
    setAttachments(reconciled.attachments);
    for (const name of persistedAttachmentNames) reservedUploadNamesRef.current.add(name);
  }, [persistedAttachmentNames, sessionId]);

  useEffect(() => {
    // This tab knows only its receipts. Never treat files not registered by
    // this browser as abandoned, or visit the shared staging directory.
    setDraftStagingReady(false);
    if(!isDraft || !currentSandbox?.id || currentSandbox.status!=="running"){setStagingError(null);return;}
    let active=true;
    const id=currentSandbox.id;
    setStagingError(null);
    void (async()=>{
      try{
        await draftTickets.ready();
        if(!active)return;
        for(const ticket of draftTickets.files())attachmentStore.add(DRAFT_SESSION_ID,ticket.name);
        const items=listForDraft(attachmentStore.get(DRAFT_SESSION_ID),draftTickets.files());
        if(!items){
          setStagingError(zh?"旧草稿附件无法核对。点 × 仅取消本机选择，原件不动，请重新选择文件。":"Older attachments cannot be verified. Use × to unselect locally and choose the files again. Originals stay untouched.");
          return;
        }
        await api.drafts.probe(id);
        if(!active)return;
        if(items.length && !draftTickets.pending())await api.drafts.check(items);
        if(active)setDraftStagingReady(true);
      }catch{
        if(active)setStagingError(zh?"暂时无法安全核对草稿，请保留原件，重新核对后再发送。":"Cannot verify the draft safely. Keep your originals and check again before sending.");
      }
    })();
    return ()=>{active=false;};
  },[isDraft,currentSandbox?.id,currentSandbox?.status,stagingRetry,zh]);

  useEffect(() => {
    if (!currentSession?.id || currentSandbox?.status !== "running") return;
    const scopeId = currentSession.id;
    let cancelled = false;
    setStagingError(null);
    void reconcileAttachmentScope({
      store: attachmentStore,
      scopeId,
      listFiles: async () => (await api.sandbox.listFiles(scopeId, "/attachments"))
        .filter((entry) => entry.type === "file")
        .map((entry) => entry.name),
      deleteFile: (name) => api.sandbox.deleteFile(scopeId, `/attachments/${name}`),
      deleteUntracked: false,
      isUploadPending: (name) => pendingUploadKeysRef.current.has(attachmentOperationKey(scopeId, name)),
    }).catch((error: unknown) => {
      if (cancelled) return;
      const msg = error instanceof Error ? error.message : String(error);
      setStagingError(t("chat.upload.cleanupFailed", { msg }));
    });
    return () => {
      cancelled = true;
    };
  }, [currentSession?.id, currentSandbox?.status, t]);

  useEffect(() => {
    if (currentSession?.thinkingLevel) setThinkingLevel(currentSession.thinkingLevel);
    else if (isDraft) setThinkingLevel("medium");
  }, [currentSession?.id, currentSession?.thinkingLevel, isDraft]);

  useEffect(() => () => {
    uploadAbortRef.current?.abort();
    uploadQueueRef.current = [];
    attachmentsRef.current.forEach(revokeAttachmentPreview);
  }, []);

  // #316: sources for the `@` mention picker. Loaded here (not in ComposerInput)
  // so keystroke state stays off this render path; only status flips re-render.
  const [pluginSource, setPluginSource] = useState<SourceStatus<MentionPlugin>>({ state: "loading" });
  const [fileSource, setFileSource] = useState<SourceStatus<MentionFile>>({ state: "idle" });
  // What to say about model availability, if anything: the first-run "add a
  // provider" CTA (only for a *confirmed* empty list), an invitation to pick a
  // model when providers exist but nothing is selected, or a load/refresh failure
  // with a retry. The Add Provider CTA deep-links to Settings → Providers (wired
  // by the parent shell).
  const providerNotice = resolveComposerProviderNotice({
    list: providerList,
    hasActiveProvider: Boolean(activeProvider),
    hasSelectedModel: Boolean(selectedModel),
    isPinnedSession: !isDraft && Boolean(currentSession?.providerId),
    hasCta: Boolean(onOpenProviderSettings),
  });
  const modelPickerEnabled = resolveModelPickerEnabled({
    phase: providerPhase,
    hasCachedProfiles: providerProfiles.length > 0,
  });

  const visibleMessages = useMemo(() => {
    const agentFiltered = messages.filter((msg) => {
      if (msg.role === "user") return true;
      const agent = msg.agent || "principal";
      const filters = agentFilters[agent];
      if (!filters) return true;
      // "隐藏消息" 只隐藏普通消息，不碰 tool / hook
      if (filters.hideMessages && msg.kind !== "tool" && msg.kind !== "hook") return false;
      // "隐藏工具调用" 只隐藏 tool
      if (filters.hideTools && msg.kind === "tool") return false;
      // "隐藏 Hooks" 只隐藏 hook
      if (filters.hideHooks && msg.kind === "hook") return false;
      return true;
    });
    return applyMessageFilters(agentFiltered, messageFilters);
  }, [messages, agentFilters, messageFilters]);

  const hasMessages = visibleMessages.length > 0;

  // Check whether we're waiting for history to load on an existing session.
  // When entering an existing (non-draft) session, don't show the h1/suggestions/onboarding
  // layout until we know whether the history is empty or populated.
  const pendingHistory = Boolean(
    currentSession &&
    !isDraft &&
    !hasMessages &&
    (!isConnected || historyLoadError || isRefreshingMessages)
  );

  // P0-1: three-step first-run guide. Step 1 follows the provider-profile list,
  // step 2 follows any session/message (not only the current one), step 3 is
  // explanatory. The card owns the empty first screen only; once a transcript
  // exists it would push the conversation down and is no longer useful.
  const onboarding = resolveOnboardingView({
    dismissed: onboardingDismissed,
    hasProvider: providerProfiles.length > 0,
    hasSessionOrMessages: sessions.length > 0 || messages.length > 0,
    hasMessages,
  });
  // The guide's step 1 and the Add Provider banner are the same Settings entry;
  // existing conversations keep setup in the composer itself. Provider
  // load failures and recovery controls retain their own notice above history.
  const showAddProviderBanner = providerNoticeVisible(providerNotice.kind, onboarding.visible);

  const dismissOnboarding = () => {
    setOnboardingDismissed(true);
    writeOnboardingDismissed();
  };
  const focusComposerFromOnboarding = () => {
    const input = composerFormRef.current?.querySelector<HTMLTextAreaElement>("#prompt-input");
    input?.focus();
    input?.scrollIntoView({ block: "nearest" });
  };

  // #272: the latest unanswered ask_user request, if any. While one is pending
  // the composer is replaced by AskUserComposer (a takeover picker) so a user
  // can't type an ordinary message and hang the session. There is no escape
  // hatch — the user must pick an option or type a free-text answer.
  const pendingAsk = useMemo(() => latestPendingAskUser(visibleMessages), [visibleMessages]);
  // The takeover is only valid while the run that asked is still active. An
  // interrupted run may leave a stale pending card behind (e.g. a missed
  // cancellation event, or history persisted by an older runtime); once the
  // authoritative state says the run has ended, the ordinary composer must be
  // available again. While `runActive` is still null (before the first
  // session_state frame) there is no evidence of a live run, so the composer is
  // not taken over; if the question is in fact live, ordinary text sent from
  // here is routed to it as the answer by the runtime's existing fallback.
  const askRunActive = runActive?.active === true;
  const askTakeover = askRunActive ? pendingAsk : null;
  const inactiveAsk = runActive?.active === false ? pendingAsk : null;

  const isAgentRunning = agents.some((a) => a.status === "running");
  const lastAssistantStreaming = visibleMessages[visibleMessages.length - 1]?.role === "assistant" && visibleMessages[visibleMessages.length - 1]?.streaming;
  // A bash tool is in flight iff selectActiveScripts finds anything; when it
  // does, the RunningScriptsPanel below the toast owns the Stop button so
  // we don't render a duplicate. When no scripts are running (e.g. the agent
  // is thinking or streaming text), the toast keeps its own Stop.
  const hasActiveScripts = useMemo(
    () => selectActiveScripts(visibleMessages, activeTools).length > 0,
    [visibleMessages, activeTools],
  );

  // Agents whose run is still active. Threaded to MessageStream so a folded
  // activity block stays "in progress" across ReAct rounds — without this, the
  // per-message streaming flags all clear between rounds and the block flashes
  // "完成思考" in the gap. Memoized so its identity is stable for MessageStream's
  // memo() (a fresh Set each render would defeat the memoization).
  const runningAgents = useMemo(
    () => new Set(agents.filter((a) => a.status === "running").map((a) => a.name)),
    [agents],
  );

  // Names of agents actively working, for the "X 正在工作" toast. Excludes the
  // trace agent (it self-records continuously and isn't "the user's task"),
  // matching the runtime's run-active aggregation (#76).
  const workingAgentNames = useMemo(
    () => agents.filter((a) => a.status === "running" && a.name !== "trace").map((a) => workspaceAgentName(a.name, t)),
    [agents, t],
  );
  // Prefer the principal when multiple provider calls are backing off: this is
  // the existing user-facing "principal is working" bubble requested by #365.
  const retryingAgent = useMemo(() => {
    const working = agents.filter((a) => a.status === "running" && a.name !== "trace" && a.retry);
    const agent = working.find((a) => a.name === "principal") ?? working[0];
    return agent?.retry ? { name: workspaceAgentName(agent.name, t), ...agent.retry } : undefined;
  }, [agents, t]);

  useEffect(() => {
    let cancelled = false;
    void api.ui.promptSuggestions().then((suggestions) => {
      if (!cancelled) {
        setSuggestedTasks(suggestions);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Fall back to built-in example tasks when the backend returns no suggestions.
  // Built-in cards get one task-specific glyph each; host-provided suggestions
  // keep the neutral assistant icon because their subject is unknown.
  const displayedSuggestions = suggestedTasks.length > 0
    ? suggestedTasks.map((task) => ({ task, short: task, Icon: Bot }))
    : DEFAULT_SUGGESTION_KEYS.map((key, index) => ({
        task: t(key),
        short: t(EXAMPLE_ENTRY_META[index]?.shortKey ?? key),
        Icon: EXAMPLE_ENTRY_META[index]?.icon ?? Bot,
      }));

  // Load runtime-confirmed MCP servers for `@` mention candidates, including
  // servers contributed by enabled marketplace plugins.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setPluginSource((prev) => (prev.state === "ready" ? prev : { state: "loading" }));
      try {
        const status = await api.mcpRuntime.status();
        if (cancelled) return;
        const ready = status.servers.filter((server) => server.state === "ready");
        const failures = status.servers.filter((server) => server.state === "failed");
        if (ready.length === 0 && failures.length > 0) {
          setPluginSource({
            state: "error",
            message: failures.map((server) => `${server.name}: ${server.error ?? "failed to start"}`).join("; "),
          });
          return;
        }
        setPluginSource({
          state: "ready",
          items: ready.map((server) => ({ name: server.name })),
        });
      } catch (err) {
        if (cancelled) return;
        setPluginSource({
          state: "error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    };
    void load();
    // Refresh when provider profiles update is a weak proxy; also re-fetch on
    // focus so Settings → Tools changes show up after the dialog closes.
    const onFocus = () => void load();
    const onRuntimeRestarted = () => void load();
    window.addEventListener("focus", onFocus);
    window.addEventListener("brainpilot:runtime-restarted", onRuntimeRestarted);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("brainpilot:runtime-restarted", onRuntimeRestarted);
    };
  }, []);

  // #316/#483: shallow listings for both the current session workspace and the
  // persistent cross-session library. Prefer the real session id; fall back to
  // currentSandbox.id (`"local"` in single-user mode) so draft conversations
  // can still surface persistent files.
  const sandboxIdForFiles = currentSession?.id ?? currentSandbox?.id ?? null;
  useEffect(() => {
    let cancelled = false;
    let loadGeneration = 0;
    if (!sandboxIdForFiles || currentSandbox?.status !== "running") {
      setFileSource({
        state: "unavailable",
        reason: !sandboxIdForFiles ? "no-sandbox" : "not-running",
      });
      return () => {
        cancelled = true;
      };
    }
    const load = async () => {
      const generation = ++loadGeneration;
      setFileSource({ state: "loading" });
      const [workspace, persistent] = await Promise.allSettled([
        api.sandbox.listFiles(sandboxIdForFiles, "/workspace"),
        api.sandbox.listFiles(sandboxIdForFiles, "/data"),
      ]);
      if (cancelled || generation !== loadGeneration) return;

      const items: MentionFile[] = [];
      if (workspace.status === "fulfilled") {
        items.push(...workspace.value.map((entry) => ({
          name: entry.name,
          path: `/workspace/${entry.name}`,
          type: entry.type,
          scope: "session" as const,
        })));
      }
      if (persistent.status === "fulfilled") {
        items.push(...persistent.value.map((entry) => ({
          name: entry.name,
          path: `/data/${entry.name}`,
          type: entry.type,
          scope: "persistent" as const,
        })));
      }

      if (workspace.status === "fulfilled" || persistent.status === "fulfilled") {
        setFileSource({
          state: "ready",
          items,
        });
      } else {
        // Draft + local staging may not expose a listable workspace yet —
        // surface a prerequisite rather than a hard error if neither root is
        // addressable. A working `/data` listing above still counts as ready.
        if (isDraft && !currentSession) {
          setFileSource({ state: "unavailable", reason: "no-session" });
        } else {
          const reasons = [workspace.reason, persistent.reason]
            .map((reason) => reason instanceof Error ? reason.message : String(reason))
            .filter((reason, index, all) => all.indexOf(reason) === index)
            .join("; ");
          setFileSource({
            state: "error",
            message: reasons,
          });
        }
      }
    };
    void load();
    window.addEventListener("brainpilot:files-changed", load);
    window.addEventListener("focus", load);
    return () => {
      cancelled = true;
      window.removeEventListener("brainpilot:files-changed", load);
      window.removeEventListener("focus", load);
    };
  }, [sandboxIdForFiles, currentSandbox?.status, isDraft, currentSession]);

  const mentionSources = useMemo<MentionSources>(
    () => ({ plugins: pluginSource, files: fileSource }),
    [pluginSource, fileSource],
  );

  const composerPlaceholder = t(
    composerPlaceholderKey(placeholderAvailabilityFromSources(pluginSource, fileSource)),
  );

  // issue #43: the dynamic slash-command list (GET /sessions/:id/commands) is
  // not implemented on the backend yet — fetching it 404'd on every selected
  // session. The whole slash-command button is hidden below until that lands,
  // so we no longer fetch and just keep the local DEFAULT_SLASH_COMMANDS.

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (commandsRef.current && !commandsRef.current.contains(event.target as Node)) {
        setShowCommands(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useLayoutEffect(() => {
    if (!showCommands || !commandsRef.current || !menuRef.current) return;
    const buttonRect = commandsRef.current.getBoundingClientRect();
    const menuRect = menuRef.current.getBoundingClientRect();
    setMenuPos({
      top: buttonRect.top - menuRect.height - 6,
      left: buttonRect.left,
    });
  }, [showCommands]);

  useEffect(() => {
    if (!showCommands) return;
    const handleClose = () => setShowCommands(false);
    window.addEventListener("resize", handleClose);
    return () => {
      window.removeEventListener("resize", handleClose);
    };
  }, [showCommands]);

  // Textarea autoresize, key handling, and draft state moved to ComposerInput,
  // which owns the textarea ref and subscribes to draftStore directly.
  // PromptComposer no longer re-renders on keystrokes — that's the whole point
  // of the split.

  // Provider/model loading, the `provider-profiles-updated` listener and the 30s
  // background refresh all live in useComposerProviders above.

  const queuedPrompts = sessionId ? (queuedPromptsBySession[sessionId] ?? []) : [];

  useEffect(() => {
    if (!sessionId) return;
    const visibleIds = new Set(messages.filter((message) => message.role === "user").map((message) => message.id));
    setQueuedPromptsBySession((current) => {
      const existing = current[sessionId] ?? [];
      const next = existing.filter((prompt) => !visibleIds.has(prompt.id));
      return next.length === existing.length ? current : { ...current, [sessionId]: next };
    });
  }, [messages, sessionId]);

  useEffect(() => {
    if (!sessionId || !shouldClearQueuedPromptsForSession(runActive, workActive)) return;
    setQueuedPromptsBySession((current) => (current[sessionId]?.length
      ? { ...current, [sessionId]: [] }
      : current));
  }, [runActive, workActive, sessionId]);

  const latestTimedTurn = useMemo(() => latestDurableUserTurn(messages), [messages]);

  const latestInterruption = useMemo(() => {
    if (!latestTimedTurn) return null;
    const prefix = currentSession?.id ? `interrupt:${currentSession.id}:` : "interrupt:";
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.kind !== "system_message" || !message.id.startsWith(prefix)) continue;
      const atMs = Date.parse(message.createdAt);
      if (!Number.isFinite(atMs) || atMs < latestTimedTurn.atMs) return null;
      return {
        id: message.id,
        turnId: message.runId ?? message.id.slice(prefix.length),
        atMs,
        startedAt: latestTimedTurn.atMs,
      };
    }
    return null;
  }, [currentSession?.id, latestTimedTurn, messages]);

  // #99: whole-turn timer — spans user input → every agent finished (workState
  // settles false), debounced against hook/system re-wakes.
  const turnTiming = useTurnTimer({
    runActive: workActive,
    turn: latestTimedTurn,
    interruption: latestInterruption,
    resetKey: currentSession?.id ?? null,
  });

  const selectionState=useMeasurements();
  const [review,openReview]=useState<Review|null>(null);
  const fixedModel=currentSession?.modelId || selectedModel || "";
  const fixedProvider=currentSession?.providerId || activeProvider?.id || "";
  const issueFor=(ticket:Review)=>{
    const explain=(cn:string,en:string)=>zh?cn:en;
    if(ticket.scope!==sessionId||!active(ticket.item))return explain("原选段已失效，请重新选择。","The selection expired. Select it again.");
    if(attachments.length||uploadWorkerRef.current||uploading||attachmentStore.get(ticket.scope).length||workspaceReferenceStore.get(ticket.scope).length)
      return explain("这次只发送问题和摘要。请先移除附件或文件引用。","Remove attachments or file references before sharing a summary.");
    if(!ticket.question)return explain("请先返回编辑，写下问题。","Go back and write a question first.");
    if(ticket.question!==draftStore.get(ticket.scope).trim()||fixedModel!==ticket.model||fixedProvider!==ticket.provider)
      return explain("问题或模型已变化，请重新核对。","The question or model changed. Review again.");
    if(!fixedModel||!canSend||askTakeover||historyLoadError||isRefreshingMessages)
      return explain("请检查对话连接和模型状态，稍后再试。","Check the conversation and model, then retry.");
    return "";
  };
  const checkLatest=useRef(issueFor);
  checkLatest.current=issueFor;
  const reviewRef=useRef(review);reviewRef.current=review;
  useLayoutEffect(()=>{return ()=>{reviewRef.current=null;};},[]);
  useLayoutEffect(()=>{
    if(review&&(review.scope!==sessionId||review.item!==selectionState.current||selectionState.incoming||selectionState.offer||askTakeover))
      openReview(null);
  },[review,sessionId,selectionState.current,selectionState.incoming,selectionState.offer,askTakeover]);
  function beginReview(){
    const local=measurements();
    if(!sessionId||local.scope!==sessionId||!local.current||local.incoming||local.offer||local.sending)return;
    openReview({item:local.current,scope:sessionId,model:fixedModel,provider:fixedProvider,question:draftStore.get(sessionId).trim()});
  }
  async function confirm(){
    if(!review||reviewRef.current!==review||issueFor(review)||!startTransfer(review.item))return;
    try{
      await resourcePersistRef.current.catch(()=>{});
      if(!await checkMeasurement(review.item)||checkLatest.current(review)||reviewRef.current!==review){
        settle(review.item);openReview(null);return;
      }
      await submit(review);
    }catch{settle(review.item);}finally{openReview(null);}
  }
  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const local=measurements();
    if(local.current||local.incoming||local.offer||local.sending||review){beginReview();return;}
    await submit();
  };
  async function submit(ticket?:Review){
    if (!sessionId) return;
    const content = draftStore.get(sessionId).trim();
    if (!content || !canSend || uploadWorkerRef.current) {
      return;
    }
    const draftItems=isDraft ? listForDraft(attachments.map(a=>a.name),draftTickets.files()) : undefined;
    if(isDraft){
      if(sendingDraft.current)return;
      if(!draftItems || draftItems.length!==attachmentStore.get(sessionId).length){
        recheckDraft(n=>n+1);
        return;
      }
      sendingDraft.current=true;
    }
    const plainFollowUp = !ticket && !pendingAsk && !/@mcp:|`/.test(content)
      && runActive?.sessionId === sessionId && runActive.active
      && !attachments.length && !workspaceReferenceStore.get(sessionId).length;
    const cards=!ticket && !attachments.length && !workspaceReferenceStore.get(sessionId).length &&
      !pendingAsk && !plainFollowUp && citationOwner?draftStore.getCitations(sessionId):[];
    draftStore.set(sessionId, "");
    const submittedRevision=draftStore.revision(sessionId);
    // #47: if files were uploaded this turn, prepend a notice so the agent knows
    // they exist in its workspace and can `read` them. Cleared after send.
    const notice =
      attachments.length > 0
        ? `${t("chat.upload.notice", { names: attachments.map((item) => item.name).join(", ") })}\n\n`
        : "";
    const sentAttachments = attachments;
    if (!isDraft && attachments.length > 0) {
      attachmentStore.clear(sessionId);
      setAttachments([]);
    }
    // Carry the chosen provider/model so a freshly-created session records its
    // per-session selection (no-op for an already-running session).
    // Make sure the latest resource replacement has landed before the turn
    // starts; the message POST itself carries no resource scope.
    if(!ticket)await resourcePersistRef.current.catch(() => {});
    setSentWait(null);
    let posted=false;
    const result = await sendPrompt(ticket?finalText(ticket):`${notice}${content}`, {
      plainFollowUp,
      ...(isDraft&&cards.length?{citationTitle: citationTitle(content,cards)}:{}),
      ...(isDraft?{draftItems,draftZh:zh}:{}),
      ...(ticket?{reviewed:{
        question:content,
        posting:()=>{posted=true;},
        promote:session => active(ticket.item)&&measurements().scope===ticket.scope&&adopt(ticket.item,session.id),
        authorize:async session => {
          if(session.modelId&&session.modelId!==ticket.model)return false;
          if(session.providerId&&ticket.provider&&session.providerId!==ticket.provider)return false;
          if(isDraft&&!await checkMeasurement(ticket.item))return false;
          return active(ticket.item)&&measurements().scope===session.id;
        }
      }}:{}),
      providerId: activeProvider?.id,
      modelId: selectedModel || undefined,
      resources: resourcesForRequest(resourceSelection, resourcesDirty),
      thinkingLevel: reasoningSupported ? thinkingLevel : "off",
    });
    if(isDraft)sendingDraft.current=false;
    if(ticket){
      const pending=result.sessionId?getPending(result.sessionId):undefined;
      const delivery=!posted?"unsent":pending?.content===finalText(ticket)?"unknown":"rejected";
      settle(ticket.item,result.ok?result.messageId:undefined,delivery,ticket.question);
    }
    if (!plainFollowUp && result.ok && result.queued && result.messageId) {
      setQueuedPromptsBySession((current) => ({
        ...current,
        [sessionId]: [...(current[sessionId] ?? []), { id: result.messageId!, content }],
      }));
    }
    if (result.ok && !result.queued && result.sessionId && result.messageId) {
      // Only after the runtime accepted the POST: from here the composer keeps
      // one informational line until the first model event (or an exit below).
      setSentWait({
        sessionId: result.sessionId,
        startedAt: Date.now(),
        userMessageId: result.messageId,
      });
    }
    // #106: a failed/timed-out send must not silently eat the user's input.
    // Restore the draft (and attachment chips) so they can retry without
    // retyping. Only restore if they haven't already started typing again.
    if(cards.length&&citationOwner&&result.ok&&!result.queued&&result.sessionId&&result.messageId&&
       (isDraft||result.sessionId===sessionId)){
      recordSent(citationOwner,result.sessionId,result.messageId,content,cards);
    }
    if (result.recoveryStored) return;
    if (!result.ok) {
      const restoreCards=cards.length&&citationOwner?.active&&(!result.sessionId||result.sessionId===sessionId)
        &&submittedRevision===draftStore.revision(sessionId)&&!draftStore.get(sessionId);
      const recoveryScope = recoverFailedSubmission({
        submittedScopeId: sessionId,
        resultSessionId: result.sessionId,
        content,
        attachmentNames: sentAttachments.map((attachment) => attachment.name),
        drafts: draftStore,
        attachments: attachmentStore,
      });
      if(restoreCards&&draftStore.get(recoveryScope)===content&&splitCitations(content,cards).matched){
        draftStore.setWithCitations(recoveryScope,content,cards);
      }
      if (sentAttachments.length > 0 && attachmentScopeRef.current === recoveryScope) {
        setAttachments((prev) => (prev.length === 0 ? sentAttachments : prev));
      }
    } else {
      attachmentStore.delete(sessionId);
      sentAttachments.forEach(revokeAttachmentPreview);
      for (const attachment of sentAttachments) reservedUploadNamesRef.current.delete(attachment.name);
    }
  };

  // Existing chats keep the usual attachment endpoint. New drafts register
  // the server receipt only after the exact upload has been acknowledged.
  // One worker drains a queue sequentially. New picker selections and paste
  // batches may append while it is running without replacing progress/cancel
  // state or racing writes to the same attachment path.
  const startUploadWorker = () => {
    if (uploadWorkerRef.current) return;
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setComposerError(null);
    let processed = 0;
    const worker = (async () => {
      while (!controller.signal.aborted) {
        const entry = uploadQueueRef.current.shift();
        setQueuedUploadCount(uploadQueueRef.current.length);
        if (!entry) break;
        const { file, uploadId, scopeId } = entry;
        setUploadState({
          filename: file.name,
          fileIndex: processed + 1,
          fileCount: processed + 1 + uploadQueueRef.current.length,
          fileSize: file.size,
          percent: null,
          phase: "uploading",
        });
        const wasTracked = attachmentStore.get(scopeId).includes(file.name);
        const staging=scopeId===DRAFT_SESSION_ID;
        if(!staging)attachmentStore.add(scopeId, file.name);
        try {
          const requestOptions:{signal:AbortSignal;onProgress:(p:UploadProgress)=>void}={
            signal: controller.signal,
            onProgress: (p) => {
              setUploadState((prev) =>
                prev && prev.filename === file.name
                  ? { ...prev, percent: p.percent, phase: p.phase }
                  : prev,
              );
            },
          };
          if(staging){
            await draftTickets.ready();
            const registered=await api.drafts.upload(uploadId,file,requestOptions);
            draftTickets.register(registered);
            attachmentStore.add(scopeId,file.name);
          }else{
            await api.sandbox.uploadFile(uploadId,`/attachments/${file.name}`,file,requestOptions);
          }
          const previewUrl = file.type.startsWith("image/")
            && typeof URL !== "undefined"
            && typeof URL.createObjectURL === "function"
            ? URL.createObjectURL(file)
            : undefined;
          const attachment: ComposerAttachment = {
            name: file.name,
            type: file.type || undefined,
            previewUrl,
          };
          if (attachmentScopeRef.current === scopeId) {
            setAttachments((prev) => {
              const existing = prev.find((item) => item.name === attachment.name);
              if (!existing) return [...prev, attachment];
              if (existing.previewUrl !== attachment.previewUrl) revokeAttachmentPreview(existing);
              return prev.map((item) => item.name === attachment.name ? attachment : item);
            });
          } else {
            revokeAttachmentPreview(attachment);
          }
        } catch (e) {
          if (!staging && !wasTracked) {
            attachmentStore.remove(scopeId, file.name);
            await api.sandbox.deleteFile(uploadId, `/attachments/${file.name}`).catch(() => undefined);
          }
          reservedUploadNamesRef.current.delete(file.name);
          if (isUploadAbortError(e)) {
            if(staging)setComposerError(zh?"已停止上传，未选中该附件。":"Upload stopped. The file is not selected.");
            break;
          }
          const msg = staging ? (zh?"暂存未确认，请重新选择。未移除其他文件。":"Upload unconfirmed. Select the file again. Other files were left intact.") : e instanceof Error ? e.message : String(e);
          setComposerError(t("chat.upload.failed", { msg }));
        } finally {
          pendingUploadKeysRef.current.delete(attachmentOperationKey(scopeId, file.name));
          processed += 1;
        }
      }
    })();
    uploadWorkerRef.current = worker;
    void worker.finally(() => {
      if (uploadWorkerRef.current !== worker) return;
      uploadWorkerRef.current = null;
      uploadAbortRef.current = null;
      setUploadState(null);
      setQueuedUploadCount(uploadQueueRef.current.length);
      if (fileInputRef.current) fileInputRef.current.value = "";
      // A file can be appended between the empty read and this finally block.
      if (uploadQueueRef.current.length > 0) startUploadWorker();
    });
  };

  const enqueueFiles = (files: FileList | readonly File[] | null): boolean => {
    if (!files || files.length === 0) return false;
    const uploadId = currentSession?.id ?? currentSandbox?.id;
    const scopeId = sessionId;
    if (!uploadId || !scopeId) return false;
    const list = Array.from(files);
    let accepted = 0;
    for (const file of list) {
      // Reject oversized attachments before any network I/O so the user sees
      // the limit instead of a proxy 413 / HTML error page.
      const sizeError = uploadSizeError(file.size);
      if (sizeError) {
        setComposerError(sizeError);
        continue;
      }
      if(scopeId===DRAFT_SESSION_ID){
        if(sendingDraft.current || isSending || removingAttachmentKeys.size || !draftFilename(file.name)){
          setComposerError(zh?"请选择普通文件名，等当前操作结束后再试。":"Use a regular file name and finish the current operation first.");
          continue;
        }
        const existing=attachmentStore.get(scopeId);
        const keys=Array.from(pendingUploadKeysRef.current);
        if(draftTickets.pending() || existing.length+keys.length>=20
          || existing.some(n=>nameKey(n)===nameKey(file.name))
          || keys.some(k=>nameKey(k)===nameKey(attachmentOperationKey(scopeId,file.name)))){
          setComposerError(zh?"草稿最多 20 个附件，文件名不可重复。请先核对未完成的发送。":"Up to 20 files per draft with distinct names. Resolve any pending send first.");
          continue;
        }
      }
      accepted += 1;
      reservedUploadNamesRef.current.add(file.name);
      pendingUploadKeysRef.current.add(attachmentOperationKey(scopeId, file.name));
      uploadQueueRef.current.push({ file, uploadId, scopeId });
    }
    if (accepted === 0) return false;
    setQueuedUploadCount(uploadQueueRef.current.length);
    setUploadState((current) => current
      ? { ...current, fileCount: current.fileIndex + uploadQueueRef.current.length }
      : current);
    startUploadWorker();
    return true;
  };

  const handleFilesChosen = (files: FileList | readonly File[] | null) => {
    enqueueFiles(files);
  };

  const cancelUpload = () => {
    for (const entry of uploadQueueRef.current) {
      reservedUploadNamesRef.current.delete(entry.file.name);
      pendingUploadKeysRef.current.delete(attachmentOperationKey(entry.scopeId, entry.file.name));
    }
    uploadQueueRef.current = [];
    setQueuedUploadCount(0);
    uploadAbortRef.current?.abort();
  };

  const handlePastedImages = (images: File[]): boolean => {
    if (!(currentSession?.id ?? currentSandbox?.id)) return false;
    const renamed = reservePastedImages(images, reservedUploadNamesRef.current);
    return enqueueFiles(renamed);
  };

  const removeAttachment = async (name: string) => {
    if (!sessionId) return;
    const scopeId = sessionId;
    const uploadId = currentSession?.id ?? currentSandbox?.id;
    if (!uploadId) return;
    const operationKey = attachmentOperationKey(scopeId, name);
    if (removingAttachmentKeys.has(operationKey) || (scopeId===DRAFT_SESSION_ID && (isSending || sendingDraft.current))) return;
    setRemovingAttachmentKeys((current) => new Set(current).add(operationKey));
    try {
      if(scopeId===DRAFT_SESSION_ID){
        const item=draftTickets.get(name);
        if(item){
          if(draftTickets.pending())throw new Error(zh?"请先核对上次发送。":"Check your last send first.");
          await api.drafts.remove(item);
          draftTickets.forget(item);
        }
        // An old unbound chip is unselected locally, never sent for deletion.
        attachmentStore.remove(scopeId,name);
        setComposerError(null);
        recheckDraft(n=>n+1);
      }else await deleteScopedAttachmentFile(
        attachmentStore,
        scopeId,
        name,
        () => api.sandbox.deleteFile(uploadId, `/attachments/${name}`),
      );
      reservedUploadNamesRef.current.delete(name);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setComposerError(t("chat.upload.removeFailed", { msg }));
    } finally {
      setRemovingAttachmentKeys((current) => {
        const next = new Set(current);
        next.delete(operationKey);
        return next;
      });
    }
  };

  // Writes to the draft store from non-text controls (slash command picks,
  // suggestion cards). PromptComposer never reads the draft, so these don't
  // pull it onto the keystroke render path.
  const setDraftFor = (value: string) => {
    if (!sessionId) return;
    const cards = draftStore.getCitations(sessionId);
    if (!cards.length) return draftStore.set(sessionId, value);
    const refs = workspaceReferenceStore.get(sessionId);
    const draft = splitDraftPayload(draftStore.get(sessionId), refs);
    if (draft.matched && splitCitations(draft.body, cards).matched) {
      draftStore.setWithCitations(sessionId, composeDraftPayload(composeCitations(value, cards), refs), cards);
    }
  };

  const handleProviderModelSelection = async (providerId: string, modelId: string) => {
    if (!isDraft) return;
    const provider = providerProfiles.find((item) => item.id === providerId);
    if (
      !provider ||
      !provider.models.includes(modelId) ||
      selectedModelStatus(provider, modelId) === "unavailable"
    ) return;
    const previousProvider = activeProvider;
    const previousModel = selectedModel;
    const previousThinking = thinkingLevel;
    const supportsReasoning = selectedModelSupportsReasoning(provider, modelId);
    // An explicit pick outranks any refresh still in flight (and any later
    // preference/health reply) until the save resolves one way or the other.
    selectProviderModel(provider, modelId);
    setThinkingLevel((current) => supportsReasoning ? (current === "off" ? "medium" : current) : "off");
    setComposerError(null);
    let switchedProvider = false;
    try {
      if (!provider.isActive) {
        await api.providers.setActive(provider.id);
        switchedProvider = true;
        markProviderActive(provider.id);
      }
      await api.settings.update({ model: modelId });
      await reloadConfig();
    } catch (error) {
      selectProviderModel(previousProvider, previousModel, { manual: false });
      setThinkingLevel(previousThinking);
      if (switchedProvider && previousProvider) {
        void api.providers.setActive(previousProvider.id).catch(() => {});
        markProviderActive(previousProvider.id);
      }
      const message = error instanceof Error ? error.message : String(error);
      setComposerError(t("chat.error.saveModel", { msg: message }));
    }
  };

  const handleThinkingLevelChange = async (next: ThinkingLevel) => {
    if (!reasoningSupported) return;
    const previous = thinkingLevel;
    setThinkingLevel(next);
    setComposerError(null);
    if (!currentSession) return;
    try {
      await updateSessionThinking(currentSession.id, next);
    } catch (error) {
      setThinkingLevel(previous);
      setComposerError(error instanceof Error ? error.message : String(error));
    }
  };

  const focusComposerAtEnd = () => {
    requestAnimationFrame(() => {
      const input = document.getElementById("prompt-input") as HTMLTextAreaElement | null;
      if (!input) return;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  };

  // Recovery controls must not copy a previously shared summary into the
  // persistent draft or send it again without a fresh selection and review.
  const handwrittenPart=(prompt:string)=>prompt.split(/\n\n(?:A · )?【(?:本地文件|合成示例|公开示例|公开实测) · 本机计算】/u,1)[0];
  const editFailedPrompt = (prompt: string) => {
    prompt=handwrittenPart(prompt);
    if (!sessionId) return;
    if (!writeRecoveryDraft(
      draftStore,
      sessionId,
      prompt,
      () => window.confirm(t("chat.errorRecovery.replaceDraft")),
    )) return;
    focusComposerAtEnd();
  };

  const retryFailedPrompt = async (prompt: string) => {
    if(handwrittenPart(prompt)!==prompt||measurements().current){
      editFailedPrompt(prompt);
      setComposerError("请重新核对本次问题和数据。");
      return;
    }
    if (!canSend || workActive?.active === true) return;
    const result = await sendPrompt(prompt, {
      resources: resourcesForRequest(resourceSelection, resourcesDirty),
      thinkingLevel: reasoningSupported ? thinkingLevel : "off",
    });
    if (!result.ok && sessionId && draftStore.get(sessionId).trim().length === 0) {
      draftStore.set(sessionId, prompt);
    }
  };

  /** Open whichever model control is mounted (main composer or #494 fallback). */
  const openModelPicker = () => {
    const trigger = document.querySelector<HTMLButtonElement>(
      ".provider-model-control__trigger, .model-select .custom-select__trigger",
    );
    trigger?.focus();
    trigger?.click();
  };

  const changeModelForFailedPrompt = (prompt?: string) => {
    if(prompt)prompt=handwrittenPart(prompt);
    if (prompt && !writeRecoveryDraft(
      draftStore,
      DRAFT_SESSION_ID,
      prompt,
      () => window.confirm(t("chat.errorRecovery.replaceDraft")),
    )) return;
    startDraftSession();
    // Existing sessions freeze provider/model. Move the failed prompt into a
    // new draft, then open whichever model control is present (main or #494).
    requestAnimationFrame(() => requestAnimationFrame(openModelPicker));
  };

  /**
   * Context-budget failures cannot be retried in the same conversation. Reuse
   * the existing draft path (no new backend call): start an empty conversation
   * and keep the failed prompt in the composer so it is not retyped.
   */
  const startNewChatForFailedPrompt = (prompt?: string) => {
    if(prompt)prompt=handwrittenPart(prompt);
    if (prompt && !writeRecoveryDraft(
      draftStore,
      DRAFT_SESSION_ID,
      prompt,
      () => window.confirm(t("chat.errorRecovery.replaceDraft")),
    )) return;
    startDraftSession();
    requestAnimationFrame(focusComposerAtEnd);
  };

  const sentWaitActive = Boolean(sentWait && sentWait.sessionId === sessionId);
  const statusLines = resolveComposerStatus({
    runError: error,
    operationError: composerError,
    stagingError,
    providerLoadFailed: providerNotice.kind === "load-failed",
    providerSelectionMissing:
      providerNotice.kind === "choose-model" || providerNotice.kind === "add-provider",
    historyLoadFailed: Boolean(historyLoadError),
    canSend,
    draftModelUnavailable,
    sandboxRunning: sandboxStatus === "running",
    isConnected,
    reconnecting: !isConnected && currentSession?.id
      ? everConnectedSessionsRef.current.has(currentSession.id)
      : false,
    awaitingFirstEvent: sentWaitActive,
    silentForMs: sentWaitActive && sentWaitSlow ? SENT_WAIT_SLOW_MS : 0,
  });

  const stopCurrentRun = () => {
    setSentWait((current) => reduceSentWait(current, { type: "stopped" }));
    void interruptCurrent();
  };

  const recoveryBusy = !canSend || workActive?.active === true;
  const showEmptyLayout = !hasMessages && !pendingHistory;
  const initialHistory = isRefreshingMessages && !!currentSession && !messages.length && !historyLoadError;
  return (
    <section
      ref={promptRegionRef}
      className={`prompt-home ${hasMessages || initialHistory ? "prompt-home--active" : ""}`}
      aria-labelledby={showEmptyLayout ? "prompt-heading" : undefined}
      aria-label={hasMessages ? t(askTakeover ? "chat.awaitingAnswer" : "chat.aria.newPrompt") : showEmptyLayout ? undefined : t("chat.aria.newPrompt")}
      tabIndex={-1}
    >
      <div className="prompt-home__inner">
        {providerNotice.kind === "load-failed" ? (
          <div className="composer-notice" role="alert" data-testid="provider-load-failed">
            <CircleAlert aria-hidden="true" className="composer-notice__icon" size={16} />
            <span className="composer-notice__text">
              {t(providerNotice.hasCachedList
                ? "chat.provider.refreshFailed"
                : "chat.provider.loadFailed")}
              {providerNotice.detail ? (
                <details>
                  <summary>{t("chat.system.details")}</summary>
                  <code>{providerNotice.detail}</code>
                </details>
              ) : null}
            </span>
            {/* Stays mounted while retrying; success returns focus after the notice leaves. */}
            <button
              type="button"
              className="composer-notice__cta"
              aria-busy={providerNotice.busy}
              aria-disabled={providerNotice.busy}
              data-testid="provider-load-retry"
              onClick={(event) => {
                if (providerNotice.busy) return;
                rememberComposerRetryFocus(rememberProviderRetryFocus, event.currentTarget, composerFormRef.current, promptRegionRef.current);
                void retryProviderLoad();
              }}
            >
              {t(providerNotice.busy ? "chat.provider.retrying" : "chat.provider.retry")}
            </button>
          </div>
        ) : !hasMessages && providerNotice.kind === "add-provider" && showAddProviderBanner ? (
          <div className="composer-notice composer-notice--setup" role="alert" data-testid="no-provider-banner">
            <CircleAlert aria-hidden="true" className="composer-notice__icon" size={16} />
            <span className="composer-notice__text">{t("chat.noProvider.banner")}</span>
            <button
              type="button"
              className="composer-notice__cta"
              onClick={(event) => onOpenProviderSettings?.(event.currentTarget)}
            >
              {t("chat.noProvider.cta")}
            </button>
          </div>
        ) : !hasMessages && providerNotice.kind === "choose-model" ? (
          <div className="composer-notice composer-notice--setup" role="status" data-testid="choose-model-notice">
            <CircleAlert aria-hidden="true" className="composer-notice__icon" size={16} />
            <span className="composer-notice__text">{t("chat.provider.chooseModel")}</span>
            <button
              type="button"
              className="composer-notice__cta"
              onClick={openModelPicker}
            >
              {t("chat.modelControl.select")}
            </button>
          </div>
        ) : null}

        {/* History load state for the ACTIVE session. Independent of the provider
            notices above and of run/fatal errors below — a failed transcript
            fetch is a data-load problem, not a new runtime error card, and the
            messages already on screen (SSE / optimistic / cached) stay put. */}
        {historyLoadError ? (
          <HistoryLoadNotice
            error={historyLoadError}
            updateRequired={historyUpdateRequired}
            hasMessages={hasMessages}
            isRefreshingMessages={isRefreshingMessages}
            localMode={runtimeConfig.localMode}
            onRetry={() => void refreshMessages()}
            onRetryFocus={(trigger) => {
              rememberComposerRetryFocus(rememberHistoryRetryFocus, trigger, composerFormRef.current, promptRegionRef.current);
            }}
            t={t}
          />
        ) : isRefreshingMessages && currentSession ? (
          <div className={initialHistory ? "message-stack history-pending" : "sr-only"} role="status" data-testid="history-loading">
            <span className="sr-only">{t("chat.history.loading")}</span>
            {!messages.length && <LoadingShape kind="history" />}
          </div>
        ) : null}

        {showEmptyLayout ? (
          <h1 id="prompt-heading">
            {currentSession && !isUntitledSessionTitle(currentSession.title)
              ? t("chat.startInConversation")
              : t("chat.heading")}
          </h1>
        ) : null}

        {showEmptyLayout && onboarding.visible ? (
          <OnboardingCard
            steps={onboarding.steps}
            onAddProvider={(trigger) => onOpenProviderSettings?.(trigger)}
            onFocusComposer={focusComposerFromOnboarding}
            onDismiss={dismissOnboarding}
            t={t}
          />
        ) : null}

        {hasMessages ? (
          <MessageStream
            citationOwner={citationOwner}
            messages={visibleMessages}
            autoScroll
            scrollKey={sessionId ?? undefined}
            showTiming
            turnTiming={turnTiming}
            runningAgents={runningAgents}
            tasks={tasks}
            sessionId={currentSession?.id}
            groupExpertActivity
            onRetryCancel={stopCurrentRun}
            onRetryMessage={(prompt) => void retryFailedPrompt(prompt)}
            onEditMessage={editFailedPrompt}
            onChangeModel={changeModelForFailedPrompt}
            onOpenProviderSettings={onOpenProviderSettings}
            onNewChat={startNewChatForFailedPrompt}
            recoveryBusy={recoveryBusy}
            workspaceFileSessionId={currentSession?.id}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
          />
        ) : null}

        {hasMessages && researchProgress && <ResearchTeamProgress progress={researchProgress} />}

        {isAgentRunning || lastAssistantStreaming ? (
          <div className="agent-running-toast" role="status" aria-live="polite">
            <span className="agent-running-toast__dot" />
            <span className="agent-running-toast__label">
              {(() => {
                // While an ask_user request is unanswered the run is not
                // "working" — it is parked on the user. Saying so keeps the
                // toast honest; Stop, the timers and the question controls
                // below are untouched.
                if (askTakeover) return t("chat.awaitingAnswer");
                const label = runningToastLabel(workingAgentNames, "、", retryingAgent);
                return t(label.key, label.vars);
              })()}
            </span>
            {hasActiveScripts ? null : (
              <div className="agent-running-toast__actions">
                {wrapUpTarget && isConnected && !historyLoadError && !askTakeover ? (
                  <button
                    className="agent-running-toast__wrap-up"
                    type="button"
                    onClick={() => void wrapUpCurrent(wrapUpTarget.id)}
                    disabled={isWrappingUp || isInterrupting}
                    aria-label={t("chat.aria.wrapUpTarget", { name: workspaceAgentName(wrapUpTarget.name, t) })}
                    title={t("chat.aria.wrapUpTarget", { name: workspaceAgentName(wrapUpTarget.name, t) })}
                  >
                    <Hand size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span>{isWrappingUp ? t("chat.wrappingUp") : t("chat.wrapUpTarget", { name: workspaceAgentName(wrapUpTarget.name, t) })}</span>
                  </button>
                ) : null}
                <button
                  className="agent-running-toast__stop"
                  type="button"
                  onClick={stopCurrentRun}
                  disabled={isInterrupting}
                  aria-label={t("chat.aria.stop")}
                  title={t("chat.aria.stop")}
                >
                  <Square size={12} strokeWidth={1.75} fill="currentColor" aria-hidden="true" />
                  <span>{isInterrupting ? t("chat.stoppingTask") : t("chat.stopTask")}</span>
                </button>
              </div>
            )}
          </div>
        ) : null}

        <RunningScriptsPanel
          messages={visibleMessages}
          activeTools={activeTools}
          onStopScript={(id) => void interruptTool(id)}
          onStopTask={stopCurrentRun}
          isStoppingTask={isInterrupting}
          stoppingToolIds={interruptingToolIds}
        />

        {(wrapUpNotice || (!isConnected && currentSession?.id && everConnectedSessionsRef.current.has(currentSession.id))) ? (
          <RunProgress
            notice={wrapUpNotice}
            reconnecting={!isConnected && currentSession?.id !== undefined && everConnectedSessionsRef.current.has(currentSession.id)}
          />
        ) : null}

        {queuedPrompts.length > 0 ? (
          <div className="composer-queue" role="status" aria-live="polite">
            <span className="composer-queue__label">{t("chat.queue.label")}</span>
            {queuedPrompts.map((prompt) => (
              <div className="composer-queue__item" key={prompt.id} title={prompt.content}>
                <span className="agent-running-toast__dot" />
                <span>{prompt.content}</span>
              </div>
            ))}
          </div>
        ) : null}

        {inactiveAsk ? (
          <div className="composer-notice" role="status" data-testid="ask-user-inactive">
            <CircleAlert aria-hidden="true" className="composer-notice__icon" size={16} />
            <span className="composer-notice__text">{t("chat.ask.inactive")}</span>
          </div>
        ) : null}

        {askTakeover ? (
          <AskUserComposer
            view={askTakeover}
            onSubmit={(requestId, answer) => void respondToInput(requestId, answer)}
          />
        ) : (
        <form ref={composerFormRef} className="composer" aria-label={t("chat.aria.newPrompt")} tabIndex={-1} onSubmit={handleSubmit}>
          {showResourceChips ? (
            <div className="composer__resource-chips-wrap">
              <div
                aria-label={t("chat.resources.selectedAria")}
                className={`composer__resource-chips ${resourceChipsExpanded ? "is-expanded" : ""}`}
              >
                {resourceChipView.visible.map((chip) => (
                  <ResourceChip
                    chip={chip}
                    key={chip.key}
                    onRemove={() => removeResourceChip(chip.tab, chip.id)}
                    t={t}
                  />
                ))}
              </div>
              {resourceChipView.hidden > 0 ? (
                <button
                  className="composer__resource-expand"
                  onClick={() => setResourceChipsExpanded(true)}
                  type="button"
                >
                  {t("chat.resources.more", { count: resourceChipView.hidden })}
                </button>
              ) : resourceChipsExpanded && resourceChips.length > 6 ? (
                <button
                  className="composer__resource-expand"
                  onClick={() => setResourceChipsExpanded(false)}
                  type="button"
                >
                  {t("chat.resources.collapse")}
                </button>
              ) : null}
            </div>
          ) : null}
          {sessionId===selectionState.scope&&<MeasurementBar review={review} begin={beginReview} close={()=>openReview(null)}
            confirm={()=>void confirm()} problem={review?issueFor(review):""} zh={zh}/>}
          <ComposerInput
            zh={zh}
            sessionId={sessionId}
            placeholder={composerPlaceholder}
            ariaLabel={t("chat.srAsk")}
            mentionSources={mentionSources}
            onPasteImages={handlePastedImages}
          />

          {attachments.length > 0 || uploadState ? (
            <div className="composer__attachments" aria-label={t("chat.aria.attachFile")}>
              <span className="composer__attachments-label">
                <Paperclip size={12} strokeWidth={1.75} />
                {t("chat.attachments.label")}
              </span>
              {attachments.map((attachment) => (
                <span className="composer__chip composer__chip--attachment" key={attachment.name}>
                  {attachment.previewUrl ? (
                    <img
                      className="composer__attachment-preview"
                      src={attachment.previewUrl}
                      alt=""
                    />
                  ) : (
                    <Paperclip size={14} strokeWidth={1.75} />
                  )}
                  <span className="composer__chip-name">{attachment.name}</span>
                  <button
                    type="button"
                    className="composer__chip-remove"
                    aria-label={t("chat.aria.removeAttachment")}
                    onClick={() => void removeAttachment(attachment.name)}
                    disabled={sessionId
                      ? removingAttachmentKeys.has(attachmentOperationKey(sessionId, attachment.name))
                        || pendingUploadKeysRef.current.has(attachmentOperationKey(sessionId, attachment.name))
                      : true}
                  >
                    <X size={14} strokeWidth={1.75} />
                  </button>
                </span>
              ))}
              {uploadState ? (
                <div className="composer__upload-progress">
                  <UploadProgressBar
                    filename={uploadState.filename}
                    fileIndex={uploadState.fileIndex}
                    fileCount={uploadState.fileCount}
                    fileSize={uploadState.fileSize}
                    percent={uploadState.percent}
                    phase={uploadState.phase}
                    onCancel={cancelUpload}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {currentSession && !pendingAsk && !review && !isDraft ? (
            <TaskDeliveryBar key={currentSession.id}
              sessionId={currentSession.id}
              en={!zh}
              enabled={canSend && !isInterrupting && !isWrappingUp && !historyLoadError && !isRefreshingMessages}
              blocked={!!(attachments.length || uploading || selectionState.current || selectionState.incoming ||
                selectionState.offer || selectionState.sending)}
            />
          ) : null}

          <div className="composer__toolbar">
            <div className="composer__tools">
              {/*
                issue #47: 添加上下文 (Plus) has no picker yet — hidden until the
                context-attachment flow exists. The chat.aria.attachContext i18n
                key is kept. Re-add the Plus lucide import when restoring this.
              <IconButton label={t("chat.aria.attachContext")}>
                <Plus size={18} />
              </IconButton>
              */}
              {/*
                #47: file upload. The button lives here in the left tool cluster
                (not the send cluster, which composerSendTools.test.tsx guards
                against an upload control under #160). The hidden <input> is
                clicked programmatically; chosen files upload to the workspace
                root and are announced to the agent on send.
              */}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                style={{ display: "none" }}
                onChange={(e) => void handleFilesChosen(e.target.files)}
              />
              <IconButton
                label={t("chat.aria.attachFile")}
                title={t("chat.upload.hint", { limit: formatUploadSize(DEFAULT_UPLOAD_MAX_BYTES) })}
                onClick={() => fileInputRef.current?.click()}
                disabled={!currentSandbox}
              >
                <Paperclip size={16} strokeWidth={1.75} />
              </IconButton>
              <SessionResourcesControl
                catalog={resourceCatalog}
                onOpenChange={setResourcesOpen}
                onOpenSettings={onOpenSettings
                  ? (trigger) => onOpenSettings("mcp", trigger)
                  : undefined}
                onSelectionChange={persistResourceSelection}
                selection={resourceSelection}
              />
              <SessionToolTogglesControl
                onSelectionChange={persistResourceSelection}
                selection={resourceSelection}
              />
              {onOpenSettings ? (
                <button
                  className="composer-quick-link"
                  aria-label={t("chat.resources.moreSettings")}
                  title={t("chat.resources.moreSettings")}
                  onClick={(event) => onOpenSettings("mcp", event.currentTarget)}
                  type="button"
                >
                  <Settings2 size={16} strokeWidth={1.75} aria-hidden="true" />
                </button>
              ) : null}
              {SHOW_SLASH_COMMANDS && slashCommands.length > 0 && (
                <div className="command-picker" ref={commandsRef}>
                  <IconButton
                    label={t("chat.command")}
                    onClick={() => setShowCommands((s) => !s)}
                    className={`command-trigger ${showCommands ? "is-active" : ""}`}
                  >
                    <span>{t("chat.command")}</span>
                  </IconButton>
                  {showCommands && (
                    <div
                      className="command-picker__menu"
                      ref={menuRef}
                      style={menuPos ? { top: menuPos.top, left: menuPos.left } : { top: -9999, left: -9999 }}
                    >
                      {slashCommands.map((cmd) => (
                        <button
                          key={cmd}
                          className="command-picker__option"
                          type="button"
                          onClick={() => {
                            setDraftFor(cmd);
                            setShowCommands(false);
                          }}
                        >
                          {cmd}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/*
              issue #47: 语音输入 (Mic) had no capture/permission flow and was
              never shipped; #160 removed the file-upload (Paperclip) button that
              also lived in this cluster (upload was never a supported feature).
              The send cluster is now just the model picker + send button.
            */}
            <ComposerSendTools
              modelControl={
                hasMessages && providerNotice.kind === "add-provider" && onOpenProviderSettings ? (
                  <button
                    className="provider-model-control__trigger"
                    aria-haspopup="dialog"
                    title={t("chat.noProvider.cta")}
                    disabled={!modelPickerEnabled}
                    onClick={(event) => onOpenProviderSettings(event.currentTarget)}
                    type="button"
                  >
                    <Settings2 size={16} strokeWidth={1.75} aria-hidden="true" />
                    <span className="provider-model-control__model is-placeholder">{t("chat.noProvider.cta")}</span>
                  </button>
                ) : (
                  <ProviderModelControl
                    disabled={!modelPickerEnabled}
                    isDraft={isDraft}
                    modelId={selectedModel}
                    onManageProviders={onOpenProviderSettings}
                    onSelectModel={handleProviderModelSelection}
                    onThinkingLevelChange={handleThinkingLevelChange}
                    providerId={activeProvider?.id}
                    providers={providerProfiles}
                    reasoningSupported={reasoningSupported}
                    thinkingLevel={reasoningSupported ? thinkingLevel : "off"}
                  />
                )
              }
              sendButton={
                <ComposerSendButton
                  sessionId={sessionId}
                  canSend={canSend}
                  label={t("chat.aria.send")}
                />
              }
            />
          </div>

        </form>
        )}

        {isDraft && draftTickets.pending() && !isSending && (
          <div className="composer-status" role="status">
            {zh?"上次创建尚待核对。请先查对话列表，原样重试可复用上次请求。":"Check the last creation in your chat list. Retry unchanged to reuse the same request."}
            <button type="button" disabled={uploading} onClick={()=>{draftTickets.finish();recheckDraft(n=>n+1);}}>
              {zh?"已核对，放弃重试":"Checked, discard retry"}
            </button>
          </div>
        )}
        {isDraft && draftTickets.separate() && !persistedAttachmentNames.length && (
          <div className="composer-status" role="status">
            {zh?"没有带入其他标签的附件。如有需要，请重新选择。":"Attachments from another tab were left there. Re-select files if needed."}
          </div>
        )}
        {isDraft && persistedAttachmentNames.some(name=>draftTickets.get(name)) && (
          <div className="composer-status" role="status">{draftTickets.canReload()
            ? (zh?"草稿附件仅在本标签刷新可恢复。关闭后请重新选择。":"Reload this tab to keep draft attachments. Re-select files after closing it.")
            : (zh?"本标签无法保存登记，刷新或关闭前请保留原件。":"This tab cannot retain attachment details. Keep your originals before closing or reloading.")}</div>
        )}
        {isDraft && stagingError && <button className="composer-status" type="button" onClick={()=>recheckDraft(n=>n+1)}>
          {zh?"重新核对草稿":"Recheck draft"}
        </button>}
        {agentDirError ? <AgentDirErrorNotice info={agentDirError} t={t} /> : null}

        {/* One line per genuine problem, plus at most one blocked-send hint —
            never a generic "connecting…" on top of a specific error. */}
        {statusLines.map((line) => (
          <div className={`composer-status ${line.tone === "error" ? "composer-status--error" : ""}`} data-testid={`composer-status-${line.id}`} key={line.id} role={line.tone === "error" ? "alert" : "status"}>
            {line.tone === "error" && isTechnicalComposerError(line.text) ? <div className="composer-technical-error">
              <span>{t(composerErrorSummaryKey(line.id))}</span>
              <details><summary>{t("chat.system.details")}</summary><pre>{line.text}</pre></details>
            </div> : line.tone === "error" ? line.text : t(line.messageKey)}
          </div>
        ))}

        {showEmptyLayout && displayedSuggestions.length > 0 ? <div className="suggestions" aria-label={t("chat.aria.suggested")}>
          {displayedSuggestions.map(({ task, short, Icon }) => (
            <button
              aria-label={task}
              className="suggestion-row"
              disabled={!sessionId}
              key={task}
              onClick={() => setDraftFor(task)}
              title={task}
              type="button"
            >
              <span className="suggestion-row__icon">
                <Icon aria-hidden="true" size={18} strokeWidth={1.75} />
              </span>
              <span className="suggestion-row__label">{short}</span>
            </button>
          ))}
        </div> : null}
      </div>
    </section>
  );
}
