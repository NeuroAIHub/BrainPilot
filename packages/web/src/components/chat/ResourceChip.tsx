import { X } from "lucide-react";
import type { SessionResourceTab } from "./sessionResources";
import { toolFailureReason } from "./sessionResources";

export interface ComposerResourceChip {
  key: string;
  id: string;
  name: string;
  tab: SessionResourceTab;
  runtimeState?: "failed";
  runtimeError?: string;
}

/** One selected-resource chip; a failed external tool keeps a status dot. */
export function ResourceChip({
  chip,
  onRemove,
  t,
}: {
  chip: ComposerResourceChip;
  onRemove: () => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  const failureReason = chip.runtimeState === "failed"
    ? toolFailureReason(chip.runtimeError, t)
    : null;
  const failureLabel = failureReason === null
    ? null
    : t("chat.resources.tool.failedWithReason", { reason: failureReason });
  return (
    <span className="composer__resource-chip">
      <span className="composer__chip-name">{chip.name}</span>
      {failureLabel ? (
        <span
          aria-label={failureLabel}
          className="composer__chip-status"
          role="img"
          title={failureLabel}
        >
          <span aria-hidden="true" className="composer__chip-status-dot is-failed" />
        </span>
      ) : null}
      <button
        aria-label={t("chat.resources.remove", { name: chip.name })}
        className="composer__chip-remove"
        onClick={onRemove}
        type="button"
      >
        <X size={12} strokeWidth={1.75} />
      </button>
    </span>
  );
}
