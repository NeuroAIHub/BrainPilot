import { splitCitations, type AtlasCitation } from "./atlasCitationState";
import { restoreCard, type Locator } from "./atlasReferenceCard";

type Id = string | null | undefined;
type Owner = Id | number;
type Row = { key: string; proof: string; time: number; parts: Locator[] };
const storageKey = "bp.web.atlasReferences.v1";
const witness = "bpAtlasDigest";
const maxAge = 24 * 60 * 60 * 1000;
type Listener = (owner: string, sandbox: string, scope: string, message: string) => void;
const listeners = new Set<Listener>();
const empty: readonly AtlasCitation[] = [];
const idOK = (s: Id): s is string => typeof s === "string" && !!s.trim() && s.length <= 500;
const messageOK = (v: Id) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const valid = (row: Row) => Number.isSafeInteger(row.time) && row.time <= Date.now() &&
  row.time > Date.now() - maxAge && Array.isArray(row.parts) && row.parts.length > 0 && row.parts.length <= 8;

async function digest(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
}

let initialized = false;
let sealed = "";
let epoch = 0;
let queue: Promise<void> = Promise.resolve();
let verified: { bytes: string; rows: Row[] } | undefined;
let nextDraft = 0;
const draftWrites = new Map<string, number>();
// Volatile only: an edit-to-text can keep the raw draft identical. Revoke
// its previous generation *before* any asynchronous hash work starts.
const activeDrafts = new Map<string,string>();

// Keep the receipt generation separate from the untrusted session data.
// A reload may reuse the same history entry. A fresh navigation cannot.
// Changing only the question never rewrites history or changes the URL.
function init() {
  if (initialized) return;
  initialized = true;
  const reload = performance.getEntriesByType("navigation").some(x => (x as PerformanceNavigationTiming).type === "reload");
  if (!reload) {
    // A new tab may inherit a copy of sessionStorage from its opener.
    if (window.sessionStorage.getItem(storageKey)) clear();
    return;
  }
  const stamp = window.history.state?.[witness];
  if (messageOK(stamp)) sealed = stamp;
}

function anchor(stamp: string) {
  const state = window.history.state;
  if (state != null && Object.getPrototypeOf(state) !== Object.prototype) throw Error("Unexpected history state");
  window.history.replaceState({ ...state, [witness]: stamp }, "");
  if (window.history.state?.[witness] !== stamp) throw Error("History unavailable");
}

async function load(): Promise<Row[]> {
  init();
  if (!sealed) return [];
  const raw = window.sessionStorage.getItem(storageKey);
  if (raw && raw === verified?.bytes) return verified.rows.filter(valid);
  if (!raw || raw.length > 64000) { clear(); return []; }
  const parsed = JSON.parse(raw);
  const { rows, check } = parsed;
  const stamp = sealed;
  if (!Array.isArray(rows) || rows.length > 24 || raw !== JSON.stringify({ rows, check }) ||
      check !== await digest([stamp, rows]) || stamp !== sealed) {
    clear();
    return [];
  }
  verified = { bytes: raw, rows };
  return rows.filter(valid);
}

function clear() {
  if (sealed) {
    try { anchor(""); } catch { /* the storage entry is removed below */ }
  }
  sealed = "";
  verified = undefined;
  activeDrafts.clear();
  try { window.sessionStorage.removeItem(storageKey); }
  catch { try { anchor(""); } catch { /* No storage access. */ } }
}

function schedule<T>(fallback: T, job: (current: () => boolean) => Promise<T>, write = false): Promise<T> {
  const version = epoch;
  const result = queue.then(async () => {
    if (epoch !== version) return fallback;
    try { return await job(() => epoch === version); }
    catch { if (write && epoch === version) clear(); return fallback; }
  });
  queue = result.then(() => undefined);
  return result;
}

function target(owner: Owner, sandbox: Id, scope: Id, message?: Id) {
  if (owner === "local" || owner === "user" || !idOK(sandbox) || !idOK(scope)) return;
  if (typeof owner === "number" ? !Number.isSafeInteger(owner) : !idOK(owner)) return;
  return [owner, sandbox, scope, message ?? null];
}

