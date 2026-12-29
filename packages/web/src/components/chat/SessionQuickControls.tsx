import { Boxes, Wrench, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import type { ToolToggles } from "../../contracts/backend";
import { useT } from "../../i18n/useT";
import { api as defaultApi } from "../../utils/api";
import {
  BUILTIN_TOOL_NAMES,
  clearResources,
  effectiveBuiltinToolIds,
  isBuiltinToolGloballyEnabled,
  toggleBuiltinTool,
  toggleCatalogResource,
  type SessionResourceCatalog,
  type SessionResourceSelection,
  type SessionResourceTab,
} from "./sessionResources";
import { SessionResourcesPanel } from "./SessionResourcesPanel";

function usePopoverPosition(open: boolean, anchor: React.RefObject<HTMLElement | null>, width: number) {
  const [style, setStyle] = useState<CSSProperties>({});
  const update = useCallback(() => {
    const rect = anchor.current?.getBoundingClientRect();
    if (!rect) return;
    const padding = 12;
    const gap = 8;
    const actualWidth = Math.min(width, window.innerWidth - padding * 2);
    const left = Math.min(
      Math.max(padding, rect.right - actualWidth),
      Math.max(padding, window.innerWidth - actualWidth - padding),
    );
    const spaceAbove = rect.top - padding;
    const spaceBelow = window.innerHeight - rect.bottom - padding;
    const placeAbove = spaceAbove >= Math.min(480, Math.max(260, spaceBelow));
    setStyle({
      left,
      width: actualWidth,
      maxHeight: Math.max(220, (placeAbove ? spaceAbove : spaceBelow) - gap),
      ...(placeAbove
        ? { bottom: window.innerHeight - rect.top + gap }
        : { top: rect.bottom + gap }),
    });
  }, [anchor, width]);
  useLayoutEffect(() => {
    if (open) update();
  }, [open, update]);
  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, update]);
  return style;
}

function useDismiss(open: boolean, setOpen: (open: boolean) => void, root: React.RefObject<HTMLElement | null>, popup: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!root.current?.contains(target) && !popup.current?.contains(target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, setOpen, root, popup]);
}

export function SessionResourcesControl({
  catalog,
  selection,
  onSelectionChange,
  onOpenChange,
  onOpenSettings,
  disabled = false,
}: {
  catalog: SessionResourceCatalog;
  selection: SessionResourceSelection;
  onSelectionChange: (next: SessionResourceSelection) => void;
  /** Lets the host start/stop the runtime probe with the popover. */
  onOpenChange?: (open: boolean) => void;
  /** Failed-row action: open Settings → Tools. */
  onOpenSettings?: (trigger?: HTMLElement) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<SessionResourceTab>("skills");
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popupId = useId();
  const style = usePopoverPosition(open, rootRef, 520);
  useDismiss(open, setOpen, rootRef, popupRef);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => {
    onOpenChangeRef.current?.(open);
    return () => { onOpenChangeRef.current?.(false); };
  }, [open]);

  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  return (
    <div className="session-resources-control" ref={rootRef}>
      <button
        aria-controls={open ? popupId : undefined}
        aria-expanded={open}
        aria-label={t("chat.resources.button")}
        className={`session-quick-trigger ${open ? "is-active" : ""}`}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        ref={triggerRef}
        title={t("chat.resources.button")}
        type="button"
      >
        <Boxes aria-hidden="true" size={16} />
        <span>{t("chat.resources.button")}</span>
      </button>
      {open ? createPortal(
        <div
          className="session-resources-popover"
          id={popupId}
          ref={popupRef}
          style={style}
        >
          <SessionResourcesPanel
            catalog={catalog}
            onClear={() => onSelectionChange(clearResources(selection))}
            onClose={close}
            onOpenSettings={onOpenSettings ? () => {
              // The failed row unmounts. Do not use close() here: its deferred
              // focus would compete with the opening settings panel.
              setOpen(false);
              onOpenSettings(triggerRef.current ?? undefined);
            } : undefined}
            onQueryChange={setQuery}
            onTabChange={(next) => {
              setTab(next);
              setQuery("");
            }}
            onToggle={(kind, id, checked) => onSelectionChange(toggleCatalogResource(selection, kind, id, checked, catalog))}
            query={query}
            selection={selection}
            t={t}
            tab={tab}
          />
        </div>,
        document.body,
      ) : null}
    </div>
  );
}

export interface SessionToolTogglesApi {
  toolToggles: { get: () => Promise<ToolToggles> };
}

export function SessionToolTogglesControl({
  selection,
  onSelectionChange,
  disabled = false,
  api = defaultApi,
}: {
  selection: SessionResourceSelection;
  onSelectionChange: (next: SessionResourceSelection) => void;
  disabled?: boolean;
  api?: SessionToolTogglesApi;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [global, setGlobal] = useState<ToolToggles | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const style = usePopoverPosition(open, rootRef, 340);
  useDismiss(open, setOpen, rootRef, popupRef);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    api.toolToggles.get().then(
      (value) => {
        if (!cancelled) {
          setGlobal(value);
          setLoading(false);
        }
      },
      (reason: unknown) => {
        if (!cancelled) {
          setLoadError(reason instanceof Error ? reason.message : String(reason));
          setLoading(false);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, api]);

  const effective = effectiveBuiltinToolIds(global, selection);
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  return (
    <div className="session-tools-control" ref={rootRef}>
      <button
        aria-expanded={open}
        aria-label={t("chat.resources.tools.button")}
        className={`session-quick-trigger ${open ? "is-active" : ""}`}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        ref={triggerRef}
        title={t("chat.resources.tools.button")}
        type="button"
      >
        <Wrench aria-hidden="true" size={15} />
        <span>{t("chat.resources.tools.button")}</span>
      </button>
      {open ? createPortal(
        <div
          aria-label={t("chat.resources.tools.title")}
          className="session-tools-popover"
          ref={popupRef}
          role="dialog"
          style={style}
        >
          <header className="session-resources-panel__header">
            <strong>{t("chat.resources.tools.title")}</strong>
            <button aria-label={t("chat.resources.close")} className="session-resources-panel__close" onClick={close} type="button">
              <X aria-hidden="true" size={15} />
            </button>
          </header>
          {loading ? <p className="session-resources-empty">{t("chat.resources.loading")}</p> : null}
          {loadError ? <p className="session-resources-empty" role="alert">{t("chat.resources.tools.loadFailed")}</p> : null}
          <div className="session-tools-list">
            {BUILTIN_TOOL_NAMES.map((name) => {
              const globallyEnabled = isBuiltinToolGloballyEnabled(global, name);
              const checked = effective.includes(name);
              return (
                <label className={`session-tool-row ${globallyEnabled ? "" : "is-disabled"}`} key={name}>
                  <span className="session-tool-row__text">
                    <span>{t(`settings.builtinTools.tool.${name}.title`)}</span>
                    <small>
                      {globallyEnabled
                        ? t(`settings.builtinTools.tool.${name}.desc`)
                        : t("chat.resources.tools.globalOff")}
                    </small>
                  </span>
                  <input
                    checked={checked}
                    disabled={!globallyEnabled || loading}
                    onChange={(event) => onSelectionChange(
                      toggleBuiltinTool(selection, global, name, event.target.checked),
                    )}
                    type="checkbox"
                  />
                </label>
              );
            })}
          </div>
          <p className="session-tools-popover__hint">{t("chat.resources.tools.hint")}</p>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
