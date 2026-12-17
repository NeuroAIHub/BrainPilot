import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { runtimeConfig } from "../config";
import { WebSocketEvent, normalizeWebSocketEvent } from "../contracts/backend";
import { getSSEUrl } from "../utils/api";
import { tg } from "../i18n/translate";
import { useAuth } from "./AuthContext";
import { useSandbox } from "./SandboxContext";

type ConnectionStatus = "idle" | "connecting" | "open" | "error";

interface SSEContextValue {
  /** Open (or reuse) an SSE stream for a session. */
  connectSession: (sessionId: string) => void;
  /** Close the SSE stream for a session. */
  disconnectSession: (sessionId: string) => void;
  /** Pending event queue per session (drained by consumer). */
  queueRef: React.RefObject<Map<string, WebSocketEvent[]>>;
  /** Tick counter — increments when new events arrive. */
  tick: number;
  /** Connection status per session. */
  connections: Map<string, ConnectionStatus>;
}

const SSEContext = createContext<SSEContextValue | null>(null);

const RECONNECT_BASE_MS = 3000;
const RECONNECT_MAX_MS = 30000;
// #106: if an EventSource never fires `onopen` within this window we treat the
// connection as dead and force a rebuild. A frozen tab / bfcache restore can
// leave a stale source stuck in CONNECTING whose onopen/onerror never fire
// again — without this watchdog the UI sits on "正在连接实时通道" forever.
const OPEN_WATCHDOG_MS = 8000;

interface SessionConn {
  source: EventSource;
  reconnectAttempt: number;
  reconnectTimer: number | null;
  /** #106: fires if onopen doesn't arrive in time — forces a reconnect. */
  openWatchdog: number | null;
  /** Whether disconnectSession was called — disable auto-reconnect. */
  manuallyClosed: boolean;
}