type Target = ReturnType<typeof target>;
function write(to: Target, raw: string, body: string, cards: readonly AtlasCitation[], sent = false) {
  if (!to) return Promise.resolve();
  // Supersede queued edits of the same draft without sharing a revision
  // with unrelated conversations or accepted messages.
  const slot = sent ? undefined : JSON.stringify(to);
  const revision = ++nextDraft;
  if (slot) {
    draftWrites.set(slot, revision);
    if (!cards.length && activeDrafts.delete(slot) && sealed) {
      try { anchor(""); } catch { clear(); }
    }
  }
  return schedule<void>(undefined, async current => {
    if (slot && draftWrites.get(slot) !== revision) return;
    const rows = await load();
    if (!rows.length && !cards.length) return;
    const key = await digest(to);
    const next = rows.filter(row => row.key !== key);
    if (cards.length && cards.length <= 8 && raw.length <= 262144 &&
        (body === raw || raw.startsWith(body + "\n")) && splitCitations(body, cards).matched) {
      const parts: Locator[] = [];
      for (const { source, text } of cards) {
        if (!source) break;
        const part = { id: source.id, zh: source.zh, vertex: source.vertex, length: text.length };
        if (!restoreCard(text, part)) break;
        parts.push(part);
      }
      if (parts.length === cards.length) {
        const time = Date.now();
        next.unshift({ key, parts, time, proof: await digest([key, time, parts, raw, body]) });
      } else if (next.length === rows.length) return;
    } else if (next.length === rows.length) return;
    if (!current() || (slot && draftWrites.get(slot) !== revision)) return;
    if (!next.length) { clear(); return; }
    const prior = rows.find(row => row.key === key);
    const stored = next.slice(0, 24);
    const changed = !prior || stored[0].key !== key ||
      JSON.stringify(prior.parts) !== JSON.stringify(stored[0].parts);
    const stamp = changed || !sealed ? crypto.randomUUID() : sealed;
    const value = JSON.stringify({ rows: stored, check: await digest([stamp, stored]) });
    if (value.length > 64000) { clear(); return; }

    if (!current() || (slot && draftWrites.get(slot) !== revision)) return;
    if (stamp !== sealed || window.history.state?.[witness] !== stamp) anchor(stamp);
    window.sessionStorage.setItem(storageKey, value);
    verified = { bytes: value, rows: next.slice(0, 24) };
    sealed = stamp;
    for (const [slotId, digest] of activeDrafts) {
      if (!stored.some(row => row.key === digest)) activeDrafts.delete(slotId);
    }
    if (slot && stored[0].key === key) activeDrafts.set(slot, key);
    if (sent && stored[0].key === key) {
      for (const fn of listeners) fn(String(to[0]), String(to[1]), String(to[2]), String(to[3]));
    }
  }, true).finally(() => {
    if (slot && draftWrites.get(slot) === revision) draftWrites.delete(slot);
  });
}

function read(to: Target, raw: string, body: string) {
  if (!to || !raw || raw.length > 262144) return Promise.resolve(empty);
  const slot = JSON.stringify(to);
  const sequence = nextDraft;
  return schedule(empty, async current => {
    const rows = await load();
    if (!rows.length) return empty;
    const key = await digest(to);
    const hit = rows.find(r => r.key === key);
    if (!hit || hit.proof !== await digest([key, hit.time, hit.parts, raw, body]) ||
        !current() || (draftWrites.get(slot) ?? 0) > sequence || !valid(hit)) return empty;
    const cards: AtlasCitation[] = [];
    let end = body.length;
    for (const part of hit.parts.slice().reverse()) {
      const card = restoreCard(body.slice(end - part.length, end), part);
      if (!card) return empty;
      cards.unshift(card);
      end -= part.length + 2;
    }
    if (!splitCitations(body, cards).matched) return empty;
    if (to[3] === null) activeDrafts.set(slot, key);
    return cards;
  });
}

export function writeDraft(owner: Owner, sandbox: Id, scope: Id, raw: string, cards: readonly AtlasCitation[], body = raw) {
  return write(target(owner, sandbox, scope), raw, body, cards);
}
export function forgetDraft(owner: Owner, sandbox: Id, scope: Id) {
  return writeDraft(owner, sandbox, scope, "", []);
}
export function readDraft(owner: Owner, sandbox: Id, scope: Id, raw: string, body = raw) {
  return read(target(owner, sandbox, scope), raw, body);
}
export function writeSent(owner: Owner, sandbox: Id, session: Id, message: Id, content: string, cards: readonly AtlasCitation[]) {
  return write(messageOK(message) ? target(owner, sandbox, session, message) : undefined, content, content, cards, true);
}
export function readSent(owner: Owner, sandbox: Id, session: Id, message: Id, content: string) {
  if (!content || content.length < 24) return Promise.resolve(empty);
  return read(messageOK(message) ? target(owner, sandbox, session, message) : undefined, content, content);
}
export function resetReferences() { epoch++; draftWrites.clear(); clear(); }
export function flushReferences() { return queue; }
export function subscribeSent(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
