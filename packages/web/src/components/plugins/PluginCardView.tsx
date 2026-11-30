import { CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import type { InstalledPlugin, MarketplaceEntry } from "@brainpilot/plugin-sdk";
import type { Locale } from "../../i18n/types";
import type { TranslateVars } from "../../i18n/translate";
import type { PluginRuntimeSummary } from "./pluginCatalog";
import { pluginCapabilityIcon, pluginKindIcon } from "./pluginIcons";
import {
  capabilityLabelKey,
  pluginCapabilityTags,
  pluginDisplayName,
  pluginPrimaryAction,
  pluginPurpose,
  pluginViewStatus,
  primaryActionLabelKey,
  statusLabelKey,
} from "./pluginCatalog";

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
 * A catalogue card. Deliberately restricted to icon, localized name, one-line
 * purpose, capability tags, state and a single primary control — version,
 * publisher and ecosystem source live in the detail dialog.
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
  const tags = pluginCapabilityTags(entry);
  const visibleTags = tags.slice(0, 2);
  const overflow = Math.max(0, tags.length - visibleTags.length);
  const incompatible = status === "incompatible";
  const actionDisabled = busy || (incompatible && action === "enable") || (action === "install" && !entry.latestCompatibleVersion);
  const stateClass = incompatible
    ? "is-incompatible"
    : status === "runtime-failed"
      ? "is-incompatible"
      : status === "enabled"
        ? "is-enabled"
        : "";

  return (
    <article className="plugin-card">
      <button
        aria-label={`${name} · ${t("marketplace.details")}`}
        className="plugin-card__details-trigger"
        onClick={() => onOpenDetails(entry.manifest.id)}
        title={t("marketplace.details")}
        type="button"
      >
        <span className="sr-only">{name} · {t("marketplace.details")}</span>
      </button>
      <div className="plugin-card__head">
        <div className="plugin-card__icon plugin-card__icon--plugins"><Icon size={22} /></div>
        <div className="plugin-card__identity">
          <div>
            <h2>{name}</h2>
            {entry.verified ? <ShieldCheck aria-label={t("marketplace.verified")} className="plugin-card__verified" size={16} /> : null}
          </div>
        </div>
      </div>
      <p className="plugin-card__description">{purpose}</p>
      {visibleTags.length ? (
        <div className="plugin-card__capabilities">
          {visibleTags.map((tag) => {
            const TagIcon = pluginCapabilityIcon(tag);
            return (
              <span className="plugin-card__capability" key={tag}>
                <TagIcon aria-hidden="true" size={12} />
                {t(capabilityLabelKey(tag))}
              </span>
            );
          })}
          {overflow > 0 ? <span>{t("marketplace.card.moreCapabilities", { count: overflow })}</span> : null}
        </div>
      ) : null}
      <div className="plugin-card__meta">
        <span className={`plugin-card__state ${stateClass}`}>
          {status === "enabled" ? <CheckCircle2 size={13} /> : null}
          {t(statusLabelKey(status))}
        </span>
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
            {busy ? <Loader2 className="is-spinning" size={14} /> : action === "enabled" ? <CheckCircle2 size={14} /> : null}
            {t(primaryActionLabelKey(action))}
          </button>
        </div>
      </div>
    </article>
  );
}
