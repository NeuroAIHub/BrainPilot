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
 * session (or the next expert spawn) without a restart. Already-running
 * agents keep the tool list they were given at creation time — restart the
 * backend to force the change onto them. Spelled out via
 * `settings.builtinTools.restartHint`.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Wrench } from "lucide-react";
import { api } from "../../utils/api";
import { useT } from "../../i18n/useT";
import { SettingsSectionState } from "./SettingsSectionState";
import { DetailsSection } from "../primitives/DetailsSection";
import {
  TOGGLEABLE_TOOL_NAMES,
  type ToggleableToolName,
  type ToolToggles,
} from "../../contracts/backend";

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
    <div className="settings-subsection">
      <h4 className="settings-section__title"><Wrench size={20} aria-hidden="true" />{t("settings.builtinTools.title")}</h4>

      {loadStatus !== "ready" ? (
        <SettingsSectionState
          status={loadStatus}
          message={t(loadStatus === "loading" ? "settings.builtinTools.loading" : "settings.builtinTools.loadFailed")}
          detail={loadError}
          retryLabel={t("settings.section.retry")}
          onRetry={() => void load()}
        />
      ) : null}

      <div className="settings-group">
        {TOGGLEABLE_TOOL_NAMES.map((name) => {
          const enabled = isEnabled(name);
          const isSaving = savingName === name;
          const inputId = `builtin-tool-${name}`;
          return (
            <div className="settings-toggle-row-wrap" key={name}>
              <label
                className="settings-toggle-row"
                htmlFor={inputId}
                aria-busy={isSaving || undefined}
              >
                <span className="settings-toggle-row__text">
                  <span>{t(`settings.builtinTools.tool.${name}.title`)}</span>
                  <small>{t(`settings.builtinTools.tool.${name}.desc`)}</small>
                </span>
                {isSaving ? (
                  <Loader2 size={16} className="spin" aria-hidden />
                ) : (
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={enabled}
                    disabled={loadStatus !== "ready"}
                    onChange={(e) => void handleToggle(name, e.target.checked)}
                  />
                )}
              </label>
            </div>
          );
        })}
      </div>

      <p className="kb-field-hint" style={{ marginTop: 12 }}>
        {t("settings.builtinTools.restartHint")}
      </p>

      <DetailsSection className="settings-subsection__tech" summary={t("settings.builtinTools.techDetails")}>
        <p>{t("settings.builtinTools.techIntro")}</p>
        <dl className="settings-technical-list">
          <div>
            <dt><code>skill_search</code></dt>
            <dd>{t("settings.builtinTools.techId.skill_search")}</dd>
          </div>
          <div>
            <dt><code>get_domain_knowledge_local</code></dt>
            <dd>{t("settings.builtinTools.techId.get_domain_knowledge_local")}</dd>
          </div>
        </dl>
        <p>{t("settings.builtinTools.techPaperIndex")}</p>
      </DetailsSection>

      {error ? (
        <div className="settings-note settings-note--error" role="alert" style={{ marginTop: 8 }}>
          <p>{t("settings.builtinTools.saveFailedShort")}</p>
          <DetailsSection summary={t("settings.builtinTools.techDetails")}>
            <code>{error}</code>
          </DetailsSection>
        </div>
      ) : null}
    </div>
  );
}
