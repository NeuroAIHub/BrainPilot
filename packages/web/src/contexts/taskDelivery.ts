import { api, ApiResponseError } from "../utils/api";
import { generateUUID } from "./messageReducer";
import type { ChatMessage } from "../contracts/backend";

export type Foreground = {
  sessionId: string;
  active: boolean;
  atMs: number;
  runId: string | null;
  canAdjust?: boolean;
};

type Status = "posting" | "waiting" | "unknown" | "rejected" | "changed" | "conflict";
type Item = Readonly<{
  sessionId: string;
  runId: string | null;
  uuid: string;
  timestamp: string;
  text: string;
  status: Status;
  delivery: "steer" | "followUp";
}>;
type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function tabStorage(): StoragePort | undefined {
  try { return window.sessionStorage; } catch { return undefined; }
}

function recover(value: unknown): value is Item {
  if (!value || typeof value !== "object") return false;
  const x = value as Record<string, unknown>;
  return typeof x.sessionId === "string" && typeof x.uuid === "string" &&
    typeof x.timestamp === "string" && typeof x.text === "string" &&
    (typeof x.runId === "string" || (x.delivery === "followUp" && x.runId === null)) &&
    (x.delivery === "steer" || x.delivery === "followUp") &&
    typeof x.status === "string" && ["posting", "waiting", "unknown", "rejected", "changed", "conflict"].includes(x.status);
}

// Only ordinary composer text enters this per-tab store. A restored tab
// reconciles UUIDs against the transcript. It never replays POSTs.
export class TaskDelivery {
  private items: readonly Item[] = [];
  private listeners = new Set<() => void>();
  constructor(private key: string, private storage = tabStorage()) {
    try {
      const saved: unknown = JSON.parse(storage?.getItem(key) ?? "[]");
      if (Array.isArray(saved)) this.items = saved.filter(recover).map(item =>
        item.status === "posting" || item.status === "waiting" ? { ...item, status: "unknown" } : item);
    } catch { /* unavailable storage or malformed snapshot */ }
  }

  snapshot = () => this.items;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };

  private commit(next: readonly Item[]) {
    if (next.length === this.items.length && next.every((x, i) => x === this.items[i])) return;
    this.items = next;
    try {
      if (next.length) this.storage?.setItem(this.key, JSON.stringify(next));
      else this.storage?.removeItem(this.key);
    } catch { /* Keep the in-memory copy when storage is full. */ }
    this.listeners.forEach(notify => notify());
  }

  remove(sessionId: string, uuid?: string) {
    this.commit(this.items.filter(x => x.sessionId !== sessionId || (uuid && x.uuid !== uuid)));
  }

  reconcile(sessionId: string, messages: readonly ChatMessage[]) {
    if (!this.items.some(x => x.sessionId === sessionId)) return;
    const ids = new Set(messages.filter(m => m.role === "user").map(m => m.id));
    this.commit(this.items.filter(x => x.sessionId !== sessionId || !ids.has(x.uuid)));
  }

  state(sessionId: string, runId: string | null, working: boolean, stopped = false) {
    this.commit(this.items.map(x => {
      if (x.sessionId !== sessionId || (x.status !== "waiting" && !(stopped && x.status === "posting"))) return x;
      if (x.delivery === "followUp" ? working && (!runId || !x.runId || x.runId === runId) : runId === x.runId) return x;
      return { ...x, status: "unknown" };
    }));
  }

  uncertain(sessionId: string, value: unknown) {
    if (!value || typeof value !== "object") return;
    const event = value as Record<string, unknown>;
    if (event.reason !== "message_delivery_unknown") return;
    this.commit(this.items.map(x =>
      x.sessionId === sessionId && x.uuid === event.uuid && x.runId === event.runId &&
      x.delivery === event.delivery ? { ...x, status: "unknown" } : x));
  }

  followUp(sessionId: string, runId: string | null, uuid: string, timestamp: string, text: string) {
    if (this.items.some(x => x.sessionId === sessionId && x.uuid === uuid)) return;
    this.commit([...this.items, { sessionId, runId, uuid, timestamp, text, delivery: "followUp", status: "posting" }]);
  }

  finish(sessionId: string, uuid: string, status: Status) {
    // A matching SSE message can precede the POST response, as can a stop.
    this.commit(this.items.map(x => x.sessionId === sessionId && x.uuid === uuid && x.status === "posting"
      ? { ...x, status } : x));
  }

  adjust(sessionId: string, run: Foreground | null, text: string, retry?: string): boolean {
    if (!run?.canAdjust || !run.active || !run.runId || sessionId !== run.sessionId || !text.trim()) return false;
    const old = this.items.find(x => x.sessionId === sessionId && x.delivery === "steer");
    if (retry ? (!old || old.uuid !== retry || old.status !== "rejected" || old.runId !== run.runId || old.text !== text) : old) return false;
    const uuid = old?.uuid ?? generateUUID();
    const timestamp = old?.timestamp ?? new Date().toISOString();
    this.commit([...this.items.filter(x => x !== old),
      { sessionId, runId: run.runId, uuid, timestamp, text, status: "posting", delivery: "steer" }]);
    void api.sessions.adjustTask(sessionId, run.runId, text, uuid, timestamp).then(
      () => this.finish(sessionId, uuid, "waiting"),
      error => {
        const reason = error instanceof ApiResponseError && error.status === 409 ? error.reason : undefined;
        this.finish(sessionId, uuid, reason === "queue_rejected" ? "rejected"
          : reason === "task_changed" ? "changed" : reason === "message_id_conflict" ? "conflict" : "unknown");
      },
    );
    return true;
  }
}
