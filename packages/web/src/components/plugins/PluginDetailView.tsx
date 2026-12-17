import type { RefObject } from "react";
import { AlertTriangle, ArrowUpCircle, CheckCircle2, Download, ExternalLink, Loader2, Power, RotateCcw, ShieldCheck, Trash2, X } from "lucide-react";
import type { InstalledPlugin, MarketplaceEntry } from "@brainpilot/plugin-sdk";
import type { Locale } from "../../i18n/types";
import type { TranslateVars } from "../../i18n/translate";
import { pluginKindIcon } from "./pluginIcons";
import {
  isKnownPermissionKey,
  permissionKeys,
  pluginCapabilityTags,
  pluginDisplayName,
  pluginEnvironmentLabelKey,
  pluginPrimaryAction,
  pluginPurpose,
  pluginRuntimeRequirements,
  pluginTasks,
  shouldConfirmEnable,
  statusLabelKey,
  primaryActionLabelKey,
  type PluginRuntimeSummary,
} from "./pluginCatalog";
import { pluginViewStatus } from "./pluginCatalog";
import "./resourceClean.css";

type Translator = (key: string, vars?: TranslateVars) => string;
type PluginUpdate = {
  updateAvailable?: boolean;
  latestVersion?: string;
  previousVersion?: string;
  releaseNotes?: string;
};

interface PluginDetailViewProps {
  entry: MarketplaceEntry;
  installed?: InstalledPlugin;
  update?: PluginUpdate | null;
  locale: Locale;
  t: Translator;
  busy?: boolean;
  runtime?: PluginRuntimeSummary | null;
  onClose: () => void;
  onInstall: (id: string) => void;
  onUpdate: (id: string) => void;
  onUninstall: (trigger: HTMLElement, id: string) => void;
  onRollback: (id: string) => void;
  onToggle: (trigger: HTMLElement, id: string, enabled: boolean) => void;
  dialogRef?: RefObject<HTMLElement>;
}

function versionText(value: string | undefined, fallback: string): string {
  return value ?? fallback;
}

/**
 * Detail dialog: purpose and permissions up front, technical metadata in the
 * collapsed "Advanced" section. Capability tags stay here since rows hide them.
 */
