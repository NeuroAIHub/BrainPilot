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
import "./resourceQuiet.css";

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
 * A catalogue card. Compact: icon, name, purpose and action only.
 * Capabilities, version, publisher and source moved to detail dialog.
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
    <article className="plugin-card plugin-card--quiet">
      <button
        aria-label={detailLabel}
        className="plugin-card__details-trigger"
        onClick={() => onOpenDetails(entry.manifest.id)}
        title={detailLabel}
        type="button"
      >
        <span className="sr-only">{name} · {t("marketplace.details")}</span>
      </button>
      <div className="plugin-card__head">
        <div className="plugin-card__icon plugin-card__icon--plugins"><Icon size={20} /></div>
        <div className="plugin-card__identity">
          <div>
            <h2>
              {name}
              {entry.verified ? (
                <span
                  aria-label={t("marketplace.verified")}
                  className="plugin-card__verified"
                  role="img"
                  title={t("marketplace.verified")}
                >
                  <ShieldCheck aria-hidden="true" size={13} />
                </span>
              ) : null}
            </h2>
          </div>
        </div>
      </div>
      <p className="plugin-card__description">{purpose}</p>
      <div className="plugin-card__meta">
        {warning && (
          <span className="plugin-card__attention">
            {t(statusLabelKey(status === "runtime-failed" ? status : "incompatible"))}
          </span>
        )}
        <div className="plugin-card__actions">
          <button
            aria-label={action === "enabled" ? t("marketplace.primary.disableHint") : undefined}
            aria-pressed={action === "enabled" ? true : undefined}
            className={`plugin-card__button ${action === "enabled" ? "plugin-card__button--state" : ""}`}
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
            {busy ? <Loader2 className="is-spinning" size={16} /> : action === "enabled" ? <CheckCircle2 size={16} /> : action === "install" ? <Download size={16} /> : action === "update" ? <ArrowUpCircle size={16} /> : <Power size={16} />}
            {t(primaryActionLabelKey(action))}
          </button>
        </div>
      </div>
    </article>
  );
}
