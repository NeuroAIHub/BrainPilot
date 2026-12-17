import { AlertTriangle, Info, MessageSquarePlus, OctagonAlert, Pencil, RefreshCw, Settings2, SlidersHorizontal, XCircle } from "lucide-react";
import { isDurableWriteDenialText } from "@brainpilot/protocol";
import type { SystemMessageView } from "../../contracts/backend";
import { classifyProviderFailure, providerFailureMessageKey } from "../../contexts/errorRecovery";
import { useT } from "../../i18n/useT";
import { workspaceRestorePresentation } from "./workspaceRestorePresentation";
import { compactionPresentation } from "./compactionPresentation";
import { displayAgentName } from "./agentName";

export interface SystemMessageRecoveryProps {
  failedPrompt?: string;
  busy?: boolean;
  onRetry?: (prompt: string) => void;
  onEdit?: (prompt: string) => void;
  onChangeModel?: (prompt?: string) => void;
  onOpenProviderSettings?: () => void;
  /** Start a fresh conversation (optionally carrying the failed prompt). */
  onNewChat?: (prompt?: string) => void;
}

/**
 * 修正6 — system_message bubble. Renders a `system_message` event (level
 * info|warning|error|fatal) as a 4-level styled inline bubble in the
 * conversation stream. `fatal` gets the emphasized red treatment; `details`
 * (debug) is revealed on expand.
 */
export function SystemMessageBubble({
  view,
  failedPrompt,
  busy = false,
  onRetry,
  onEdit,
  onChangeModel,
  onOpenProviderSettings,
  onNewChat,
}: { view: SystemMessageView } & SystemMessageRecoveryProps) {
  const t = useT();
  const level = view.level;
  const restorePresentation = workspaceRestorePresentation(view, t);
  const Icon =
    level === "fatal" ? OctagonAlert :
    level === "error" ? XCircle :
    level === "warning" ? AlertTriangle :
    Info;
  const labelKey =
    level === "fatal" ? "chat.system.fatal" :
    level === "error" ? "chat.system.error" :
    level === "warning" ? "chat.system.warning" :
    "chat.system.info";
  const category = view.terminal ? classifyProviderFailure(view) : null;
  const compaction = category ? null : compactionPresentation(view, t);
  // Provider 400/5xx responses keep their short status headline. A generic
  // "run failed" title would hide the one fact the user can act on; the
  // provider's own reason renders as a one-line hint below it.
  const providerHeadline = /请求被拒绝（\d{3}）/.exec(view.message ?? "")?.[0] ?? null;
  const showProviderHint = Boolean(
    view.hint && providerHeadline && (category === null || category === "unknown"),
  );
  const baseMessage = category
    ? category === "unknown" && providerHeadline
      ? providerHeadline
      : t(providerFailureMessageKey(category))
    : providerHeadline ?? restorePresentation?.message ?? compaction?.message ?? view.message;
  // Feedback 07 — a failed/blocked step must say why. Some events carry no
  // reason at all; an icon plus "错误" alone is not an explanation.
  const missingReason =
    (level === "warning" || level === "error" || level === "fatal")
    && !(baseMessage ?? "").trim();
  // Feedback 06 — write-denied gets product language instead of the runtime's
  // English denial, which embeds a container path the user cannot use. Events
  // persisted before that code existed still say TOOL_FAILED, so history replay
  // recognizes the same denial text through the shared protocol predicate.
  // The card is fully explained by its main line; it has no expandable details.
  const writeDenied = !category && (
    view.code === "TOOL_WRITE_DENIED"
    || (view.code === "TOOL_FAILED" && isDurableWriteDenialText(view.details))
  );
  const message = writeDenied
    ? t("chat.system.writeDenied")
    : missingReason
      ? t("chat.system.noReason")
      : baseMessage;
  const details = writeDenied
    ? undefined
    : compaction?.details ?? view.details ?? (category ? view.message : undefined);
  const agentLabel = displayAgentName(view.agent, t);
  const canRetry = Boolean(
    category
    && category !== "context"
    && view.recoverable
    && category !== "auth"
    && category !== "model"
    && category !== "noProvider"
    && category !== "balance"
    && category !== "toolName"
    && failedPrompt
    && onRetry,
  );
  const canEdit = Boolean(category && category !== "context" && failedPrompt && onEdit);
  const canChangeModel = (category === "model" || category === "toolName") && Boolean(onChangeModel);
  const canOpenSettings = Boolean(
    onOpenProviderSettings
    && (category === "auth" || category === "noProvider" || category === "balance"),
  );
  const canStartNewChat = category === "context" && Boolean(onNewChat);

  return (
    <div
      className={`system-message system-message--${level}${level === "fatal" ? " system-message--emphasis" : ""}`}
      role={level === "error" || level === "fatal" ? "alert" : "status"}
      data-testid="system-message"
      data-level={level}
    >
      <div className="system-message__head">
        <Icon size={18} strokeWidth={1.75} className="system-message__icon" aria-hidden="true" />
        <span className="system-message__label">{restorePresentation?.title ?? t(labelKey)}</span>
        {agentLabel ? <span className="system-message__agent">{agentLabel}</span> : null}
      </div>
      <p className="system-message__text">{message}</p>
      {showProviderHint ? <p className="system-message__hint">{view.hint}</p> : null}
      {writeDenied ? (
        <p className="system-message__hint">{t("chat.system.writeDeniedHint")}</p>
      ) : null}
      {category ? (
        <div className="system-message__actions" aria-label={t("chat.errorRecovery.actions")}>
          {canRetry ? (
            <button disabled={busy} onClick={() => onRetry?.(failedPrompt!)} type="button">
              <RefreshCw aria-hidden="true" size={16} />
              <span>{t("chat.errorRecovery.retry")}</span>
            </button>
          ) : null}
          {canEdit ? (
            <button disabled={busy} onClick={() => onEdit?.(failedPrompt!)} type="button">
              <Pencil aria-hidden="true" size={16} />
              <span>{t("chat.errorRecovery.edit")}</span>
            </button>
          ) : null}
          {canStartNewChat ? (
            <button disabled={busy} onClick={() => onNewChat?.(failedPrompt)} type="button">
              <MessageSquarePlus aria-hidden="true" size={16} />
              <span>{t("chat.errorRecovery.newChat")}</span>
            </button>
          ) : null}
          {canChangeModel ? (
            <button disabled={busy} onClick={() => onChangeModel?.(failedPrompt)} type="button">
              <SlidersHorizontal aria-hidden="true" size={16} />
              <span>{t("chat.errorRecovery.changeModel")}</span>
            </button>
          ) : null}
          {canOpenSettings ? (
            <button disabled={busy} onClick={onOpenProviderSettings} type="button">
              <Settings2 aria-hidden="true" size={16} />
              <span>{t("chat.errorRecovery.providerSettings")}</span>
            </button>
          ) : null}
        </div>
      ) : null}
      {details ? (
        <details className="system-message__details">
          <summary>{t("chat.system.details")}</summary>
          <pre>{details}</pre>
        </details>
      ) : null}

    </div>
  );
}
