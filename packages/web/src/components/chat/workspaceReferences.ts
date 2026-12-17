import { useCallback, useSyncExternalStore } from "react";
import { _injectWorkspaceRefStoreClear } from "../../contexts/draftStore";
import { formatFileInsertion } from "./mentionLogic";

/**
 * Sidecar metadata tracking workspace file references added via "Use in conversation".
 *
 * The draft payload owned by draftStore is `body + "\n" + referenceBlock`, where
 * `body` is exactly what the user typed (whitespace included) and the block is
 * built from this list with formatFileInsertion, one path per line. The block is
 * only ever recognised as a suffix when it matches byte-for-byte; anything else
 * is treated as body text, so a display bug can never hide user input. The list
 * stays separate from the text so ComposerInput can show removable chips without
 * misreading user-typed inline code.
 */

export type WorkspaceReference = {
  /** File path exactly as inserted (e.g. `/workspace/data.csv`). */
  path: string;
  /** Display name extracted from path. */
  displayName: string;
};

export type ReferencesBySession = Record<string, WorkspaceReference[]>;
export const WORKSPACE_REF_STORAGE_KEY = "bp.web.workspaceReferences.v1";

function defaultLocalStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readPersistedReferences(
  storage: Pick<Storage, "getItem"> | null,
): ReferencesBySession {
  if (!storage) return {};
  try {
    const parsed = JSON.parse(storage.getItem(WORKSPACE_REF_STORAGE_KEY) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).flatMap(([sessionId, value]) => {
        if (!Array.isArray(value)) return [];
        const refs = value.filter(
          (item): item is WorkspaceReference =>
            item != null &&
            typeof item === "object" &&
            typeof (item as any).path === "string" &&
            typeof (item as any).displayName === "string",
        );
        return refs.length > 0 ? [[sessionId, refs]] : [];
      }),
    );
  } catch {
    return {};
  }
}

const EMPTY_REFERENCES: WorkspaceReference[] = [];

export function extractDisplayName(path: string): string {
  const segments = path.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? path;
}

/** Single newline that joins the user's body to the reference block. */
export const REFERENCE_BLOCK_SEPARATOR = "\n";

/** The exact suffix a payload carries for these references; "" when none. */
export function formatReferenceBlock(references: readonly WorkspaceReference[]): string {
  return references.map((ref) => formatFileInsertion(ref.path)).join(REFERENCE_BLOCK_SEPARATOR);
}

export type DraftPayloadSplit = {
  /** Text the user authored and edits; byte-identical to the stored body. */
  body: string;
  /** False when the payload does not end with the exact suffix for `references`. */
  matched: boolean;
};

/**
 * Split a stored payload into the user's body and the reference suffix.
 *
 * Only an exact match is accepted (empty body, or body + separator + block).
 * On mismatch nothing is stripped: the whole payload is the body and the caller
 * must not render the references as chips.
 */
export function splitDraftPayload(
  raw: string,
  references: readonly WorkspaceReference[],
): DraftPayloadSplit {
  const block = formatReferenceBlock(references);
  if (block.length === 0) return { body: raw, matched: true };
  if (raw === block) return { body: "", matched: true };
  const suffix = REFERENCE_BLOCK_SEPARATOR + block;
  if (raw.endsWith(suffix)) {
    return { body: raw.slice(0, raw.length - suffix.length), matched: true };
  }
  return { body: raw, matched: false };
}

/**
 * Rebuild the payload from the body and references. The body is returned
 * unchanged when there are no references, so an empty list is a no-op.
 */
export function composeDraftPayload(
  body: string,
  references: readonly WorkspaceReference[],
): string {
  const block = formatReferenceBlock(references);
  if (block.length === 0) return body;
  return body.length === 0 ? block : `${body}${REFERENCE_BLOCK_SEPARATOR}${block}`;
}

export class WorkspaceReferenceStore {
  private values: ReferencesBySession;
  private listeners = new Map<string, Set<() => void>>();

  constructor(
    private readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null = defaultLocalStorage(),
  ) {
    this.values = readPersistedReferences(storage);
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      const nonEmpty = Object.fromEntries(
        Object.entries(this.values).filter(([, refs]) => refs.length > 0),
      );
      if (Object.keys(nonEmpty).length === 0) {
        this.storage.removeItem(WORKSPACE_REF_STORAGE_KEY);
      } else {
        this.storage.setItem(WORKSPACE_REF_STORAGE_KEY, JSON.stringify(nonEmpty));
      }
    } catch {
      // Quota/private mode: preserve the module-level state for this page.
    }
  }

  get(sessionId: string): WorkspaceReference[] {
    return this.values[sessionId] ?? EMPTY_REFERENCES;
  }

  private update(sessionId: string, next: ReferencesBySession): void {
    if (next === this.values) return;
    this.values = next;
    this.persist();
    this.listeners.get(sessionId)?.forEach((listener) => listener());
  }

  add(sessionId: string, path: string): void {
    const existing = this.values[sessionId] ?? [];
    if (existing.some((ref) => ref.path === path)) return;
    const ref: WorkspaceReference = {
      path,
      displayName: extractDisplayName(path),
    };
    this.update(sessionId, {
      ...this.values,
      [sessionId]: [...existing, ref],
    });
  }

  remove(sessionId: string, path: string): void {
    const existing = this.values[sessionId];
    if (!existing) return;
    const next = existing.filter((ref) => ref.path !== path);
    if (next.length === existing.length) return;
    this.update(sessionId, {
      ...this.values,
      [sessionId]: next,
    });
  }

  clear(sessionId: string): void {
    if (!this.values[sessionId]) return;
    this.update(sessionId, {
      ...this.values,
      [sessionId]: [],
    });
  }

  delete(sessionId: string): void {
    if (!(sessionId in this.values)) return;
    const { [sessionId]: _removed, ...next } = this.values;
    this.values = next;
    this.persist();
    this.listeners.get(sessionId)?.forEach((listener) => listener());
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
}

export const workspaceReferenceStore = new WorkspaceReferenceStore();

// Inject clear function into draftStore to avoid circular dependency
_injectWorkspaceRefStoreClear((sessionId: string) => {
  workspaceReferenceStore.clear(sessionId);
});

const NOOP_UNSUBSCRIBE = () => {};
const EMPTY_SUBSCRIBE = (_listener: () => void) => NOOP_UNSUBSCRIBE;
const EMPTY_SNAPSHOT = () => EMPTY_REFERENCES;

/**
 * Subscribe to workspace references for a given session id.
 */
export function useWorkspaceReferences(
  sessionId: string | null,
): [WorkspaceReference[], (path: string) => void] {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (sessionId === null) return NOOP_UNSUBSCRIBE;
      return workspaceReferenceStore.subscribe(sessionId, listener);
    },
    [sessionId],
  );
  const getSnapshot = useCallback(
    () => (sessionId === null ? EMPTY_REFERENCES : workspaceReferenceStore.get(sessionId)),
    [sessionId],
  );

  const references = useSyncExternalStore(
    sessionId === null ? EMPTY_SUBSCRIBE : subscribe,
    sessionId === null ? EMPTY_SNAPSHOT : getSnapshot,
  );

  const removeReference = useCallback(
    (path: string) => {
      if (sessionId === null) return;
      workspaceReferenceStore.remove(sessionId, path);
    },
    [sessionId],
  );

  return [references, removeReference];
}
