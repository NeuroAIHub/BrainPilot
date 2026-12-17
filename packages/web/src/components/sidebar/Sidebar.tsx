import {
  BrainCircuit,
  Home,
  MessagesSquare,
  MonitorPlay,
  Package,
  PanelLeft,
  PenLine,
  Search,
  Settings,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { runtimeConfig } from "../../config";
import { useSessions } from "../../contexts/SessionContext";
import { useT } from "../../i18n/useT";
import { showsResourcesNavItem } from "../plugins/pluginMarketplaceAvailability";
import { IconButton } from "../primitives/IconButton";
import { SessionList } from "./SessionList";

type SidebarProps = {
  isCollapsed: boolean;
  activePage: "workspace" | "demo" | "plugins";
  onOpenDemo: () => void;
  onGoWorkspace: () => void;
  onOpenPlugins: () => void;
  onOpenSettings: (trigger: HTMLButtonElement) => void;
  onOpenSearch: () => void;
  onResizeStart: (pointerX: number) => void;
  onToggle: () => void;
  /** Called after the sidebar navigates to a conversation (select / new chat);
      DesktopShell uses it to auto-close the mobile overlay drawer. */
  onNavigate?: () => void;
  confirmNavigation?: () => boolean;
};

export function Sidebar({ isCollapsed, activePage, onOpenDemo, onGoWorkspace, onOpenPlugins, onOpenSettings, onOpenSearch, onResizeStart, onToggle, onNavigate, confirmNavigation }: SidebarProps) {
  const {
    sessions,
    currentSession,
    isLoading,
    sessionsListStatus,
    sessionsListError,
    refreshSessions,
    startDraftSession,
    selectSession,
    updateSessionTitle,
    deleteSession,
  } = useSessions();
  const t = useT();
  // #131 — when collapsed to the icon rail, the session list moves into a
  // floating popover opened from a single icon, so it no longer competes for
  // horizontal space yet stays one click away.
  const [isSessionsPopoverOpen, setIsSessionsPopoverOpen] = useState(false);
  // Fixed-position coords for the portaled popover, computed from the
  // trigger's rect — the rail's `overflow: hidden` would clip an in-flow
  // absolutely positioned popover, so the panel renders on document.body.
  const [sessionsPopoverStyle, setSessionsPopoverStyle] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const sessionsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const sessionsPopoverRef = useRef<HTMLDivElement | null>(null);

  const updateSessionsPopoverPosition = useCallback(() => {
    const trigger = sessionsTriggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const left = rect.right + 10;
    const width = Math.min(300, window.innerWidth - left - 8);
    // Keep the panel (max-height min(70vh, 560px)) fully inside the viewport.
    const maxHeight = Math.min(560, window.innerHeight * 0.7);
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - maxHeight - 8));
    setSessionsPopoverStyle((current) =>
      current && current.top === top && current.left === left && current.width === width
        ? current
        : { top, left, width },
    );
  }, []);

  const toggleSessionsPopover = () => {
    if (isSessionsPopoverOpen) {
      setIsSessionsPopoverOpen(false);
      return;
    }
    updateSessionsPopoverPosition();
    setIsSessionsPopoverOpen(true);
  };

  const newConversation = () => {
    if (confirmNavigation && !confirmNavigation()) return;
    onGoWorkspace();
    startDraftSession();
    onNavigate?.();
  };

  const selectAndGo = (sessionId: string) => {
    if (sessionId !== currentSession?.id && confirmNavigation && !confirmNavigation()) return;
    onGoWorkspace();
    selectSession(sessionId);
    onNavigate?.();
  };

  const deleteAndGuard = (sessionId: string) => {
    if (sessionId === currentSession?.id && confirmNavigation && !confirmNavigation()) return;
    return deleteSession(sessionId);
  };

  const navigateWithGuard = (navigate: () => void) => {
    if (confirmNavigation && !confirmNavigation()) return;
    navigate();
  };

  // Collapsing the rail (manually or at narrow widths) closes a stale popover.
  useEffect(() => {
    if (!isCollapsed) setIsSessionsPopoverOpen(false);
  }, [isCollapsed]);

  // Dismiss the popover on outside click / Escape, like a standard menu, and
  // keep its fixed position in sync with the viewport while it is open.
  useEffect(() => {
    if (!isSessionsPopoverOpen) return;
    // Move focus into the menu so an aria-expanded=true trigger always pairs
    // with a visible, keyboard-reachable panel.
    const frame = requestAnimationFrame(() => {
      sessionsPopoverRef.current?.querySelector("button")?.focus();
    });
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (sessionsPopoverRef.current?.contains(target)) return;
      if (sessionsTriggerRef.current?.contains(target)) return;
      setIsSessionsPopoverOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsSessionsPopoverOpen(false);
        sessionsTriggerRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updateSessionsPopoverPosition);
    window.addEventListener("scroll", updateSessionsPopoverPosition, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updateSessionsPopoverPosition);
      window.removeEventListener("scroll", updateSessionsPopoverPosition, true);
    };
  }, [isSessionsPopoverOpen, updateSessionsPopoverPosition]);

  const sessionsPopover = isSessionsPopoverOpen ? (
    <div
      aria-label={t("sidebar.conversations")}
      className="sidebar__sessions-popover"
      id="sidebar-sessions-popover"
      ref={sessionsPopoverRef}
      role="menu"
      style={sessionsPopoverStyle ?? undefined}
    >
      <div className="sidebar__sessions-popover-head">
        <h2>{t("sidebar.conversations")}</h2>
        <button className="nav-item nav-item--strong" onClick={() => { newConversation(); setIsSessionsPopoverOpen(false); }} type="button">
          <PenLine size={14} strokeWidth={1.75} />
          <span>{t("sidebar.newChat")}</span>
        </button>
      </div>
      <SessionList
        sessions={sessions}
        currentId={currentSession?.id}
        isLoading={isLoading}
        listStatus={sessionsListStatus}
        loadError={sessionsListError}
        onRetry={() => void refreshSessions()}
        onSelect={(id) => { selectAndGo(id); setIsSessionsPopoverOpen(false); }}
        onRename={updateSessionTitle}
        onDelete={deleteAndGuard}
        onOpenSearch={() => { onOpenSearch(); setIsSessionsPopoverOpen(false); }}
      />
    </div>
  ) : null;

  return (
    <aside className="sidebar" aria-label={t("sidebar.aria.nav")}>
      <div
        aria-label={t("sidebar.aria.resize")}
        className="sidebar__resize-handle"
        onPointerDown={(event) => {
          event.preventDefault();
          onResizeStart(event.clientX);
        }}
        role="separator"
      />

      <div className="sidebar__topbar">
        <div className="sidebar__brand" aria-label="BrainPilot">
          <span className="sidebar__brand-mark" aria-hidden="true">
            <BrainCircuit size={18} strokeWidth={1.75} />
          </span>
          <span className="sidebar__brand-word">BrainPilot</span>
        </div>
        <IconButton
          aria-expanded={!isCollapsed}
          label={isCollapsed ? t("sidebar.aria.expand") : t("sidebar.aria.collapse")}
          onClick={onToggle}
        >
          <PanelLeft size={16} strokeWidth={1.75} />
        </IconButton>
      </div>

      <nav className="sidebar__nav" aria-label={t("sidebar.aria.primary")}>
        <button className="nav-item nav-item--strong" onClick={newConversation} type="button" title={t("sidebar.newChat")}>
          <PenLine size={16} strokeWidth={1.75} />
          <span>{t("sidebar.newChat")}</span>
        </button>
        <button
          className="nav-item"
          onClick={onOpenSearch}
          title={t("sidebar.search")}
          aria-label={t("sidebar.search")}
          aria-keyshortcuts="Control+K Meta+K"
          data-search-trigger=""
          type="button"
        >
          <Search size={16} strokeWidth={1.75} />
          <span>{t("sidebar.search")}</span>
        </button>
        {/*
          #131 — collapsed icon rail: a single Sessions icon opens the session
          list in a popover (the inline list below is hidden when collapsed).
          Rendered only in the rail so the expanded sidebar keeps its full list.
        */}
        {isCollapsed ? (
          <div className="sidebar__sessions-popover-anchor">
            <button
              ref={sessionsTriggerRef}
              aria-controls="sidebar-sessions-popover"
              aria-expanded={isSessionsPopoverOpen}
              aria-haspopup="menu"
              className={`nav-item ${isSessionsPopoverOpen ? "is-active" : ""}`}
              onClick={toggleSessionsPopover}
              title={t("sidebar.conversations")}
              type="button"
            >
              <MessagesSquare size={16} strokeWidth={1.75} />
              <span>{t("sidebar.conversations")}</span>
            </button>
            {/* The popover is portaled to document.body (see `sessionsPopover`
                above): rendered in place it is clipped by the rail's
                `overflow: hidden`. The SSR/static-markup fallback renders it
                inline so markup tests still see it. */}
            {sessionsPopover
              ? typeof document === "undefined"
                ? sessionsPopover
                : createPortal(sessionsPopover, document.body)
              : null}
          </div>
        ) : null}
      </nav>

      <section className="sidebar-section sidebar-section--conversations" aria-labelledby="conversations-heading">
        <div className="section-heading">
          <h2 id="conversations-heading">{t("sidebar.conversations")}</h2>
        </div>

        <SessionList
          sessions={sessions}
          currentId={currentSession?.id}
          isLoading={isLoading}
          listStatus={sessionsListStatus}
          loadError={sessionsListError}
          onRetry={() => void refreshSessions()}
          onSelect={selectAndGo}
          onRename={updateSessionTitle}
          onDelete={deleteAndGuard}
          onOpenSearch={onOpenSearch}
        />
      </section>

      <div className="sidebar__footer">
        <button
          className={`nav-item ${activePage === "demo" ? "is-active" : ""}`}
          onClick={() => navigateWithGuard(onOpenDemo)}
          title={t("sidebar.demo")}
          type="button"
        >
          <MonitorPlay size={16} strokeWidth={1.75} />
          <span>{t("sidebar.demo")}</span>
        </button>
        {/* The aggregate Resources entry only exists where the capability is
            enabled — otherwise it could only ever land on the unavailable page.
            The route itself stays addressable for copied links. */}
        {showsResourcesNavItem(runtimeConfig.pluginsSettingsEnabled) ? (
          <button
            className={`nav-item ${activePage === "plugins" ? "is-active" : ""}`}
            onClick={() => navigateWithGuard(onOpenPlugins)}
            title={t("sidebar.plugins")}
            type="button"
          >
            <Package size={16} strokeWidth={1.75} />
            <span>{t("sidebar.plugins")}</span>
          </button>
        ) : null}
        {runtimeConfig.localMode ? null : (
          <a className="nav-item" href={runtimeConfig.homeUrl} title={t("sidebar.home")}>
            <Home size={16} strokeWidth={1.75} />
            <span>{t("sidebar.home")}</span>
          </a>
        )}
        <button
          className="nav-item"
          onClick={(event) => onOpenSettings(event.currentTarget)}
          type="button"
          title={t("sidebar.settings")}
        >
          <Settings size={16} strokeWidth={1.75} />
          <span>{t("sidebar.settings")}</span>
        </button>
      </div>
    </aside>
  );
}
