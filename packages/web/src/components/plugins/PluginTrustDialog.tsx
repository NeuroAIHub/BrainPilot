import type { RefObject } from "react";
import { AlertTriangle, ShieldCheck, X } from "lucide-react";
import type { MarketplaceEntry } from "@brainpilot/plugin-sdk";
import type { Locale } from "../../i18n/types";
import type { TranslateVars } from "../../i18n/translate";
import {
  isKnownPermissionKey,
  permissionKeys,
  pluginDisplayName,
} from "./pluginCatalog";

type Translator = (key: string, vars?: TranslateVars) => string;

interface PluginTrustDialogProps {
  entry: MarketplaceEntry;
  locale: Locale;
  t: Translator;
  cancelRef: RefObject<HTMLButtonElement>;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Confirmation shown before a plugin that may run code on this machine is
 * enabled. Cancel is the focused default; the caller traps focus and restores
 * it to the control that opened the dialog.
 */
export function PluginTrustDialog({
  entry,
  locale,
  t,
  cancelRef,
  onCancel,
  onConfirm,
}: PluginTrustDialogProps) {
  const name = pluginDisplayName(entry, locale);
  const permissions = permissionKeys(entry.manifest.permissions);

  return (
    <div className="plugin-detail-layer plugin-trust-layer">
      <section
        aria-labelledby="plugin-trust-title"
        aria-describedby="plugin-trust-description"
        aria-modal="true"
        className="plugin-detail plugin-trust-dialog"
        role="dialog"
      >
        <header className="plugin-detail__header">
          <div className="plugin-restart-dialog__icon"><ShieldCheck size={18} strokeWidth={1.75} aria-hidden="true" /></div>
          <div>
            <h2 id="plugin-trust-title">{t("marketplace.trust.title")}</h2>
            <span>{name} · {entry.publisher}</span>
          </div>
        </header>
        <div className="plugin-detail__body">
          <div className="plugin-detail__warning">
            <AlertTriangle size={15} strokeWidth={1.75} aria-hidden="true" />
            <span id="plugin-trust-description">{t("marketplace.executionTrustConfirm")}</span>
          </div>
          {permissions.length ? (
            <ul className="plugin-detail__permissions">
              {permissions.map((label) => (
                <li key={label}>{isKnownPermissionKey(label) ? t(label) : t("marketplace.details.unknownPermission", { code: label })}</li>
              ))}
            </ul>
          ) : (
            <p>{t("marketplace.details.noAccess")}</p>
          )}
        </div>
        <footer className="plugin-detail__actions">
          <button ref={cancelRef} className="plugin-card__button plugin-card__button--ghost" onClick={onCancel} type="button">
            <X size={15} strokeWidth={1.75} aria-hidden="true" />{t("marketplace.trust.cancel")}
          </button>
          <button className="plugin-card__button" onClick={onConfirm} type="button">
            <ShieldCheck size={15} strokeWidth={1.75} aria-hidden="true" />{t("marketplace.trust.confirm")}
          </button>
        </footer>
      </section>
    </div>
  );
}
