/**
 * Shared loading / failure strip for Settings sections.
 *
 * Every independently-loaded section shows the same shape in the same place:
 * one explanatory line plus one Retry control. During the initial load the
 * control is present but inert (aria-disabled), so the layout does not jump
 * when the request fails; the transport detail stays in the tooltip instead of
 * becoming the visible sentence.
 */
export function SettingsSectionState({
  status,
  message,
  detail,
  retryLabel,
  onRetry,
  onRetryClick,
}: {
  status: "loading" | "error";
  message: string;
  detail?: string | null;
  retryLabel: string;
  onRetry: () => void;
  /** Lets a section record which control opened the retry before focus moves. */
  onRetryClick?: (trigger: HTMLButtonElement) => void;
}) {
  const pending = status === "loading";
  return (
    <div
      className={`settings-section-state ${pending ? "is-loading" : "is-error"}`}
      role={pending ? "status" : "alert"}
    >
      <span title={detail ?? undefined}>{message}</span>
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
        {retryLabel}
      </button>
    </div>
  );
}