export function PluginDetailView({
  entry,
  installed,
  update,
  locale,
  t,
  busy = false,
  runtime,
  onClose,
  onInstall,
  onUpdate,
  onUninstall,
  onRollback,
  onToggle,
  dialogRef,
}: PluginDetailViewProps) {
  const name = pluginDisplayName(entry, locale);
  const Icon = pluginKindIcon(entry.manifest.kind ?? "plugin");
  const status = pluginViewStatus(entry, installed, runtime);
  const action = pluginPrimaryAction(entry, installed, update);
  const permissions = entry.manifest.permissions ?? [];
  const permissionLabels = permissionKeys(permissions);
  const tasks = pluginTasks(entry, locale);
  const incompatible = status === "incompatible";
  const repositoryUrl = entry.repositoryUrl ?? entry.homepage;
  const unsupported = installed?.unsupported ?? entry.unsupported ?? [];
  const executesLocalCode = installed?.executesLocalCode ?? shouldConfirmEnable(entry);
  const requirements = pluginRuntimeRequirements(entry, locale);
  const environments = entry.manifest.environments ?? [];
  const compatibility = installed?.compatibility ?? entry.compatibility;
  const actionDisabled = busy || (incompatible && action === "enable") || (action === "install" && !entry.latestCompatibleVersion);

  return (
    <div className="plugin-detail-layer">
      <section ref={dialogRef} aria-labelledby="plugin-detail-title" aria-modal="true" className="plugin-detail plugin-detail--clean" role="dialog" tabIndex={-1}>
        <header className="plugin-detail__header">
          <div className="plugin-card__icon">
            <Icon size={19} strokeWidth={1.75} aria-hidden="true" />
          </div>
          <div>
            <h2 id="plugin-detail-title">{name}</h2>
            <span className="plugin-detail__subtitle">
              {t(statusLabelKey(status))}
              {entry.verified ? <> · <ShieldCheck aria-hidden="true" size={13} strokeWidth={1.75} />{t("marketplace.verified")}</> : null}
              {entry.status === "test" ? <> · {t("marketplace.testPlugin")}</> : null}
            </span>
            {compatibility?.declared ? (
              <span className="plugin-detail__compat">
                {t("marketplace.requiresBrainPilot", { range: compatibility.requiredRange ?? "?" })}
              </span>
            ) : null}
          </div>
          <button className="plugin-detail__close" onClick={onClose} aria-label={t("marketplace.close")} title={t("marketplace.close")} type="button">
            <X size={16} strokeWidth={1.75} aria-hidden="true" />
            <span className="sr-only">{t("marketplace.close")}</span>
          </button>
        </header>
        <div className="plugin-detail__body">
          <section>
            <h3>{t("marketplace.details.whatItDoes")}</h3>
            <p>{pluginPurpose(entry, locale)}</p>
            {tasks.length ? <ul className="plugin-detail__tasks">{tasks.map((task) => <li key={task}>{task}</li>)}</ul> : null}
          </section>

          <section>
            <h3>{t("marketplace.details.whatItAccesses")}</h3>
            {executesLocalCode ? (
              <div className="plugin-detail__warning">
                <AlertTriangle size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>{t("marketplace.details.localCodeWarning")}</span>
              </div>
            ) : null}
            {permissionLabels.length ? (
              <ul className="plugin-detail__permissions">
                {permissionLabels.map((label) => (
                  <li key={label}>
                    {isKnownPermissionKey(label) ? t(label) : t("marketplace.details.unknownPermission", { code: label })}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t("marketplace.details.noAccess")}</p>
            )}
            {unsupported.length ? (
              <details className="plugin-detail__disclosure plugin-detail__disclosure--warning">
                <summary>{t("marketplace.details.unsupportedCount", { count: unsupported.length })}</summary>
                <div className="plugin-detail__chips">{unsupported.map((item) => <span key={item}>{item}</span>)}</div>
              </details>
            ) : null}
          </section>

          {update?.previousVersion ? (
            <div className="plugin-detail__rollback">
              <button className="plugin-card__button plugin-card__button--ghost" disabled={busy} onClick={() => onRollback(entry.manifest.id)} type="button">
                <RotateCcw size={15} strokeWidth={1.75} aria-hidden="true" />{t("marketplace.rollback")} · v{update.previousVersion}
              </button>
            </div>
          ) : null}

          <details className="plugin-detail__disclosure">
            <summary>{t("marketplace.details.advanced")}</summary>
            <dl className="plugin-detail__facts">
              <div><dt>{t("marketplace.details.currentVersion")}</dt><dd>{versionText(installed?.activeVersion, t("marketplace.details.notInstalled"))}</dd></div>
              <div><dt>{t("marketplace.details.latestVersion")}</dt><dd>{entry.manifest.version}</dd></div>
              <div><dt>{t("marketplace.details.publisher")}</dt><dd>{entry.publisher}</dd></div>
              {repositoryUrl ? (
                <div>
                  <dt>{t("marketplace.details.repository")}</dt>
                  <dd><a href={repositoryUrl} rel="noreferrer" target="_blank">{repositoryUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")} <ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" /></a></dd>
                </div>
              ) : null}
              {entry.upstreamRef ? <div><dt>{t("marketplace.details.upstreamBranch")}</dt><dd>{entry.upstreamRef}</dd></div> : null}
              {entry.upstreamCommit ? <div><dt>{t("marketplace.details.upstreamCommit")}</dt><dd><code>{entry.upstreamCommit}</code></dd></div> : null}
              {entry.manifest.protocols ? (
                <div><dt>{t("marketplace.details.protocols")}</dt><dd>{Object.entries(entry.manifest.protocols).map(([protocol, version]) => `${protocol} v${version}`).join(" · ")}</dd></div>
              ) : null}
              <div><dt>{t("marketplace.details.compatibility")}</dt><dd>{compatibility?.declared ? compatibility.requiredRange ?? "?" : t("marketplace.compatibilityUndeclared")}</dd></div>
              {entry.license ? <div><dt>{t("marketplace.details.license")}</dt><dd>{entry.license}</dd></div> : null}
              <div><dt>{t("marketplace.details.identifier")}</dt><dd>{entry.manifest.id}</dd></div>
              <div><dt>{t("marketplace.details.type")}</dt><dd>{t(`marketplace.kind.${entry.manifest.kind ?? "plugin"}`)}</dd></div>
            </dl>
            {environments.length || requirements.length || compatibility?.issues.length ? (
              <section className="plugin-detail__runtime">
                <h4>{t("marketplace.details.runtime")}</h4>
                {environments.length ? (
                  <div className="plugin-detail__chips">
                    {environments.map((item) => {
                      const labelKey = pluginEnvironmentLabelKey(item);
                      return (
                        <span key={item}>
                          {labelKey ? t("marketplace.details.permissionMeaning", { code: item, meaning: t(labelKey) }) : item}
                        </span>
                      );
                    })}
                  </div>
                ) : null}
                {requirements.length ? <ul>{requirements.map((item) => <li key={item}>{item}</li>)}</ul> : null}
                {compatibility?.issues.length ? <ul>{compatibility.issues.map((issue, index) => <li key={`${issue.code}-${index}`}>{issue.message}</li>)}</ul> : null}
              </section>
            ) : null}
            {permissions.length ? (
              <div className="plugin-detail__chips" aria-label={t("marketplace.details.permissions")}>
                {permissions.map((item) => {
                  const label = permissionKeys([item])[0]!;
                  return (
                    <span key={item}>
                      {isKnownPermissionKey(label)
                        ? t("marketplace.details.permissionMeaning", { code: item, meaning: t(label) })
                        : item}
                    </span>
                  );
                })}
              </div>
            ) : null}
            {update?.releaseNotes ? (
              <section>
                <h4>{t("marketplace.details.releaseNotes")}</h4>
                <p>{update.releaseNotes}<small className="plugin-detail__original">{t("marketplace.details.originalText")}</small></p>
              </section>
            ) : null}
            {entry.releases?.length ? (
              <div className="plugin-detail__releases">
                {entry.releases.map((release) => (
                  <article key={release.version}>
                    <div><strong>v{release.version}</strong><time dateTime={release.publishedAt}>{release.publishedAt ? new Date(release.publishedAt).toLocaleDateString() : ""}</time></div>
                    <p>{release.releaseNotes}<small className="plugin-detail__original">{t("marketplace.details.originalText")}</small></p>
                  </article>
                ))}
              </div>
            ) : null}
          </details>
        </div>
        <footer className="plugin-detail__actions">
          {installed ? (
            <button
              className="plugin-card__button plugin-card__button--danger"
              data-plugin-uninstall-trigger-id={entry.manifest.id}
              disabled={busy}
              onClick={(event) => onUninstall(event.currentTarget, entry.manifest.id)}
              type="button"
            >
              <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />{t("marketplace.uninstall")}
            </button>
          ) : null}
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
        </footer>
      </section>
    </div>
  );
}
