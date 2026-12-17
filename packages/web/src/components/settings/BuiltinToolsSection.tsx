/**
 * On/off toggles for the three user-controllable Pi-native SystemTools:
 *   - skill_search
 *   - get_domain_knowledge_local
 *   - search_papers_local
 *
 * Rendered as a section at the top of the "工具" (formerly "MCP") tab in
 * SettingsDialog, above the MCP servers list. Independent from MCP —
 * these are Pi-native tools, not MCP transports.
 *
 * Persistence model: each toggle flip immediately PUTs {name: bool} to
 * /api/tool-toggles (partial-merge write). The runtime reads the file on
 * every agent creation, so a change here takes effect on the next new
 * session (or the next expert spawn). Already-running assistants keep the
 * tool list they were given at creation time; there is nothing to restart.
 * Spelled out via `settings.builtinTools.scopeHint`.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle, Loader2 } from "lucide-react";
import { api } from "../../utils/api";
import { useT } from "../../i18n/useT";
import { SettingsSectionState } from "./SettingsSectionState";
import { DetailsSection } from "../primitives/DetailsSection";
import {
  TOGGLEABLE_TOOL_NAMES,
  type ToggleableToolName,
  type ToolToggles,
} from "../../contracts/backend";
import { deriveKbReadiness, type KbReadiness } from "./kbReadiness";

// `undefined` in the state means "not yet loaded" (initial mount); once the
// GET resolves we swap in the fetched partial object (missing keys = enabled).
type ToggleState = ToolToggles | null | undefined;

export function BuiltinToolsSection() {
  const t = useT();
  const [state, setState] = useState<ToggleState>(undefined);
  const [savingName, setSavingName] = useState<ToggleableToolName | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadStatus, setLoadStatus] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestRef = useRef(0);

  // KB readiness for search_papers_local tool
  const [kbReadiness, setKbReadiness] = useState<KbReadiness | null>(null);
  const [kbChecking, setKbChecking] = useState(true);

  // Initial fetch and Retry share the same path, so the loading and failure
  // presentations are identical (one line + Retry) wherever it is triggered.
  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setLoadStatus("loading");
    setLoadError(null);
    try {
      const data = await api.toolToggles.get();
      if (request !== requestRef.current) return;
      setState(data);
      setLoadStatus("ready");
    } catch (err) {
      if (request !== requestRef.current) return;
      setLoadError(err instanceof Error ? err.message : t("settings.builtinTools.loadFailed"));
      setState(null); // stop showing the spinner
      setLoadStatus("error");
    }
  }, [t]);

  useEffect(() => {
    void load();
    return () => {
      requestRef.current += 1;
    };
  }, [load]);

  // Load KB readiness on mount for search_papers_local status
  useEffect(() => {
    const checkKbReadiness = async () => {
      setKbChecking(true);
      try {
        const [invResult, statusResult] = await Promise.all([
          api.kb.inventory().catch(() => null),
          api.kb.status().catch(() => null),
        ]);

        if (invResult && statusResult) {
          const readiness = deriveKbReadiness(
            {
              pdfsOnDisk: invResult.inventory.pdfsOnDisk,
              vectors: invResult.inventory.vectors,
              consistency: invResult.inventory.consistency,
            },
            {
              readyToBuild: statusResult.environment.readyToBuild ?? false,
            },
          );
          setKbReadiness(readiness);
        } else {
          setKbReadiness(null);
        }
      } catch {
        setKbReadiness(null);
      } finally {
        setKbChecking(false);
      }
    };
    void checkKbReadiness();
  }, []);

  const isEnabled = (name: ToggleableToolName): boolean => {
    if (!state) return true; // pre-load: assume default-on so the UI matches
    return state[name] !== false;
  };

  const handleToggle = async (name: ToggleableToolName, next: boolean) => {
    setError(null);
    setSavingName(name);
    // Optimistic update — the PUT is idempotent so we can flip the UI
    // immediately and revert on failure.
    const prev = state;
    setState((current) => ({ ...(current ?? {}), [name]: next }));
    try {
      const merged = await api.toolToggles.update({ [name]: next });
      setState(merged);
    } catch (err) {
      // Rollback on failure. Surface the reason so the user knows the flip
      // didn't persist.
      setState(prev);
      setError(
        t("settings.builtinTools.saveFailed", {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setSavingName(null);
    }
  };

  return (
    <div className="settings-subsection builtin-tools">
      <h4 className="settings-section__title">{t("settings.builtinTools.title")}</h4>

      <p className="settings-note builtin-tools__scope">
        {t("settings.builtinTools.scopeHint")}
      </p>

      {loadStatus !== "ready" ? (
        <SettingsSectionState
          status={loadStatus}
          message={t(loadStatus === "loading" ? "settings.builtinTools.loading" : "settings.builtinTools.loadFailed")}
          detail={loadError}
          retryLabel={t("settings.section.retry")}
          onRetry={() => void load()}
        />
      ) : null}

      <div className="builtin-tools__list">
        {TOGGLEABLE_TOOL_NAMES.map((name) => {
          const enabled = isEnabled(name);
          const isSaving = savingName === name;
          const inputId = `builtin-tool-${name}`;
          const title = t(`settings.builtinTools.tool.${name}.title`);
          const showKbStatus = name === "search_papers_local";
          // Both knowledge-base tools read only local files; skill_search does not.
          const localOnly = name !== "skill_search";
          const notReadyKey = kbReadiness?.overall === "empty"
            ? "settings.builtinTools.readiness.empty"
            : kbReadiness?.overall === "stale"
              ? "settings.builtinTools.readiness.stale"
              : kbReadiness?.overall === "need_env"
                ? "settings.builtinTools.readiness.needEnv"
                : "settings.builtinTools.readiness.needBuild";

          return (
            <article className="builtin-tool-row" key={name}>
              <div className="builtin-tool-row__copy">
                <label htmlFor={inputId}>
                  <strong>{title}</strong>
                </label>
                {localOnly ? (
                  <span className="builtin-tool-scope">{t("settings.builtinTools.localOnly")}</span>
                ) : null}
                <span className="builtin-tool-row__desc">{t(`settings.builtinTools.tool.${name}.desc`)}</span>
                {showKbStatus ? (
                  <div className="builtin-tool-kb-status">
                    {kbChecking ? (
                      <span className="builtin-tool-kb-status__item builtin-tool-kb-status__item--muted">
                        <Loader2 size={14} className="spin" aria-hidden />
                        {t("settings.builtinTools.readiness.checking")}
                      </span>
                    ) : kbReadiness === null ? (
                      // Either probe failed: say only that we don't know. Never
                      // guess at availability from half the picture.
                      <span className="builtin-tool-kb-status__item builtin-tool-kb-status__item--muted">
                        <AlertCircle size={14} aria-hidden />
                        {t("settings.builtinTools.availabilityUnknown")}
                      </span>
                    ) : kbReadiness.readyToQuery ? (
                      <span className="builtin-tool-kb-status__item builtin-tool-kb-status__item--ok">
                        <CheckCircle size={14} aria-hidden />
                        {t("settings.builtinTools.readiness.ready")}
                      </span>
                    ) : (
                      <span className="builtin-tool-kb-status__item builtin-tool-kb-status__item--warn">
                        <AlertCircle size={14} aria-hidden />
                        {t(notReadyKey)}
                        {" · "}
                        <span className="builtin-tool-kb-status__link">
                          {t("settings.builtinTools.readiness.goToKb")}
                        </span>
                      </span>
                    )}
                  </div>
                ) : null}
              </div>
              <span
                className="builtin-tool-control"
                aria-busy={isSaving || undefined}
              >
                {isSaving ? <Loader2 size={16} className="spin" aria-hidden /> : null}
                <input
                  id={inputId}
                  type="checkbox"
                  checked={enabled}
                  disabled={loadStatus !== "ready"}
                  title={title}
                  aria-label={title}
                  onChange={(e) => void handleToggle(name, e.target.checked)}
                />
              </span>
            </article>
          );
        })}
      </div>

      {error ? (
        <div className="settings-note settings-note--error" role="alert" style={{ marginTop: 12 }}>
          {t("settings.builtinTools.saveFailedShort")}
          <DetailsSection summary={t("settings.builtinTools.techDetails")}>
            <code style={{ fontSize: "12px", wordBreak: "break-all" }}>{error}</code>
          </DetailsSection>
        </div>
      ) : null}
    </div>
  );
}
