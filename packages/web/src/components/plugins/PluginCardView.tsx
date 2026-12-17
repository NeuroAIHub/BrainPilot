import { ArrowUpCircle, CheckCircle2, Download, Loader2, Power, ShieldCheck } from "lucide-react";
import type { InstalledPlugin, MarketplaceEntry } from "@brainpilot/plugin-sdk";
import type { Locale } from "../../i18n/types";
import type { TranslateVars } from "../../i18n/translate";
import type { PluginRuntimeSummary } from "./pluginCatalog";
import { pluginKindIcon } from "./pluginIcons";
import {
  pluginDisplayName,
  pluginCapabilityTags,
  capabilityLabelKey,
  statusLabelKey,
  pluginPrimaryAction,
  pluginPurpose,
  pluginViewStatus,
  primaryActionLabelKey,
} from "./pluginCatalog";
import "./resourceClean.css";

type Translator = (key: string, vars?: TranslateVars) => string;
type PluginUpdate = { updateAvailable?: boolean; latestVersion?: string };

interface PluginCardViewProps {
  entry: MarketplaceEntry;
  installed?: InstalledPlugin;
  update?: PluginUpdate | null;
  runtime?: PluginRuntimeSummary | null;
  locale: Locale;
  t: Translator;
  busy?: boolean;
  onOpenDetails: (id: string) => void;
  onInstall: (id: string) => void;
  onUpdate: (id: string) => void;
  onToggle: (trigger: HTMLElement, id: string, enabled: boolean) => void;
}

/**
 * One library row. Icon, name, one-line purpose and a single action; version,
 * publisher and capabilities live in the detail dialog.
 */
export function PluginCardView({
  entry,
  installed,
  update,
  runtime,
  locale,
  t,
  busy = false,
  onOpenDetails,
  onInstall,
  onUpdate,
  onToggle,
}: PluginCardViewProps) {
  const name = pluginDisplayName(entry, locale);
  const purpose = pluginPurpose(entry, locale);
  const status = pluginViewStatus(entry, installed, runtime);
  const action = pluginPrimaryAction(entry, installed, update);
  const Icon = pluginKindIcon(entry.manifest.kind ?? "plugin");
  const capabilities = pluginCapabilityTags(entry).map((tag) => t(capabilityLabelKey(tag)));
  const detailLabel = [name, ...capabilities, t("marketplace.details")].join(" · ");
  const incompatible = status === "incompatible";
  const warning = incompatible || status === "runtime-failed" || (action === "install" && !entry.latestCompatibleVersion);
  const actionDisabled = busy || (incompatible && action === "enable") || (action === "install" && !entry.latestCompatibleVersion);

  return (
    <article className="plugin-card plugin-card--clean">
      <button
        aria-label={detailLabel}
        className="plugin-card__details-trigger"
        onClick={() => onOpenDetails(entry.manifest.id)}
        title={detailLabel}
        type="button"
      >
        <span className="sr-only">{t("marketplace.details")}</span>
      </button>
      <div className="plugin-card__icon">
        <Icon size={17} strokeWidth={1.75} aria-hidden="true" />
      </div>
      <div className="plugin-card__content">
        <h2 className="plugin-card__title">
          {name}
          {entry.verified ? (
            <span
              aria-label={t("marketplace.verified")}
              className="plugin-card__verified"
              role="img"
              title={t("marketplace.verified")}
            >
              <ShieldCheck aria-hidden="true" size={14} strokeWidth={1.75} />
            </span>
          ) : null}
        </h2>
        <p className="plugin-card__description">{purpose}</p>
        {warning && (
          <span className="plugin-card__attention">
            {t(statusLabelKey(status === "runtime-failed" ? status : "incompatible"))}
          </span>
        )}
      </div>
      <div className="plugin-card__actions">
        <button
          aria-label={action === "enabled" ? t("marketplace.primary.disableHint") : undefined}
          aria-pressed={action === "enabled" ? true : undefined}
          className={`plugin-card__button ${action === "enabled" && status !== "runtime-failed" ? "plugin-card__button--state" : ""}`}
          data-plugin-toggle-id={entry.manifest.id}
          data-plugin-trust-trigger-id={entry.manifest.id}
          disabled={actionDisabled}
          onClick={(event) => {
            if (action === "install") onInstall(entry.manifest.id);
            else if (action === "update") onUpdate(entry.manifest.id);
            else if (action === "enable") onToggle(event.currentTarget, entry.manifest.id, true);
            else onToggle(event.currentTarget, entry.manifest.id, false);
          }}
          title={action === "enabled" ? t("marketplace.primary.disableHint") : undefined}
          type="button"
        >
          {busy ? <Loader2 className="is-spinning" size={15} strokeWidth={1.75} aria-hidden="true" /> : (status === "runtime-failed" && action === "enabled") ? <Power size={15} strokeWidth={1.75} aria-hidden="true" /> : action === "enabled" ? <CheckCircle2 size={15} strokeWidth={1.75} aria-hidden="true" /> : action === "install" ? <Download size={15} strokeWidth={1.75} aria-hidden="true" /> : action === "update" ? <ArrowUpCircle size={15} strokeWidth={1.75} aria-hidden="true" /> : <Power size={15} strokeWidth={1.75} aria-hidden="true" />}
          {(status === "runtime-failed" && action === "enabled") ? t("marketplace.primary.disableHint") : t(primaryActionLabelKey(action))}
        </button>
      </div>
    </article>
  );
}
