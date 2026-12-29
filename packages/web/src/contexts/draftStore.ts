import type { AtlasCitation } from "../components/chat/atlasCitationState";
import { useCallback, useSyncExternalStore } from "react";

/**
 * Module-scoped store for unsent textarea drafts, keyed by session id.
 *
 * Why this exists: keeping draft state in SessionContext caused every keystroke
 * to re-render the whole chat subtree (MessageStream + all MarkdownMessage
 * children), producing visible input lag once the conversation grew past a few
 * hundred messages. Pulling draft state out of React context and subscribing to
 * it only from the ComposerInput leaf component lets typing skip the list
 * entirely.
 *
 * Why a module-level store rather than per-component useState:
 *   - PromptComposer unmounts when the user switches to the Agents/Trace tab,
 *     so local state would lose the unsent draft.
 *   - Drafts must be isolated per session — switching sessions keeps the
 *     composer mounted but should swap which draft is visible.
 */
export const DRAFT_STORAGE_KEY = "bp.web.composerDrafts.v1";

// Circular dependency prevention: import at module level would create cycles.
// Injected by workspaceReferences module after both are loaded.
let _workspaceRefStoreClearFn: ((sessionId: string) => void) | null = null;

export function _injectWorkspaceRefStoreClear(fn: (sessionId: string) => void): void {
  _workspaceRefStoreClearFn = fn;
}

function defaultLocalStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readPersistedDrafts(storage: Pick<Storage, "getItem"> | null): Map<string, string> {
  if (!storage) return new Map();
  try {
    const parsed = JSON.parse(storage.getItem(DRAFT_STORAGE_KEY) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new Map();
    return new Map(Object.entries(parsed as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0));
  } catch {
    return new Map();
  }
}

const NO_CITATIONS: readonly AtlasCitation[] = [];

export class DraftStore {
  // A receipt can only fold an exact suffix. The original text is still
  // the persisted draft and the only submission payload.
  private onCitationChange?: (scope:string, raw:string, cards:readonly AtlasCitation[])=>void;
  private revisions=new Map<string,number>();

  revision(scope:string){ return this.revisions.get(scope)??0; }

  observeCitations(fn:(scope:string,raw:string,cards:readonly AtlasCitation[])=>void){
    this.onCitationChange=fn;
    return ()=>{if(this.onCitationChange===fn)this.onCitationChange=undefined;};
  }

  restoreCitations(scope:string,raw:string,revision:number,cards:readonly AtlasCitation[]){
    if(!cards.length || this.get(scope)!==raw || this.revision(scope)!==revision || this.getCitations(scope).length)return;
    this.citations.set(scope,cards);
    this.listeners.get(scope)?.forEach(fn=>fn());
  }

  private citations = new Map<string, readonly AtlasCitation[]>();

  getCitations(scope: string): readonly AtlasCitation[] {
    return this.citations.get(scope) ?? NO_CITATIONS;
  }

  revealCitations(): void {
    const changed = Array.from(this.citations.keys());
    this.citations.clear();
    for (const scope of changed) this.listeners.get(scope)?.forEach(fn => fn());
  }

  private drafts: Map<string, string>;
  private listeners = new Map<string, Set<() => void>>();

  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null = defaultLocalStorage()) {
    this.drafts = readPersistedDrafts(storage);
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      if (this.drafts.size === 0) {
        this.storage.removeItem(DRAFT_STORAGE_KEY);
      } else {
        this.storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(Object.fromEntries(this.drafts)));
      }
    } catch {
      // Quota/private mode: keep the in-memory draft for this page lifetime.
    }
  }

  get(sessionId: string): string {
    return this.drafts.get(sessionId) ?? "";
  }

  set(sessionId: string, value: string): void {
    this.setWithCitations(sessionId, value, NO_CITATIONS);
  }

  setWithCitations(sessionId: string, value: string, cards: readonly AtlasCitation[]): void {
    this.revisions.set(sessionId,this.revision(sessionId)+1);
    const previous = this.getCitations(sessionId);
    if (value && cards.length) this.citations.set(sessionId, cards);
    else this.citations.delete(sessionId);
    this.onCitationChange?.(sessionId,value,this.getCitations(sessionId));
    if (this.drafts.get(sessionId) === value) {
      if (previous !== this.getCitations(sessionId)) this.listeners.get(sessionId)?.forEach(fn => fn());
      return;
    }
    if (value.length > 0) this.drafts.set(sessionId, value);
    else {
      this.drafts.delete(sessionId);
      // When clearing a draft, also clear workspace references
      if (_workspaceRefStoreClearFn) {
        _workspaceRefStoreClearFn(sessionId);
      }
    }
    this.persist();
    const subs = this.listeners.get(sessionId);
    if (subs) {
      subs.forEach((listener) => listener());
    }
  }

  subscribe(sessionId: string, listener: () => void): () => void {
    let subs = this.listeners.get(sessionId);
    if (!subs) {
      subs = new Set();
      this.listeners.set(sessionId, subs);
    }
    subs.add(listener);
    return () => {
      const current = this.listeners.get(sessionId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(sessionId);
      }
    };
  }

  delete(sessionId: string): void {
    this.revisions.set(sessionId,this.revision(sessionId)+1);
    this.onCitationChange?.(sessionId,"",NO_CITATIONS);
    this.citations.delete(sessionId);
    this.drafts.delete(sessionId);
    this.persist();
    // Also clear workspace references when deleting a draft scope
    if (_workspaceRefStoreClearFn) {
      _workspaceRefStoreClearFn(sessionId);
    }
    this.listeners.get(sessionId)?.forEach((listener) => listener());
  }

  has(sessionId: string): boolean {
    return this.get(sessionId).length > 0;
  }
}

export const draftStore = new DraftStore();

const NOOP_UNSUBSCRIBE = () => {};
const EMPTY_SUBSCRIBE = (_listener: () => void) => NOOP_UNSUBSCRIBE;
const EMPTY_SNAPSHOT = () => "";

/**
 * Subscribe to the draft for a given session id.
 *
 * When sessionId is null (no active session) returns ["", noop] and does not
 * subscribe to anything — keeps the hook safe to call unconditionally.
 */
export function useDraft(sessionId: string | null): [string, (value: string) => void] {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (sessionId === null) return NOOP_UNSUBSCRIBE;
      return draftStore.subscribe(sessionId, listener);
    },
    [sessionId],
  );
  const getSnapshot = useCallback(
    () => (sessionId === null ? "" : draftStore.get(sessionId)),
    [sessionId],
  );

  const draft = useSyncExternalStore(
    sessionId === null ? EMPTY_SUBSCRIBE : subscribe,
    sessionId === null ? EMPTY_SNAPSHOT : getSnapshot,
  );

  const setDraft = useCallback(
    (value: string) => {
      if (sessionId === null) return;
      draftStore.set(sessionId, value);
    },
    [sessionId],
  );

  return [draft, setDraft];
}

export function useDraftCitations(scope: string | null): readonly AtlasCitation[] {
  const subscribe = useCallback((fn: () => void) =>
    scope ? draftStore.subscribe(scope, fn) : NOOP_UNSUBSCRIBE, [scope]);
  const read = useCallback(() => scope ? draftStore.getCitations(scope) : NO_CITATIONS, [scope]);
  return useSyncExternalStore(subscribe, read, () => NO_CITATIONS);
}
