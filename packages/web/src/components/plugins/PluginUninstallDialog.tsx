import type { RefObject } from "react";
import { AlertTriangle, Trash2, X } from "lucide-react";
import type { MarketplaceEntry } from "@brainpilot/plugin-sdk";
import type { Locale } from "../../i18n/types";
import type { TranslateVars } from "../../i18n/translate";
import { pluginDisplayName } from "./pluginCatalog";

type Translator = (key: string, vars?: TranslateVars) => string;

interface PluginUninstallDialogProps {
  entry: MarketplaceEntry;
  locale: Locale;
  t: Translator;
  cancelRef: RefObject<HTMLButtonElement>;
  dialogRef?: RefObject<HTMLElement>;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Uninstall confirmation. It shares the trust dialog's frame, warning tone and
 * footer layout; Cancel is focused first and the caller restores focus to the
 * uninstall button after Escape or cancel.
 */
export function PluginUninstallDialog({
  entry,
  locale,
  t,
  cancelRef,
  dialogRef,
  onCancel,
  onConfirm,
}: PluginUninstallDialogProps) {
  const name = pluginDisplayName(entry, locale);

  return (
    <div className="plugin-detail-layer plugin-trust-layer plugin-uninstall-layer">
      <section
        ref={dialogRef}
        aria-labelledby="plugin-uninstall-title"
        aria-describedby="plugin-uninstall-description"
        aria-modal="true"
        className="plugin-detail plugin-trust-dialog plugin-uninstall-dialog"
        role="dialog"
      >
        <header className="plugin-detail__header">
          <div className="plugin-restart-dialog__icon"><Trash2 size={18} strokeWidth={1.75} aria-hidden="true" /></div>
          <div>
            <h2 id="plugin-uninstall-title">{t("marketplace.uninstallTitle")}</h2>
            <span>{name} · {entry.publisher}</span>
          </div>
        </header>
        <div className="plugin-detail__body">
          <p id="plugin-uninstall-description">{t("marketplace.uninstallConfirm")}</p>
          <div className="plugin-detail__warning">
            <AlertTriangle size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>{t("marketplace.uninstallHint")}</span>
          </div>
        </div>
        <footer className="plugin-detail__actions">
          <button ref={cancelRef} className="plugin-card__button plugin-card__button--ghost" onClick={onCancel} type="button">
            <X size={15} strokeWidth={1.75} aria-hidden="true" />{t("marketplace.uninstallCancel")}
          </button>
          <button className="plugin-card__button plugin-card__button--danger" onClick={onConfirm} type="button">
            <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />{t("marketplace.uninstall")}
          </button>
        </footer>
      </section>
    </div>
  );
}
