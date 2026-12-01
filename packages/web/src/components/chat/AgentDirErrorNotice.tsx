import { CircleAlert } from "lucide-react";
import { useState } from "react";
import type { AgentDirErrorDetails } from "../../utils/api";
import { copyTextToClipboard } from "../../utils/copyToClipboard";

/** Stable code mirrored from the runtime's pi-agent-dir error. */
export const PI_AGENT_DIR_NOT_WRITABLE = "PI_AGENT_DIR_NOT_WRITABLE";

/**
 * Plain-text diagnostics for the clipboard. Deliberately contains only the
 * code, the config path and the filesystem reason — never credential contents.
 */
export function agentDirDiagnostics(info: AgentDirErrorDetails): string {
  return [
    `code: ${PI_AGENT_DIR_NOT_WRITABLE}`,
    `path: ${info.path}`,
    `reason: ${info.reason}`,
    info.detail ? `detail: ${info.detail}` : "",
  ].filter((line) => line.length > 0).join("\n");
}

type CopyFn = (text: string) => Promise<{ ok: boolean }>;

/**
 * User-facing recovery notice for PI_AGENT_DIR_NOT_WRITABLE. The primary line
 * says what happened and what to do; the raw message stays in collapsed
 * details, and one click copies a key-free diagnostic payload for support.
 */
export function AgentDirErrorNotice({
  info,
  t,
  copy = copyTextToClipboard as CopyFn,
}: {
  info: AgentDirErrorDetails;
  t: (key: string, vars?: Record<string, string | number>) => string;
  copy?: CopyFn;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const diagnostics = agentDirDiagnostics(info);
  const label = state === "copied"
    ? t("chat.agentDir.copied")
    : state === "failed"
      ? t("chat.agentDir.copyFailed")
      : t("chat.agentDir.copyDiagnostics");

  return (
    <div className="composer-notice" role="alert" data-testid="agent-dir-error">
      <CircleAlert aria-hidden="true" className="composer-notice__icon" size={16} />
      <span className="composer-notice__text">
        {t("chat.agentDir.unwritable", { path: info.path })}
        <br />
        <small>{t("chat.agentDir.hint")}</small>
        <details>
          <summary>{t("chat.system.details")}</summary>
          <code>{diagnostics}</code>
        </details>
      </span>
      <button
        type="button"
        className="composer-notice__cta"
        data-testid="agent-dir-copy"
        onClick={async () => {
          try {
            const result = await copy(diagnostics);
            setState(result.ok ? "copied" : "failed");
          } catch {
            setState("failed");
          }
        }}
      >
        {label}
      </button>
    </div>
  );
}