export function SSEProvider({ children }: { children: ReactNode }) {
  const { isAuthReady } = useAuth();
  const { currentSandbox } = useSandbox();
  const connsRef = useRef<Map<string, SessionConn>>(new Map());
  const queueRef = useRef<Map<string, WebSocketEvent[]>>(new Map());
  const [tick, setTick] = useState(0);
  const [connections, setConnections] = useState<Map<string, ConnectionStatus>>(new Map());
  // HTTP/1.1 single-connection policy: track the currently active session
  const activeSessionRef = useRef<string | null>(null);

  const setStatus = useCallback((sessionId: string, status: ConnectionStatus) => {
    setConnections((prev) => {
      const next = new Map(prev);
      next.set(sessionId, status);
      return next;
    });
  }, []);

  const removeStatus = useCallback((sessionId: string) => {
    setConnections((prev) => {
      const next = new Map(prev);
      next.delete(sessionId);
      return next;
    });
  }, []);

  const openConnection = useCallback((sessionId: string) => {
    if (runtimeConfig.useMockBackend) {
      setStatus(sessionId, "open");
      activeSessionRef.current = sessionId;
      return;
    }

    // HTTP/1.1 single-connection policy: re-entry guard
    if (activeSessionRef.current === sessionId) {
      const conn = connsRef.current.get(sessionId);
      if (conn && !conn.manuallyClosed && conn.source.readyState !== EventSource.CLOSED) {
        return;
      }
    }

    // Close all other sessions synchronously before opening the new one
    for (const [otherId, otherEntry] of connsRef.current) {
      if (otherId === sessionId) continue;
      otherEntry.manuallyClosed = true;
      if (otherEntry.reconnectTimer !== null) {
        window.clearTimeout(otherEntry.reconnectTimer);
        otherEntry.reconnectTimer = null;
      }
      if (otherEntry.openWatchdog !== null) {
        window.clearTimeout(otherEntry.openWatchdog);
        otherEntry.openWatchdog = null;
      }
      try {
        otherEntry.source.close();
      } catch {
        /* already closed */
      }
      connsRef.current.delete(otherId);
      removeStatus(otherId);
      // Clear pending events for the closed session to prevent cross-session leaks
      queueRef.current.delete(otherId);
    }

    // Clear any stale entry for this session
    const conn = connsRef.current.get(sessionId);
    if (conn) {
      if (conn.reconnectTimer !== null) window.clearTimeout(conn.reconnectTimer);
      if (conn.openWatchdog !== null) window.clearTimeout(conn.openWatchdog);
      try {
        conn.source.close();
      } catch {
        /* already closed */
      }
    }

    console.log(`[SSE] openConnection: ${sessionId}`);
    activeSessionRef.current = sessionId;
    setStatus(sessionId, "connecting");
    const source = new EventSource(getSSEUrl(sessionId));

    const entry: SessionConn = {
      source,
      reconnectAttempt: conn?.reconnectAttempt ?? 0,
      reconnectTimer: null,
      openWatchdog: null,
      manuallyClosed: false,
    };
    connsRef.current.set(sessionId, entry);

    // #106: if onopen never lands, the connection is wedged. Tear it down and
    // reconnect through the normal backoff path so the composer doesn't stay
    // disabled on a dead "connecting" state.
    entry.openWatchdog = window.setTimeout(() => {
      const current = connsRef.current.get(sessionId);
      if (current !== entry) return;
      if (activeSessionRef.current !== sessionId) return;
      entry.openWatchdog = null;
      if (entry.manuallyClosed) return;
      if (entry.source.readyState === EventSource.OPEN) return;
      console.warn(`[SSE] open watchdog fired for ${sessionId} — forcing reconnect`);
      try {
        entry.source.close();
      } catch {
        /* already closed */
      }
      setStatus(sessionId, "error");
      entry.reconnectAttempt += 1;
      const delay = Math.min(
        RECONNECT_BASE_MS * Math.pow(2, entry.reconnectAttempt - 1),
        RECONNECT_MAX_MS,
      );
      entry.reconnectTimer = window.setTimeout(() => {
        const stillCurrent = connsRef.current.get(sessionId);
        if (stillCurrent !== entry) return;
        if (activeSessionRef.current !== sessionId) return;
        entry.reconnectTimer = null;
        openConnection(sessionId);
      }, delay);
    }, OPEN_WATCHDOG_MS);

    source.onopen = () => {
      const current = connsRef.current.get(sessionId);
      if (current !== entry) return;
      if (activeSessionRef.current !== sessionId) return;
      entry.reconnectAttempt = 0;
      if (entry.openWatchdog !== null) {
        window.clearTimeout(entry.openWatchdog);
        entry.openWatchdog = null;
      }
      console.log(`[SSE] onopen: ${sessionId}`);
      setStatus(sessionId, "open");
    };

    source.onmessage = (ev) => {
      const current = connsRef.current.get(sessionId);
      if (current !== entry) return;
      if (activeSessionRef.current !== sessionId) return;
      try {
        const parsed = JSON.parse(ev.data);
        const normalized = normalizeWebSocketEvent(parsed);
        // Drop heartbeats — they exist only to keep the connection alive.
        if (normalized.type === "PING" || normalized.type === "ping") return;
        const queue = queueRef.current.get(sessionId) || [];
        queue.push(normalized);
        queueRef.current.set(sessionId, queue);
        setTick((t) => t + 1);
      } catch {
        console.error(`[SSE] onmessage: ${sessionId} 解析失败`);
        // Malformed payload — surface as a synthetic error event for the UI.
        const queue = queueRef.current.get(sessionId) || [];
        queue.push({
          type: "error",
          sessionId,
          data: { error: { message: tg("ctx.sse.parseError") } },
        });
        queueRef.current.set(sessionId, queue);
        setTick((t) => t + 1);
      }
    };

    source.onerror = () => {
      const current = connsRef.current.get(sessionId);
      if (current !== entry) return;
      console.error(`[SSE] onerror: ${sessionId}, reconnectAttempt=${entry.reconnectAttempt + 1}`);
      if (entry.openWatchdog !== null) {
        window.clearTimeout(entry.openWatchdog);
        entry.openWatchdog = null;
      }
      setStatus(sessionId, "error");
      source.close();
      if (entry.manuallyClosed) return;
      if (activeSessionRef.current !== sessionId) return;
      // Exponential backoff for auto-reconnect.
      entry.reconnectAttempt += 1;
      const delay = Math.min(
        RECONNECT_BASE_MS * Math.pow(2, entry.reconnectAttempt - 1),
        RECONNECT_MAX_MS,
      );
      console.log(`[SSE] reconnect: ${sessionId} in ${delay}ms`);
      entry.reconnectTimer = window.setTimeout(() => {
        const stillCurrent = connsRef.current.get(sessionId);
        if (stillCurrent !== entry) return;
        if (activeSessionRef.current !== sessionId) return;
        entry.reconnectTimer = null;
        openConnection(sessionId);
      }, delay);
    };
  }, [setStatus]);

  const connectSession = useCallback((sessionId: string) => {
    console.log(`[SSE] connectSession: ${sessionId}, authReady=${isAuthReady}, sandbox=${currentSandbox?.status}`);
    if (!isAuthReady) return;
    if (!runtimeConfig.useMockBackend && currentSandbox?.status !== "running") return;
    openConnection(sessionId);
  }, [isAuthReady, currentSandbox?.status, openConnection]);

  const disconnectSession = useCallback((sessionId: string) => {
    console.log(`[SSE] disconnectSession: ${sessionId}`);
    const entry = connsRef.current.get(sessionId);
    if (!entry) return;
    entry.manuallyClosed = true;
    if (entry.reconnectTimer !== null) {
      window.clearTimeout(entry.reconnectTimer);
      entry.reconnectTimer = null;
    }
    if (entry.openWatchdog !== null) {
      window.clearTimeout(entry.openWatchdog);
      entry.openWatchdog = null;
    }
    entry.source.close();
    connsRef.current.delete(sessionId);
    removeStatus(sessionId);
    // Clear pending events to prevent stale data from being processed
    queueRef.current.delete(sessionId);
    if (activeSessionRef.current === sessionId) {
      activeSessionRef.current = null;
    }
  }, [removeStatus]);

  // On unmount or auth/sandbox change, tear down every connection.
  useEffect(() => {
    return () => {
      for (const [, entry] of connsRef.current) {
        entry.manuallyClosed = true;
        if (entry.reconnectTimer !== null) {
          window.clearTimeout(entry.reconnectTimer);
        }
        if (entry.openWatchdog !== null) {
          window.clearTimeout(entry.openWatchdog);
        }
        entry.source.close();
      }
      connsRef.current.clear();
      activeSessionRef.current = null;
      queueRef.current.clear();
    };
  }, [isAuthReady, currentSandbox?.status]);

  // #106: bfcache / frozen-tab restore can leave an EventSource that looks
  // alive (readyState !== CLOSED) but whose onopen/onerror never fire again, so
  // the composer stays stuck on "connecting". On page restore or tab
  // re-focus, force the active session's connection to rebuild if stale.
  // Single-connection policy: only revive the current active session.
  useEffect(() => {
    const revive = () => {
      const activeId = activeSessionRef.current;
      if (!activeId) return;
      const entry = connsRef.current.get(activeId);
      if (!entry) return;
      if (entry.manuallyClosed) return;
      if (entry.source.readyState === EventSource.OPEN) return;
      console.log(`[SSE] revive stale connection on restore: ${activeId}`);
      openConnection(activeId);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) revive();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") revive();
    };
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [openConnection]);

  const value = useMemo<SSEContextValue>(
    () => ({ connectSession, disconnectSession, queueRef, tick, connections }),
    [connectSession, disconnectSession, tick, connections],
  );

  return <SSEContext.Provider value={value}>{children}</SSEContext.Provider>;
}

export function useSSE() {
  const value = useContext(SSEContext);
  if (!value) {
    throw new Error("useSSE must be used within SSEProvider");
  }
  return value;
}
