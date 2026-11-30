import type { ReactNode } from "react";
import { AlertTriangle, Loader2, Package, RefreshCw } from "lucide-react";
import { tg } from "../../i18n/translate";

/**
 * Shared loading / failure / empty strip for Settings sections.
 *
 * Every independently-loaded section shows the same shape in the same place:
 * one explanatory line plus one control. During the initial load the control
 * is present but inert (aria-disabled), so the layout does not jump when the
 * request fails; the transport detail stays in the tooltip instead of becoming
 * the visible sentence. The empty tone reuses the same geometry so the plugin
 * catalogue does not grow a second, slightly different state component.
 */
export function SettingsSectionState({
  status,
  message,
  detail,
  retryLabel,
  onRetry,
  onRetryClick,
  icon,
}: {
  status: "loading" | "error" | "empty";
  message: string;
  detail?: string | null;
  retryLabel: string;
  onRetry: () => void;
  /** Lets a section record which control opened the retry before focus moves. */
  onRetryClick?: (trigger: HTMLButtonElement) => void;
  /** Optional glyph for empty states; loading/error keep the original layout. */
  icon?: ReactNode;
}) {
  const pending = status === "loading";
  return (
    <div
      className={`settings-section-state ${pending ? "is-loading" : status === "empty" ? "is-empty" : "is-error"}`}
      role={status === "error" ? "alert" : "status"}
    >
      {icon || status === "empty" ? (
        <span aria-hidden="true" className="settings-section-state__icon">
          {icon ?? <Package size={32} aria-hidden="true" />}
        </span>
      ) : status === "error" ? (
        <AlertTriangle size={20} aria-hidden="true" />
      ) : (
        <Loader2 className="spin" size={20} aria-hidden="true" />
      )}
      <span>{message}</span>
      <button
        className="settings-button settings-button--ghost"
        type="button"
        aria-disabled={pending}
        aria-busy={pending}
        onClick={(event) => {
          if (pending) return;
          onRetryClick?.(event.currentTarget);
          onRetry();
        }}
      >
        <RefreshCw aria-hidden="true" className={pending ? "spin" : undefined} size={16} />
        {retryLabel}
      </button>
      {detail ? (
        <details className="settings-section-state__technical">
          <summary>{tg("settings.section.technical")}</summary>
          <code>{detail}</code>
        </details>
      ) : null}
    </div>
  );
}
