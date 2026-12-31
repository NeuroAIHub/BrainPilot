import { LoadingShape } from "../LoadingShape";
import { DetailsSection } from "../primitives/DetailsSection";
import { usePreferences } from "../../contexts/PreferencesContext";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Database,
  Download,
  File,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  Package,
  Eye,
  Pencil,
  Save,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { WorkspaceDocument } from "../chat/workspaceFileLink";
import { FileContent } from "../../contracts/backend";
import { runtimeConfig } from "../../config";
import { useSandbox } from "../../contexts/SandboxContext";
import { useSessions } from "../../contexts/SessionContext";
import { useT } from "../../i18n/useT";
import { api, isUploadAbortError, type UploadProgress } from "../../utils/api";
import { downloadBlob } from "../../utils/download";
import { createZipBlob, type ZipEntry } from "../../utils/zip";
import { IconButton } from "../primitives/IconButton";
import { UploadProgressBar } from "../primitives/UploadProgressBar";
import { ONE_MB, MAX_BINARY_PREVIEW, formatBytes, formatModified, getPreviewKind, isMarkdown } from "./filePreview";
import {
  applyDirectoryListing,
  createFileSidebarRoot,
  directoryListingChildren,
  findFileSidebarNode,
  type FileSidebarTreeNode,
} from "./fileSidebarTree";
import {
  restoreNoticeIsCurrent,
  restorePreviewLoadKey,
  shouldReloadRestorePreview,
} from "./workspaceRestoreState";
import { FilePreviewView, PreviewSource } from "./FilePreviewView";
import { PluginPreviewHost } from "./PluginPreviewHost";
import { matchEnabledPreviewer, type EnabledPreviewer } from "./previewerRegistry";
import { ReviewNotice } from "./ReviewNotice";
import "./fileFeedback.css";
import "./workspace-panels.css";

/** #305: in-flight persistent-library upload state for the progress row. */
type DataUploadState = {
  filename: string;
  fileIndex: number;
  fileCount: number;
  fileSize: number;
  percent: number | null;
  phase: UploadProgress["phase"];
};

type FileNode = FileSidebarTreeNode;

/**
 * Identity of the selection an asynchronous mutation was started for: the
 * session, the file and the selection generation. A delete or a save that
 * answers late may only touch the editor while all three still hold.
 */
type WorkspaceOwner = { sandboxId: string | null; epoch: number };
type SelectionOwner = WorkspaceOwner & { path: string; seq: number };

/** A save in flight; same-file reopen waits for its settled disk write. */
type SaveOperation = SelectionOwner & {
  sandboxId: string;
  baseContent: string;
  draft: string;
  /** Resolves (never rejects) once the save settled, successfully or not. */
  done: Promise<void>;
};

type WorkspaceRestoreNotice = {
  restoreKey: string;
  requestKey: string;
  restoredAt: string;
  checkpointId?: string;
  files: string[];
};

type WorkspaceRestorePreviewRequest = {
  restoreKey: string;
  requestKey: string;
  path: string;
  relativePath: string;
  restoredAt: string;
  checkpointId?: string;
};

type FileSidebarProps = {
  isOpen: boolean;
  openFileRequest?: { path: string; line?: number; requestId: number } | null;
  onClose: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onOpenWorkspaceFile?: WorkspaceDocument["open"];
  /**
   * The file this panel is *showing*, after an explicit user action (picking a
   * file in the tree, closing the preview, reopening the pane on a preserved
   * one). The host uses it to keep the address bar honest; it must never be fed
   * back in as `openFileRequest`, or the panel would re-drive itself on every
   * click. Never called for the transient empty selection before an async load
   * completes, so an unapplied deep link is not cleared out from under the user.
   */
  onSelectionLocationChange?: (target: { path: string; line?: number } | null) => void;
  onUseInConversation?: (path: string) => void;
  onResize: (width: number) => void;
  onResizeEnd: () => void;
  onResizeStart: () => void;
  width: number;
};

const MIN_FILE_SIDEBAR_WIDTH = 320;
const MAX_FILE_SIDEBAR_WIDTH = 680;
const MIN_PREVIEW_WIDTH = 360;
const MAX_PREVIEW_WIDTH = 900;
const DEFAULT_PREVIEW_WIDTH = 560;

/**
 * Below this width the tree and a readable preview cannot share the row: the
 * preview takes over the files column and the tree steps aside until the
 * user returns to it. Must stay in sync with the matching media query in
 * fileFeedback.css.
 */
const COMPACT_PREVIEW_QUERY = "(max-width: 1199px)";

function useCompactPreviewLayout(): boolean {
  const [isCompact, setIsCompact] = useState(
    () => typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia(COMPACT_PREVIEW_QUERY).matches,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(COMPACT_PREVIEW_QUERY);
    const apply = () => setIsCompact(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);
  return isCompact;
}

// #257: the panel shows TWO addressable roots as distinct top-level nodes —
// the per-session workspace (`/workspace`) and the shared cross-session
// persistent library (`/data`). They hang off a synthetic, never-rendered
// container so the existing recursive tree helpers work unchanged.
const WORKSPACE_ROOT_PATH = "/workspace";
const DATA_ROOT_PATH = "/data";

export function isInlineEditable(name: string): boolean {
  return /\.(?:md|txt)$/i.test(name);
}

function notifyFileSourcesChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("brainpilot:files-changed"));
  }
}

function parentPath(path: string): string {
  const index = path.lastIndexOf("/");
  return index > 0 ? path.slice(0, index) : WORKSPACE_ROOT_PATH;
}

function joinPath(parent: string, name: string) {
  return `${parent.replace(/\/$/, "")}/${name}`;
}

function basename(path: string) {
  return path.split("/").filter(Boolean).pop() || "download";
}

function workspaceRelativePath(path: string) {
  if (path === "/workspace") {
    return "workspace";
  }
  return path.startsWith("/workspace/") ? path.slice("/workspace/".length) : path.replace(/^\/+/, "");
}

function workspaceRestoreKey(restore: {
  changeId?: string;
  restoredAt?: string;
  checkpointId?: string;
}): string {
  return restore.changeId
    ?? restore.restoredAt
    ?? restore.checkpointId
    ?? "workspace-restore";
}

function removeNestedSelections(paths: string[]): string[] {
  return [...paths]
    .sort((a, b) => a.length - b.length)
    .filter((path, index, sorted) => !sorted.slice(0, index).some((parent) => path.startsWith(`${parent}/`)));
}

/** #307: roots shown as tiers — never deletable from the file tree UI. */
export function isProtectedRoot(path: string): boolean {
  return path === WORKSPACE_ROOT_PATH || path === DATA_ROOT_PATH || path === "/data/datasets/.jobs.json";
}

/** True when `path` is `deleted` or a descendant of it. */
export function isPathUnderOrEqual(path: string, deleted: string): boolean {
  return path === deleted || path.startsWith(`${deleted}/`);
}

/** Minimal tree shape for `removeNode` (FileNode satisfies this). */
export type PathTreeNode = { path: string; children?: PathTreeNode[] };

/** Drop `targetPath` from the tree (any depth). */
export function removeNode<T extends PathTreeNode>(root: T, targetPath: string): T {
  if (root.children) {
    const filtered = root.children
      .filter((child) => child.path !== targetPath)
      .map((child) => removeNode(child as T, targetPath));
    return { ...root, children: filtered };
  }
  return root;
}

function prunePathsUnder(paths: Set<string>, deleted: string): Set<string> {
  const next = new Set<string>();
  for (const path of paths) {
    if (!isPathUnderOrEqual(path, deleted)) {
      next.add(path);
    }
  }
  return next;
}

function FileIcon({ node }: { node: FileNode }) {
  const iconSize = 16;
  const iconStroke = 1.75;
  if (node.type === "folder" || node.type === "symlink") {
    return <Folder size={iconSize} strokeWidth={iconStroke} />;
  }
  if (/\.(png|jpg|jpeg|gif|webp|svg)$/i.test(node.name)) {
    return <FileImage size={iconSize} strokeWidth={iconStroke} />;
  }
  if (/\.(md|txt)$/i.test(node.name)) {
    return <FileText size={iconSize} strokeWidth={iconStroke} />;
  }
  if (/\.(csv|json|yaml|yml)$/i.test(node.name)) {
    return <Database size={iconSize} strokeWidth={iconStroke} />;
  }
  if (/\.(py|ts|tsx|js|jsx)$/i.test(node.name)) {
    return <Package size={iconSize} strokeWidth={iconStroke} />;
  }
  return <File size={iconSize} strokeWidth={iconStroke} />;
}

function sortNodes(nodes: FileNode[]): FileNode[] {
  return [...nodes].sort((a, b) => {
    const aIsFolder = a.type === "folder" || a.type === "symlink";
    const bIsFolder = b.type === "folder" || b.type === "symlink";
    if (aIsFolder !== bIsFolder) {
      return aIsFolder ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
}

/**
 * Turn raw runtime upload errors into short, human-readable copy. The runtime
 * returns `file too large: N bytes exceeds limit of M` (#256); without this the
 * long byte strings dominate the sidebar and look like a crash dump.
 */
function formatSidebarError(message: string, t: (key: string, params?: Record<string, string | number>) => string): string {
  const match = message.match(/file too large:\s*(\d+)\s*bytes exceeds limit of\s*(\d+)/i);
  if (match) {
    const size = Number(match[1]);
    const limit = Number(match[2]);
    if (Number.isFinite(size) && Number.isFinite(limit)) {
      return t("files.error.tooLarge", { size: formatBytes(size), limit: formatBytes(limit) });
    }
  }
  // Stream path uses a slightly shorter form before size is known in the catch.
  const streamMatch = message.match(/file too large:\s*exceeds limit of\s*(\d+)/i);
  if (streamMatch) {
    const limit = Number(streamMatch[1]);
    if (Number.isFinite(limit)) {
      return t("files.error.tooLargeLimitOnly", { limit: formatBytes(limit) });
    }
  }
  return message;
}

export function FileSidebar({
  isOpen,
  openFileRequest,
  onClose,
  onDirtyChange,
  onSelectionLocationChange,
  onOpenWorkspaceFile,
  onUseInConversation,
  onResize,
  onResizeEnd,
  onResizeStart,
  width,
}: FileSidebarProps) {
  const { currentSandbox } = useSandbox();
  // `tasks` is the current session's ledger only; older hosts may not provide it.
  const { currentSession, messages, tasks } = useSessions();
  // The runtime always addresses a workspace by session id (workspaces/<sid>/),
  // never by container id — in both local and remote mode. A container can host
  // several sessions, and the file tree shows the *current session's* workspace.
  // (#168) `currentSandbox.status` still gates whether files are live; the
  // variable name stays `sandboxId` only because the call sites/sub-component
  // prop are named that way — it has always carried the session id in local
  // mode. A full rename rides with the planned session-management cleanup.
  // Local /data is independent of a session, just like the composer's @ picker.
  const sandboxId = currentSession?.id ?? (runtimeConfig.localMode ? currentSandbox?.id : null) ?? null;
  const t = useT();
  const [tree, setTree] = useState<FileNode>(createFileSidebarRoot);
  // Both roots start expanded so the two tiers are visible at a glance.
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(
    () => new Set([WORKSPACE_ROOT_PATH, DATA_ROOT_PATH]),
  );
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [selectedContent, setSelectedContent] = useState<FileContent | null>(null);
  const [draftContent, setDraftContent] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [savingOwner, setSavingOwner] = useState<SaveOperation | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [conflictContent, setConflictContent] = useState<FileContent | null>(null);
  const [requestedLine, setRequestedLine] = useState<number | undefined>(undefined);
  const [selectedDownloadPaths, setSelectedDownloadPaths] = useState<Set<string>>(() => new Set());
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isDownloadingSelection, setIsDownloadingSelection] = useState(false);
  // #307: paths currently mid-delete (row + batch); disables repeat clicks.
  const [isDeleting, setIsDeleting] = useState<Set<string>>(() => new Set());
  const [isDeletingSelection, setIsDeletingSelection] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPreviewMaximized, setIsPreviewMaximized] = useState(false);
  // Compact layout (≤1199px): the preview occupies the files column. Stowing
  // it brings the tree back *with* its selection and expansion intact; on a
  // wide viewport closing the preview keeps the established deselect behavior.
  const isCompactPreview = useCompactPreviewLayout();
  const [isPreviewStowed, setIsPreviewStowed] = useState(false);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const previewPanelRef = useRef<HTMLElement | null>(null);
  const previewWasVisibleRef = useRef(false);
  const [restoreNotice, setRestoreNotice] = useState<WorkspaceRestoreNotice | null>(null);
  const handledRestoreRef = useRef<{ restoreKey: string | null; paths: Set<string> }>({
    restoreKey: null,
    paths: new Set(),
  });
  // #305: replace boolean busy with progress UI state; null = idle.
  const [dataUploadState, setDataUploadState] = useState<DataUploadState | null>(null);
  const dataUploadAbortRef = useRef<AbortController | null>(null);
  const isUploadingToData = dataUploadState != null;
  const resizeStartRef = useRef<{ pointerX: number; width: number } | null>(null);
  const dataUploadInputRef = useRef<HTMLInputElement | null>(null);
  const isDirty = selectedContent !== null && draftContent !== selectedContent.content;
  // Numbers the selections whose content is read asynchronously. A read for A
  // that answers after the user picked B — or closed the preview — must not
  // write A's content or A's error over what is on screen now.
  const selectionRequestRef = useRef(0);
  const beginSelectionRequest = () => (selectionRequestRef.current += 1);
  const isLatestSelectionRequest = (seq: number) => selectionRequestRef.current === seq;
  const workspaceEpochRef = useRef(0);
  const [listing, setListing] = useState(() => new Set<string>());
  const directoryRequestsRef = useRef(new Map<string, number>());

  // Synchronous mirrors of what the panel shows *right now*. React state is
  // only current as of the last render, so a mutation that answers late has to
  // consult these rather than the values its closure captured.
  const isMountedRef = useRef(true);
  const selectedPathRef = useRef<string | null>(null);
  const sandboxIdRef = useRef<string | null>(sandboxId);
  const isOpenRef = useRef(isOpen);
  const sandboxReadyRef = useRef(currentSandbox?.status === "running");
  const saveOperationsRef = useRef(new Map<string, SaveOperation>());
  const saveKey = (id: string, path: string) => `${id}\0${path}`;
  const isSaving = Boolean(
    savingOwner
    && savingOwner.sandboxId === sandboxId
    && savingOwner.path === selectedPath
    && savingOwner.seq === selectionRequestRef.current
    && savingOwner.epoch === workspaceEpochRef.current,
  );

  /** Every selection change goes through here, so the mirror never lags. */
  const setSelection = useCallback((path: string | null) => {
    selectedPathRef.current = path;
    setSelectedPath(path);
  }, []);

  /** True while the editor on screen is still the one that started the work. */
  const ownsSelection = useCallback(
    (owner: SelectionOwner) =>
      isMountedRef.current
      && isOpenRef.current
      && sandboxReadyRef.current
      && sandboxIdRef.current === owner.sandboxId
      && workspaceEpochRef.current === owner.epoch
      && selectedPathRef.current === owner.path
      && selectionRequestRef.current === owner.seq,
    [],
  );

  /**
   * Weaker claim than `ownsSelection`: the panel is still mounted on the same
   * session, so tree/error state may be updated even though the selection
   * itself has moved on.
   */
  const ownsWorkspace = useCallback(
    (owner: WorkspaceOwner) => isMountedRef.current
      && sandboxIdRef.current === owner.sandboxId
      && workspaceEpochRef.current === owner.epoch,
    [],
  );

  useLayoutEffect(() => {
    const nextReady = currentSandbox?.status === "running";
    const workspaceChanged = sandboxIdRef.current !== sandboxId;
    if (workspaceChanged || isOpenRef.current !== isOpen || sandboxReadyRef.current !== nextReady) {
      workspaceEpochRef.current += 1;
      setListing(new Set());
      selectionRequestRef.current += 1;
      setIsDeleting(new Set());
      setIsDeletingSelection(false);
      setSavingOwner(null);
    }
    sandboxIdRef.current = sandboxId;
    isOpenRef.current = isOpen;
    sandboxReadyRef.current = nextReady;
    if (workspaceChanged) {
      // A new session must not display the previous workspace's tree or draft.
      setTree(createFileSidebarRoot());
      setSelection(null);
      setSelectedContent(null);
      setDraftContent("");
      setIsEditing(false);
      setEditError(null);
      setConflictContent(null);
      setSelectedDownloadPaths(new Set());
      setIsPreviewStowed(false);
    }
  }, [currentSandbox?.status, isOpen, sandboxId, setSelection]);

  useLayoutEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      // Retire every pending generation so a read or a save that answers after
      // the panel is gone cannot call back into it.
      selectionRequestRef.current += 1;
      selectedPathRef.current = null;
    };
  }, []);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [isDirty]);

  useEffect(() => () => dataUploadAbortRef.current?.abort(), []);

  // #156: in local mode, surface the real on-disk workspace dir so users know
  // which directory the agent writes into. `workspacesRoot` comes from the
  // backend (gated to local mode there too); the per-session dir is
  // `<workspacesRoot>/<sessionId>`. Null in hosted mode → keep showing the
  // virtual `/workspace` and never disclose a host path.
  const [workspacesRoot, setWorkspacesRoot] = useState<string | null>(null);
  useEffect(() => {
    if (!runtimeConfig.localMode) return;
    let cancelled = false;
    void api.getInfo().then((info) => {
      if (!cancelled && info.localMode && info.workspacesRoot) {
        setWorkspacesRoot(info.workspacesRoot);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Join with the platform's separator: a Windows root contains "\", a POSIX
  // root "/". Detect from the root itself rather than assuming the host.
  const realWorkspacePath = useMemo(() => {
    if (!workspacesRoot || !currentSession?.id) return null;
    const sepChar = workspacesRoot.includes("\\") && !workspacesRoot.includes("/") ? "\\" : "/";
    return `${workspacesRoot.replace(/[\\/]$/, "")}${sepChar}${currentSession.id}`;
  }, [workspacesRoot, currentSession?.id]);

  // Map a virtual `/workspace[/...]` path to its real on-disk equivalent for
  // display. Returns the original virtual path when no real root is known.
  const toDisplayPath = useCallback(
    (virtualPath: string): string => {
      if (!realWorkspacePath) return virtualPath;
      const sepChar = realWorkspacePath.includes("\\") && !realWorkspacePath.includes("/") ? "\\" : "/";
      if (virtualPath === "/workspace") return realWorkspacePath;
      if (virtualPath.startsWith("/workspace/")) {
        const rel = virtualPath.slice("/workspace/".length).split("/").join(sepChar);
        return `${realWorkspacePath}${sepChar}${rel}`;
      }
      return virtualPath;
    },
    [realWorkspacePath],
  );

  const loadDirectory = useCallback(
    async (path: string) => {
      const owner: WorkspaceOwner = { sandboxId, epoch: workspaceEpochRef.current };
      const request = (directoryRequestsRef.current.get(path) ?? 0) + 1;
      directoryRequestsRef.current.set(path, request);
      const isCurrent = () => ownsWorkspace(owner)
        && isOpenRef.current
        && sandboxReadyRef.current
        && directoryRequestsRef.current.get(path) === request;
      if (!currentSession && path === WORKSPACE_ROOT_PATH) {
        if (isCurrent()) setTree(applyDirectoryListing(path, []));
        return;
      }
      if (!currentSandbox || currentSandbox.status !== "running" || !sandboxId) {
        // #193 diagnostics: distinguish "panel gated off" from "listed but empty".
        // Logs the exact reason the gate blocked the load so a user (esp. on
        // Windows, where the empty-panel report originates) can paste it back.
        console.warn("[FileSidebar] load skipped — sandbox not ready", {
          path,
          sandboxId,
          hasSandbox: !!currentSandbox,
          sandboxStatus: currentSandbox?.status ?? null,
        });
        if (ownsWorkspace(owner)) setError(t("files.error.notRunning"));
        return;
      }
      if (isCurrent()) {
        setError(null);
        setListing(current => new Set(current).add(path));
      }
      try {
        // #193 diagnostics: log the exact request being addressed so an empty or
        // failing listing can be traced to the real sandboxId + path on the wire.
        console.debug("[FileSidebar] listFiles", { sandboxId, path });
        const entries = await api.sandbox.listFiles(sandboxId, path);
        console.debug("[FileSidebar] listFiles ok", { sandboxId, path, count: entries.length });
        if (isCurrent()) setTree(applyDirectoryListing(path, entries));
      } catch (err) {
        // The runtime now returns a distinct error (instead of an empty array)
        // when readdir fails for a reason other than ENOENT (#193). Surface it
        // rather than leaving the panel stuck loading with no feedback.
        console.error("[FileSidebar] listFiles failed", { sandboxId, path, error: err });
        if (isCurrent()) setError(err instanceof Error ? err.message : t("files.error.loadFailed"));
      } finally {
        if (isCurrent()) setListing(current => {
          const next = new Set(current);
          next.delete(path);
          return next;
        });
      }
    },
    [currentSandbox, currentSession, ownsWorkspace, sandboxId, t],
  );

  const selectedNode = useMemo(() => findFileSidebarNode(tree, selectedPath), [selectedPath, tree]);
  const selectedFile = selectedNode?.type === "file" ? selectedNode : null;
  const selectedDownloadCount = selectedDownloadPaths.size;

  const latestWorkspaceRestore = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const view = messages[index].systemMessage;
      if (view?.code === "workspace_restored" && view.workspaceRestore) {
        return { restore: view.workspaceRestore, messageIndex: index };
      }
    }
    return null;
  }, [messages]);

  const latestRestoreKey = latestWorkspaceRestore
    ? workspaceRestoreKey(latestWorkspaceRestore.restore)
    : null;
  const latestRestoreIsLastMessage = latestWorkspaceRestore?.messageIndex === messages.length - 1;
  const restoreIsLatest = latestWorkspaceRestore
    ? restoreNoticeIsCurrent({
      restoreMessageIndex: latestWorkspaceRestore.messageIndex,
      messageCount: messages.length,
      isDirty,
      successfullyReloaded: true,
    })
    : false;

  const isRestorePathHandled = useCallback((restoreKey: string, relativePath: string): boolean => {
    const handled = handledRestoreRef.current;
    return handled.restoreKey === restoreKey && handled.paths.has(relativePath);
  }, []);

  const markRestorePathHandled = useCallback((restoreKey: string, relativePath: string): void => {
    const handled = handledRestoreRef.current;
    if (handled.restoreKey !== restoreKey) {
      handled.restoreKey = restoreKey;
      handled.paths = new Set();
    }
    handled.paths.add(relativePath);
  }, []);

  const selectedRelativePath = selectedPath ? workspaceRelativePath(selectedPath) : null;
  const selectedFileAffected = Boolean(
    selectedRelativePath && latestWorkspaceRestore?.restore.files.includes(selectedRelativePath),
  );
  const alreadyReloaded = Boolean(
    latestRestoreKey
    && selectedRelativePath
    && isRestorePathHandled(latestRestoreKey, selectedRelativePath),
  );
  const shouldReloadSelectedRestore = shouldReloadRestorePreview({
    isOpen,
    sandboxReady: currentSandbox?.status === "running" && Boolean(sandboxId),
    hasSelectedFile: Boolean(selectedFile && selectedPath && selectedRelativePath),
    selectedFileAffected,
    isDirty,
    restoreIsLatest,
    alreadyReloaded,
  });
  const restorePreviewRequest: WorkspaceRestorePreviewRequest | null = (
    shouldReloadSelectedRestore
    && latestWorkspaceRestore
    && latestRestoreKey
    && selectedPath
    && selectedRelativePath
  )
    ? {
      restoreKey: latestRestoreKey,
      requestKey: JSON.stringify([latestRestoreKey, selectedRelativePath]),
      path: selectedPath,
      relativePath: selectedRelativePath,
      restoredAt: latestWorkspaceRestore.restore.restoredAt ?? new Date().toISOString(),
      checkpointId: latestWorkspaceRestore.restore.checkpointId,
    }
    : null;

  const completeRestoreReload = useCallback((request: WorkspaceRestorePreviewRequest): void => {
    if (
      !restoreIsLatest
      || latestRestoreKey !== request.restoreKey
      || selectedPath !== request.path
      || isDirty
    ) return;
    markRestorePathHandled(request.restoreKey, request.relativePath);
    setRestoreNotice({
      restoreKey: request.restoreKey,
      requestKey: request.requestKey,
      restoredAt: request.restoredAt,
      checkpointId: request.checkpointId,
      files: [request.relativePath],
    });
  }, [isDirty, latestRestoreKey, markRestorePathHandled, restoreIsLatest, selectedPath]);

  useEffect(() => {
    setRestoreNotice((current) => {
      if (!current) return current;
      return restoreIsLatest && current.restoreKey === latestRestoreKey ? current : null;
    });
  }, [latestRestoreKey, restoreIsLatest]);

  useEffect(() => {
    if (!restorePreviewRequest || !sandboxId || !selectedFile) return;
    const request = restorePreviewRequest;
    setRestoreNotice(null);
    void loadDirectory(WORKSPACE_ROOT_PATH);

    // Binary and plugin previews own their byte loading below. They complete
    // the request only after the new blob/plugin render is ready.
    if (getPreviewKind(selectedFile.name) !== "text" || selectedFile.size > ONE_MB) return;

    let cancelled = false;
    void api.sandbox.readFile(sandboxId, request.path).then((loaded) => {
      if (cancelled) return;
      setSelectedContent(loaded);
      setDraftContent(loaded.content);
      setEditError(null);
      setConflictContent(null);
      completeRestoreReload(request);
    }).catch(() => {
      if (cancelled) return;
      setSelectedContent(null);
      setDraftContent("");
      setRestoreNotice(null);
      setEditError(t("files.preview.restoredMissing"));
    });
    return () => {
      cancelled = true;
    };
  }, [completeRestoreReload, loadDirectory, restorePreviewRequest?.requestKey, sandboxId, selectedFile?.name, selectedFile?.size, t]);

  useEffect(() => {
    if (isDirty) setRestoreNotice(null);
  }, [isDirty]);

  useEffect(() => {
    if (isOpen && currentSandbox?.status === "running") {
      // Load both tiers so each root shows its contents on open.
      void loadDirectory(WORKSPACE_ROOT_PATH);
      void loadDirectory(DATA_ROOT_PATH);
    }
    if (!isOpen || currentSandbox?.status !== "running") {
      // Dropping the selection also retires its pending read, so a late reply
      // cannot repopulate the preview after the pane closed. The URL is left
      // alone on purpose: this also runs while the sandbox is not yet running,
      // and a deep link must survive until it can be applied.
      selectionRequestRef.current += 1;
      setSelectedDownloadPaths(new Set());
      setSelection(null);
      setSelectedContent(null);
      setDraftContent("");
      setIsEditing(false);
      setEditError(null);
      setConflictContent(null);
      setIsPreviewMaximized(false);
      setIsPreviewStowed(false);
    }
  }, [currentSandbox?.status, isOpen, loadDirectory, setSelection]);

  const previewVisible = Boolean(isOpen && selectedFile && !isPreviewStowed);

  // Leaving the compact layout restores the regular desktop overlay behavior.
  useEffect(() => {
    if (!isCompactPreview) setIsPreviewStowed(false);
  }, [isCompactPreview]);

  // Keyboard continuity: in the compact layout the tree is hidden while the
  // preview replaces its column, so move focus into the preview when it opens
  // and back to the selected file row when the tree returns.
  useLayoutEffect(() => {
    const wasVisible = previewWasVisibleRef.current;
    previewWasVisibleRef.current = previewVisible;
    if (!isCompactPreview) return;
    if (previewVisible && !wasVisible) {
      previewPanelRef.current?.focus();
      return;
    }
    // Only hand focus back to the tree while the pane itself stays open;
    // closing the whole pane must not park focus in a hidden sidebar.
    if (!previewVisible && wasVisible && isOpen) {
      const target = sidebarRef.current?.querySelector<HTMLElement>(
        ".file-row.is-selected .file-row__open",
      ) ?? sidebarRef.current?.querySelector<HTMLElement>(".file-tier__toggle");
      target?.focus();
    }
  }, [isCompactPreview, isOpen, previewVisible]);

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      if (!resizeStartRef.current) {
        return;
      }
      const delta = resizeStartRef.current.pointerX - event.clientX;
      const nextWidth = Math.max(
        MIN_FILE_SIDEBAR_WIDTH,
        Math.min(MAX_FILE_SIDEBAR_WIDTH, resizeStartRef.current.width + delta),
      );
      onResize(nextWidth);
    };
    const handlePointerUp = () => {
      if (!resizeStartRef.current) {
        return;
      }
      resizeStartRef.current = null;
      onResizeEnd();
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [onResize, onResizeEnd]);

  const useSelectedFileInConversation = () => {
    if (!selectedFile || !onUseInConversation || !confirmDiscard()) return;
    onUseInConversation(selectedFile.path);
  };

  const getNodeForPath = useCallback((path: string) => findFileSidebarNode(tree, path), [tree]);

  const loadDirectoryEntries = useCallback(
    async (path: string): Promise<FileNode[]> => {
      if (!sandboxId) {
        throw new Error("No active sandbox");
      }
      const cached = findFileSidebarNode(tree, path);
      if (cached?.loaded && cached.children) {
        return cached.children;
      }
      const entries = await api.sandbox.listFiles(sandboxId, path);
      const children = sortNodes(directoryListingChildren(path, entries));
      setTree(applyDirectoryListing(path, children));
      return children;
    },
    [sandboxId, tree],
  );

  const collectZipEntries = useCallback(
    async (node: FileNode, zipEntries: ZipEntry[]) => {
      if (!sandboxId) {
        throw new Error("No active sandbox");
      }
      if (node.type === "folder" || node.type === "symlink") {
        const children = sortNodes(await loadDirectoryEntries(node.path));
        if (children.length === 0) {
          zipEntries.push({ path: `${workspaceRelativePath(node.path)}/`, data: new Uint8Array() });
          return;
        }
        for (const child of children) {
          await collectZipEntries(child, zipEntries);
        }
        return;
      }

      const blob = await api.sandbox.readRawFile(sandboxId, node.path);
      zipEntries.push({
        path: workspaceRelativePath(node.path),
        data: new Uint8Array(await blob.arrayBuffer()),
      });
    },
    [sandboxId, loadDirectoryEntries],
  );

  const toggleDownloadSelection = useCallback((path: string) => {
    setSelectedDownloadPaths((current) => {
      const next = new Set(current);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }, []);

  const clearDownloadSelection = useCallback(() => {
    setSelectedDownloadPaths(new Set());
  }, []);

  /**
   * #307: after a successful delete, drop the node and any dependent UI state.
   *
   * The file is already gone on the server. Pickers in the same workspace are
   * notified. Whether the *preview* closes is decided against the selection as
   * it stands now (`selectedPathRef`), never against the one captured when the
   * request went out: deleting A must not close — or silently un-dirty — a B
   * the user opened and edited while A was being deleted.
   */
  const applyLocalDelete = useCallback(
    (deletedPath: string, owner: WorkspaceOwner) => {
      if (ownsWorkspace(owner)) {
        setTree((current) => removeNode(current, deletedPath));
        setExpandedPaths((current) => prunePathsUnder(current, deletedPath));
        setSelectedDownloadPaths((current) => prunePathsUnder(current, deletedPath));
        const livePath = selectedPathRef.current;
        if (livePath != null && isPathUnderOrEqual(livePath, deletedPath)) {
          // Retire any read still in flight for the file we are closing.
          selectionRequestRef.current += 1;
          setSelection(null);
          setSelectedContent(null);
          setIsPreviewMaximized(false);
          onSelectionLocationChange?.(null);
        }
        notifyFileSourcesChanged();
      }
    },
    [onSelectionLocationChange, ownsWorkspace, setSelection],
  );

  const markDeleting = useCallback((paths: string[], on: boolean) => {
    setIsDeleting((current) => {
      const next = new Set(current);
      for (const path of paths) {
        if (on) next.add(path);
        else next.delete(path);
      }
      return next;
    });
  }, []);

  const handleDeleteOne = useCallback(
    async (node: FileNode) => {
      if (!sandboxId || isProtectedRoot(node.path) || isDeleting.has(node.path)) {
        return;
      }
      if (!window.confirm(t("files.confirmDelete", { name: node.name }))) {
        return;
      }
      markDeleting([node.path], true);
      setError(null);
      const owner: WorkspaceOwner = { sandboxId, epoch: workspaceEpochRef.current };
      try {
        await api.sandbox.deleteFile(sandboxId, node.path);
        applyLocalDelete(node.path, owner);
      } catch (err) {
        if (ownsWorkspace(owner)) {
          setError(err instanceof Error ? err.message : t("files.error.deleteFailed"));
        }
      } finally {
        if (ownsWorkspace(owner)) markDeleting([node.path], false);
      }
    },
    [sandboxId, isDeleting, t, markDeleting, applyLocalDelete, ownsWorkspace],
  );

  const handleDeleteSelected = useCallback(async () => {
    if (!sandboxId || isDeletingSelection || isDownloadingSelection) {
      return;
    }
    const paths = removeNestedSelections(Array.from(selectedDownloadPaths)).filter(
      (path) => !isProtectedRoot(path),
    );
    if (!paths.length) {
      return;
    }
    if (!window.confirm(t("files.confirmDeleteBatch", { count: paths.length }))) {
      return;
    }
    setIsDeletingSelection(true);
    markDeleting(paths, true);
    setError(null);
    const owner: WorkspaceOwner = { sandboxId, epoch: workspaceEpochRef.current };
    try {
      for (const path of paths) {
        try {
          await api.sandbox.deleteFile(sandboxId, path);
          applyLocalDelete(path, owner);
        } catch (err) {
          if (ownsWorkspace(owner)) {
            setError(err instanceof Error ? err.message : t("files.error.deleteFailed"));
          }
          break;
        }
      }
    } finally {
      if (ownsWorkspace(owner)) {
        markDeleting(paths, false);
        setIsDeletingSelection(false);
      }
    }
  }, [
    sandboxId,
    isDeletingSelection,
    isDownloadingSelection,
    selectedDownloadPaths,
    t,
    markDeleting,
    applyLocalDelete,
    ownsWorkspace,
  ]);

  const downloadPaths = useCallback(
    async (paths: string[]) => {
      if (!sandboxId || isDownloadingSelection) {
        return;
      }
      const requestedPaths = removeNestedSelections(paths);
      if (!requestedPaths.length) {
        return;
      }

      setIsDownloadingSelection(true);
      setError(null);
      try {
        const nodes = requestedPaths.map((path) => {
          const node = getNodeForPath(path);
          if (!node) {
            throw new Error(`Cannot find ${path}`);
          }
          return node;
        });

        if (nodes.length === 1 && nodes[0].type === "file") {
          const blob = await api.sandbox.readRawFile(sandboxId, nodes[0].path);
          downloadBlob(blob, nodes[0].name);
          return;
        }

        const zipEntries: ZipEntry[] = [];
        for (const node of nodes) {
          await collectZipEntries(node, zipEntries);
        }
        const filename = nodes.length === 1 ? `${basename(nodes[0].path)}.zip` : "workspace-files.zip";
        downloadBlob(createZipBlob(zipEntries), filename);
      } catch (err) {
        setError(err instanceof Error ? err.message : t("files.error.downloadFailed"));
      } finally {
        setIsDownloadingSelection(false);
      }
    },
    [collectZipEntries, sandboxId, getNodeForPath, isDownloadingSelection],
  );

  const refreshFiles = async () => {
    setIsRefreshing(true);
    setRestoreNotice(null);
    try {
      const paths = Array.from(expandedPaths);
      for (const path of paths.length ? paths : [WORKSPACE_ROOT_PATH, DATA_ROOT_PATH]) {
        await loadDirectory(path);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("files.error.refreshFailed"));
    } finally {
      setIsRefreshing(false);
    }
  };

  // #257: upload file(s) into the persistent library (/data), then refresh that
  // subtree so they appear. Distinct from the composer's attachment upload —
  // this targets the cross-session root, not the session.
  // #305: sequential multi-file with progress + cancel. Refresh only when at
  // least one file succeeded (including partial batch after cancel).
  const handleDataUpload = async (files: FileList | null) => {
    if (!files || files.length === 0 || !sandboxId) return;
    const list = Array.from(files);
    const controller = new AbortController();
    dataUploadAbortRef.current = controller;
    setError(null);
    let completedCount = 0;
    try {
      for (let i = 0; i < list.length; i++) {
        if (controller.signal.aborted) break;
        const file = list[i]!;
        setDataUploadState({
          filename: file.name,
          fileIndex: i + 1,
          fileCount: list.length,
          fileSize: file.size,
          percent: null,
          phase: "uploading",
        });
        await api.sandbox.uploadFile(sandboxId, `${DATA_ROOT_PATH}/${file.name}`, file, {
          signal: controller.signal,
          onProgress: (p) => {
            setDataUploadState((prev) =>
              prev && prev.filename === file.name
                ? { ...prev, percent: p.percent, phase: p.phase }
                : prev,
            );
          },
        });
        completedCount += 1;
      }
      if (completedCount > 0) {
        setExpandedPaths((current) => new Set(current).add(DATA_ROOT_PATH));
        await loadDirectory(DATA_ROOT_PATH);
        notifyFileSourcesChanged();
      }
    } catch (err) {
      if (!isUploadAbortError(err)) {
        setError(err instanceof Error ? err.message : t("files.error.uploadFailed"));
      }
      // Partial success before a hard failure: still refresh so written files show.
      if (completedCount > 0) {
        setExpandedPaths((current) => new Set(current).add(DATA_ROOT_PATH));
        try {
          await loadDirectory(DATA_ROOT_PATH);
          notifyFileSourcesChanged();
        } catch {
          // loadDirectory already surfaces its own error
        }
      }
    } finally {
      dataUploadAbortRef.current = null;
      setDataUploadState(null);
      if (dataUploadInputRef.current) dataUploadInputRef.current.value = "";
    }
  };

  const cancelDataUpload = () => {
    dataUploadAbortRef.current?.abort();
  };

  const toggleFolder = async (node: FileNode) => {
    setExpandedPaths((current) => {
      const next = new Set(current);
      if (next.has(node.path)) {
        next.delete(node.path);
      } else {
        next.add(node.path);
      }
      return next;
    });
    if (!node.loaded) {
      await loadDirectory(node.path);
    }
  };

  const confirmDiscard = useCallback(() => {
    return !isDirty || window.confirm(t("files.editor.confirmDiscard"));
  }, [isDirty, t]);

  /**
   * Compact layout only: put the preview aside and bring the tree back with
   * its selection, expansion and scroll intact. Nothing is deselected, so the
   * same row reopens the preview and the address bar stays truthful.
   */
  const stowPreview = () => {
    if (!confirmDiscard()) return;
    setIsPreviewMaximized(false);
    setIsPreviewStowed(true);
  };

  /**
   * Closing in the compact layout returns to the tree *without* dropping the
   * selection; on a wide viewport the established close (deselect + clear the
   * location) is unchanged.
   */
  const closePreview = () => {
    if (!confirmDiscard()) return;
    if (isCompactPreview) {
      setIsPreviewMaximized(false);
      setIsPreviewStowed(true);
      return;
    }
    beginSelectionRequest();
    onSelectionLocationChange?.(null);
    setSelection(null);
    setSelectedContent(null);
    setDraftContent("");
    setIsEditing(false);
    setEditError(null);
    setConflictContent(null);
    setIsPreviewMaximized(false);
  };

  /**
   * `discardConfirmed`: the caller already ran the unsaved-changes prompt.
   * `publishLocation`: report the new selection to the host so it can update the
   * URL. Off for a link-driven open, whose URL the host wrote before asking.
   */
  type SelectFileOptions = { discardConfirmed?: boolean; publishLocation?: boolean };

  const selectFile = async (node: FileNode, line?: number, options: SelectFileOptions = {}) => {
    const { discardConfirmed = false, publishLocation = true } = options;
    const isSamePath = node.path === selectedPath;
    if (isSamePath) {
      // Re-selecting the open file keeps whatever line target it already has
      // (a plain tree click carries none), so a deep link's line is not lost.
      // In the compact layout it also reopens a preview stowed for the tree.
      setIsPreviewStowed(false);
      if (line !== undefined) setRequestedLine(line);
      if (publishLocation) {
        onSelectionLocationChange?.({ path: node.path, line: line ?? requestedLine });
      }
      return;
    }
    if (!discardConfirmed && !confirmDiscard()) return;
    const seq = beginSelectionRequest();
    setSelection(node.path);
    setIsPreviewStowed(false);
    setSelectedContent(null);
    setDraftContent("");
    setIsEditing(false);
    setEditError(null);
    setConflictContent(null);
    setRestoreNotice(null);
    setRequestedLine(line);
    // A different file replaces the previous line target — including "none".
    if (publishLocation) onSelectionLocationChange?.({ path: node.path, line });
    if (!sandboxId) {
      return;
    }
    // Only text files are loaded inline (subject to the 1 MB cap). Binary files
    // (image/pdf/download) are streamed as blobs by FilePreviewPanel regardless
    // of size, so they must NOT short-circuit here.
    if (getPreviewKind(node.name) !== "text" || node.size > ONE_MB) {
      return;
    }
    // Re-opening a file whose own save is still uploading: reading now would
    // load the pre-save bytes and reinstate them as the baseline. Wait for that
    // save to settle, then re-check that this selection still owns the read —
    // the generation guard also covers unmount, which retires all of them.
    const pendingSave = saveOperationsRef.current.get(saveKey(sandboxId, node.path));
    if (pendingSave) {
      await pendingSave.done;
      if (!isLatestSelectionRequest(seq)) return;
    }
    try {
      const loaded = await api.sandbox.readFile(sandboxId, node.path);
      if (!isLatestSelectionRequest(seq)) return;
      setSelectedContent(loaded);
      setDraftContent(loaded.content);
    } catch (err) {
      if (!isLatestSelectionRequest(seq)) return;
      setEditError(err instanceof Error ? err.message : t("files.error.previewFailed"));
    }
  };

  useEffect(() => {
    if (!isOpen || !openFileRequest || !sandboxId || currentSandbox?.status !== "running") return;
    let cancelled = false;

    const openLinkedFile = async () => {
      if (openFileRequest.path !== selectedPath && !confirmDiscard()) return;
      const parts = openFileRequest.path.split("/").filter(Boolean);
      if (parts.length < 2 || (parts[0] !== "workspace" && parts[0] !== "data")) {
        setError(t("files.error.invalidLink"));
        return;
      }

      let directory = `/${parts[0]}`;
      const expanded = new Set<string>([directory]);
      try {
        for (let index = 1; index < parts.length; index += 1) {
          const requestedDirectory = directory;
          const entries = await api.sandbox.listFiles(sandboxId, requestedDirectory);
          if (cancelled) return;
          const children = sortNodes(directoryListingChildren(requestedDirectory, entries));
          setTree(applyDirectoryListing(requestedDirectory, children));
          const child = children.find((entry) => entry.name === parts[index]);
          if (!child) throw new Error(t("files.error.linkNotFound"));
          if (index === parts.length - 1) {
            if (child.type === "folder" || child.type === "symlink") {
              await loadDirectory(child.path);
              if (!cancelled) setExpandedPaths((current) => new Set([...current, ...expanded, child.path]));
              return;
            }
            if (child.type !== "file") throw new Error(t("files.error.linkNotFile"));
            setExpandedPaths((current) => new Set([...current, ...expanded]));
            // The host wrote this URL before asking, and re-publishing it here
            // would feed a fresh `openFileRequest` back into this effect.
            await selectFile(child, openFileRequest.line, {
              discardConfirmed: true,
              publishLocation: false,
            });
            return;
          }
          if (child.type !== "folder" && child.type !== "symlink") {
            throw new Error(t("files.error.linkNotFound"));
          }
          directory = child.path;
          expanded.add(directory);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : t("files.error.linkNotFound"));
      }
    };

    void openLinkedFile();
    return () => {
      cancelled = true;
    };
  }, [openFileRequest?.requestId, isOpen, sandboxId, currentSandbox?.status]);

  /**
   * A save that lost its preview selection while this pane remains open must
   * still be visible. Its inline slot belongs to another file or is hidden, so
   * report it in the sidebar with the original path. Closing the entire pane
   * retires its workspace epoch and drops that abandoned operation's UI result.
   */
  const reportBackgroundSaveFailure = (operation: SaveOperation, detail: string) => {
    if (!ownsWorkspace(operation)) return;
    setError(t("files.editor.backgroundSaveFailed", { path: toDisplayPath(operation.path), detail }));
  };

  /**
   * A save belongs to the selection that started it. It may well finish in the
   * background after the user moved on — the bytes still land on disk, and the
   * tree is still refreshed — but its *editor* effects (baseline, conflict,
   * inline error) only apply while that exact selection (session, file,
   * selection generation) is still on screen.
   */
  const retryLoadSelectedFile = useCallback(() => {
    if (!sandboxId || !selectedFile) return;
    const seq = selectionRequestRef.current;
    setEditError(null);
    const kind = getPreviewKind(selectedFile.name);

    if (kind === "text" && selectedFile.size <= ONE_MB) {
      void api.sandbox.readFile(sandboxId, selectedFile.path)
        .then((loaded) => {
          if (!isLatestSelectionRequest(seq)) return;
          setSelectedContent(loaded);
          setDraftContent(loaded.content);
        })
        .catch((err) => {
          if (!isLatestSelectionRequest(seq)) return;
          setEditError(err instanceof Error ? err.message : t("files.error.previewFailed"));
        });
    }
  }, [sandboxId, selectedFile, isLatestSelectionRequest, t]);

  const saveSelectedFile = async (force = false) => {
    if (!sandboxId || !selectedFile || !selectedContent || !isInlineEditable(selectedFile.name)) return;
    // Reject a duplicate for this file before React can disable the button.
    const key = saveKey(sandboxId, selectedFile.path);
    if (saveOperationsRef.current.has(key)) return;
    let settle!: () => void;
    const operation: SaveOperation = {
      sandboxId,
      epoch: workspaceEpochRef.current,
      path: selectedFile.path,
      seq: selectionRequestRef.current,
      baseContent: selectedContent.content,
      draft: draftContent,
      done: new Promise<void>((resolve) => {
        settle = resolve;
      }),
    };
    saveOperationsRef.current.set(key, operation);
    setSavingOwner(operation);
    setEditError(null);
    try {
      if (!force) {
        const latest = await api.sandbox.readFile(operation.sandboxId, operation.path);
        if (latest.content !== operation.baseContent) {
          if (ownsSelection(operation)) setConflictContent(latest);
          else reportBackgroundSaveFailure(operation, t("files.editor.conflict"));
          return;
        }
      }
      const blob = new Blob([operation.draft], { type: "text/plain;charset=utf-8" });
      const saved = await api.sandbox.uploadFile(operation.sandboxId, operation.path, blob);
      const relativePath = workspaceRelativePath(operation.path);
      if (
        ownsWorkspace(operation)
        && latestRestoreIsLastMessage
        && latestRestoreKey
        && latestWorkspaceRestore?.restore.files.includes(relativePath)
      ) {
        // A user save supersedes the restored bytes. Record the path as handled
        // before isDirty becomes false so the old restore is never re-badged.
        markRestorePathHandled(latestRestoreKey, relativePath);
      }
      if (ownsSelection(operation)) {
        setSelectedContent({ path: operation.path, content: operation.draft, size: saved.size });
        setRestoreNotice(null);
        setConflictContent(null);
      }
      // The bytes landed even if the user moved on, so keep the tree and the
      // other file pickers honest — as long as this is still the same session.
      if (ownsWorkspace(operation)) await loadDirectory(parentPath(operation.path));
      if (ownsWorkspace(operation)) notifyFileSourcesChanged();
    } catch (err) {
      const message = err instanceof Error ? err.message : t("files.editor.saveFailed");
      if (ownsSelection(operation)) setEditError(message);
      else reportBackgroundSaveFailure(operation, message);
    } finally {
      if (saveOperationsRef.current.get(key) === operation) saveOperationsRef.current.delete(key);
      if (isMountedRef.current) setSavingOwner((current) => current === operation ? null : current);
      settle();
    }
  };

  // #257: the two top-level tiers render as labeled section headers (distinct
  // icon + name + description), not as ordinary file rows — so the difference
  // between the session workspace and the persistent library is obvious.
  const renderRootNode = (node: FileNode) => {
    const isWorkspace = node.path === WORKSPACE_ROOT_PATH;
    const isExpanded = expandedPaths.has(node.path);
    const children = node.children ?? [];
    return (
      <div className={`file-tier ${isWorkspace ? "file-tier--workspace" : "file-tier--data"}`} key={node.path}>
        <div className="file-tier__header">
          <button className="file-tier__toggle" aria-expanded={isExpanded} aria-busy={listing.has(node.path)} type="button" onClick={() => void toggleFolder(node)}>
            <span className={`file-row__chevron ${isExpanded ? "is-expanded" : ""}`}>
              <ChevronRight size={14} />
            </span>
            {isWorkspace ? <FolderOpen size={16} /> : <Database size={16} />}
            <span className="file-tier__name">
              {isWorkspace ? t("files.tier.workspace") : t("files.tier.data")}
            </span>
          </button>
          {isWorkspace ? null : (
            <>
              <input
                ref={dataUploadInputRef}
                type="file"
                multiple
                style={{ display: "none" }}
                onChange={(e) => void handleDataUpload(e.target.files)}
              />
              <IconButton
                label={t("files.aria.uploadToData")}
                onClick={() => dataUploadInputRef.current?.click()}
                disabled={!sandboxId || isUploadingToData}
                className={isUploadingToData ? "is-active" : ""}
              >
                <Upload size={14} />
              </IconButton>
            </>
          )}
        </div>
        {!isWorkspace && dataUploadState ? (
          <div className="file-tier__upload-progress">
            <UploadProgressBar
              filename={dataUploadState.filename}
              fileIndex={dataUploadState.fileIndex}
              fileCount={dataUploadState.fileCount}
              fileSize={dataUploadState.fileSize}
              percent={dataUploadState.percent}
              phase={dataUploadState.phase}
              onCancel={cancelDataUpload}
            />
          </div>
        ) : null}
        <p className="file-tier__hint">
          {isWorkspace ? t(currentSession ? "files.tier.workspaceHint" : "files.tier.draftHint") : t("files.tier.dataHint")}
        </p>
        {isExpanded ? (
          children.length > 0 ? (
            children.map((child) => renderNode(child, 1))
          ) : !node.loaded && listing.has(node.path) ? (
            <div role="status">
              <span className="sr-only">{t("files.tier.loading")}</span>
              <LoadingShape kind="files" />
            </div>
          ) : node.loaded ? (
            <p className="file-tier__empty">
              {t(isWorkspace ? "files.tier.empty" : "files.tier.emptyData")}
            </p>
          ) : null
        ) : null}
      </div>
    );
  };

  const renderNode = (node: FileNode, depth = 0) => {
    if (node.path === "/data/datasets/.jobs.json") return null;
    const isFolder = node.type === "folder" || node.type === "symlink";
    const isExpanded = expandedPaths.has(node.path);
    const isSelected = selectedPath === node.path;
    const isDownloadSelected = selectedDownloadPaths.has(node.path);
    const canDelete = !isProtectedRoot(node.path);
    const isRowDeleting = isDeleting.has(node.path);
    const selectionBusy = isDownloadingSelection || isDeletingSelection;

    return (
      <div className="file-node" key={node.path}>
        <div
          className={`file-row ${canDelete ? "file-row--deletable" : ""} ${isSelected ? "is-selected" : ""} ${isDownloadSelected ? "is-download-selected" : ""}`}
        >
          <label className="file-row__check" style={{ marginLeft: 10 + depth * 16 }}>
            <span className="sr-only">{t("files.selectForDownload", { name: node.name })}</span>
            <input
              checked={isDownloadSelected}
              disabled={selectionBusy}
              onChange={() => toggleDownloadSelection(node.path)}
              type="checkbox"
            />
          </label>
          <button
            className="file-row__open"
            aria-expanded={isFolder ? isExpanded : undefined}
            aria-current={!isFolder && isSelected ? "true" : undefined}
            aria-busy={isFolder && listing.has(node.path) || undefined}
            onClick={() => {
              if (isFolder) {
                void toggleFolder(node);
              } else {
                void selectFile(node);
              }
            }}
            type="button"
          >
            <span className={`file-row__chevron ${isFolder && isExpanded ? "is-expanded" : ""}`}>
              {isFolder ? <ChevronRight size={14} /> : null}
            </span>
            <FileIcon node={node} />
            <span className="file-row__name">{node.name}</span>
            <span className="file-row__size">{formatBytes(node.size)}</span>
          </button>
          {canDelete ? (
            <button
              className="file-row__delete"
              disabled={isRowDeleting || selectionBusy || !sandboxId || currentSandbox?.status !== "running"}
              onClick={() => void handleDeleteOne(node)}
              title={t("files.delete")}
              aria-label={t("files.aria.delete", { name: node.name })}
              type="button"
            >
              <Trash2 size={14} />
            </button>
          ) : null}
        </div>
        {isFolder && isExpanded && !node.loaded && listing.has(node.path) && (
          <div role="status">
            <span className="sr-only">{t("files.tier.loading")}</span>
            <LoadingShape kind="files" />
          </div>
        )}
        {isFolder && isExpanded ? node.children?.map((child) => renderNode(child, depth + 1)) : null}
      </div>
    );
  };

  return (
    <>
      <aside
        aria-hidden={!isOpen || (isCompactPreview && previewVisible)}
        aria-label={t("files.aria.sidebar")}
        className={`file-sidebar ${isOpen ? "is-open" : ""}`}
        ref={sidebarRef}
      >
        <div
          aria-label={t("files.aria.resizeSidebar")}
          className="file-sidebar__resize-handle"
          onPointerDown={(event) => {
            resizeStartRef.current = { pointerX: event.clientX, width };
            onResizeStart();
          }}
          role="separator"
        />
        <header className="file-sidebar__header">
          <div>
            <h2>{t("files.title")}</h2>
          </div>
          <div className="file-sidebar__actions">
            {selectedDownloadCount > 0 ? (
              <div className="file-sidebar__selection-actions">
                <span>{t("files.selectedCount", { count: selectedDownloadCount })}</span>
                <button
                  className="file-sidebar__download-selected"
                  disabled={!currentSandbox || isDownloadingSelection || isDeletingSelection}
                  onClick={() => void downloadPaths(Array.from(selectedDownloadPaths))}
                  type="button"
                >
                  <Package size={14} />
                  <span>{isDownloadingSelection ? t("files.packing") : t("files.download")}</span>
                </button>
                <button
                  className="file-sidebar__delete-selected"
                  disabled={
                    !currentSandbox ||
                    currentSandbox.status !== "running" ||
                    !sandboxId ||
                    isDownloadingSelection ||
                    isDeletingSelection
                  }
                  onClick={() => void handleDeleteSelected()}
                  type="button"
                  title={t("files.aria.deleteSelected")}
                  aria-label={t("files.aria.deleteSelected")}
                >
                  <Trash2 size={14} />
                  <span>{isDeletingSelection ? t("files.deleting") : t("files.delete")}</span>
                </button>
                <IconButton
                  disabled={isDownloadingSelection || isDeletingSelection}
                  label={t("files.aria.clearSelection")}
                  onClick={clearDownloadSelection}
                >
                  <X size={14} />
                </IconButton>
              </div>
            ) : null}
            <IconButton className={isRefreshing ? "is-active" : ""} label={t("files.aria.refresh")} onClick={() => void refreshFiles()}>
              <RefreshCw size={15} />
            </IconButton>
            <IconButton label={t("files.aria.close")} onClick={onClose}>
              <X size={15} />
            </IconButton>
          </div>
        </header>

        <div className="file-sidebar__path">
          <span title={realWorkspacePath ?? "/workspace"}>{t("files.workspaceFolder")}</span>
          <small>{currentSandbox?.status === "running" ? t("files.live") : t("files.offline")}</small>
        </div>

        {/*
          Error lives INSIDE the tree scroll region (not as a sibling grid row).
          The sidebar uses `grid-template-rows: auto auto minmax(0, 1fr)` for
          header / path / tree — inserting an error between path and tree steals
          the 1fr track and shoves both file tiers to the bottom of the panel.
        */}
        <div className="file-sidebar__tree" aria-label={t("files.aria.tree")}>
          {error ? (
            <div
              className={`file-sidebar__error${
                error === t("files.error.notRunning") ? " file-sidebar__error--guidance" : ""
              }`}
              role="alert"
            >
              <div className="file-sidebar__error-body">
                <p className="file-sidebar__error-text">{formatSidebarError(error, t)}</p>
                {error === t("files.error.notRunning") ? (
                  <>
                    <button
                      type="button"
                      className="file-sidebar__error-cta settings-button settings-button--ghost"
                      onClick={onClose}
                    >
                      {t("files.error.notRunningCta")}
                    </button>
                  </>
                ) : null}
              </div>
              <IconButton label={t("files.aria.dismissError")} onClick={() => setError(null)}>
                <X size={14} />
              </IconButton>
            </div>
          ) : null}
          {(tree.children ?? []).map((root) => renderRootNode(root))}
        </div>
      </aside>

      <FilePreviewPanel
        content={selectedContent}
        conflictContent={conflictContent}
        draftContent={draftContent}
        editError={editError}
        file={isOpen && !isPreviewStowed ? selectedFile : null}
        isDirty={isDirty}
        isEditing={isEditing}
        isMaximized={isPreviewMaximized}
        isSaving={isSaving}
        requestedLine={requestedLine}
        restoreRequest={restorePreviewRequest}
        restoreNotice={
          restoreNotice && selectedFile && restoreNotice.files.includes(workspaceRelativePath(selectedFile.path))
            ? restoreNotice
            : null
        }
        compact={isCompactPreview}
        onClose={closePreview}
        onShowTree={stowPreview}
        panelRef={previewPanelRef}
        onDraftChange={setDraftContent}
        onEdit={() => setIsEditing(true)}
        onPreview={() => setIsEditing(false)}
        onRestoreReloaded={completeRestoreReload}
        onReloadConflict={() => {
          if (!conflictContent) return;
          setSelectedContent(conflictContent);
          setDraftContent(conflictContent.content);
          setConflictContent(null);
          setEditError(null);
        }}
        onRetry={retryLoadSelectedFile}
        onSave={(force) => void saveSelectedFile(force)}
        onUseInConversation={onUseInConversation && selectedFile ? useSelectedFileInConversation : undefined}
        // Review notes belong to a real session's own workspace: no session
        // (draft / local sandbox fallback) means no ledger to speak for the file.
        reviewTasks={currentSession ? tasks ?? [] : null}
        workspaceDocument={currentSession && selectedFile?.path.startsWith("/workspace/") && onOpenWorkspaceFile
          ? { sessionId: currentSession.id, path: selectedFile.path, open: onOpenWorkspaceFile }
          : undefined}
        sandboxId={sandboxId}
        toDisplayPath={toDisplayPath}
        onToggleMaximize={() => setIsPreviewMaximized((current) => !current)}
      />
    </>
  );
}

function FilePreviewPanel({
  file,
  content,
  conflictContent,
  draftContent,
  editError,
  isDirty,
  isEditing,
  isMaximized,
  isSaving,
  requestedLine,
  restoreRequest,
  restoreNotice,
  compact,
  onClose,
  onShowTree,
  panelRef,
  onDraftChange,
  onEdit,
  onPreview,
  onRestoreReloaded,
  onReloadConflict,
  onRetry,
  onSave,
  onUseInConversation,
  reviewTasks,
  workspaceDocument,
  sandboxId,
  toDisplayPath,
  onToggleMaximize,
}: {
  file: FileNode | null;
  content: FileContent | null;
  conflictContent: FileContent | null;
  draftContent: string;
  editError: string | null;
  isDirty: boolean;
  isEditing: boolean;
  isMaximized: boolean;
  isSaving: boolean;
  requestedLine?: number;
  restoreRequest: WorkspaceRestorePreviewRequest | null;
  restoreNotice: WorkspaceRestoreNotice | null;
  /** Narrow layout: preview owns the files column; show the return controls. */
  compact: boolean;
  onClose: () => void;
  /** Return to the tree while keeping the selection (compact layout). */
  onShowTree: () => void;
  panelRef: React.RefObject<HTMLElement>;
  onDraftChange: (content: string) => void;
  onEdit: () => void;
  onPreview: () => void;
  onRestoreReloaded: (request: WorkspaceRestorePreviewRequest) => void;
  onReloadConflict: () => void;
  onRetry: () => void;
  onSave: (force: boolean) => void;
  onUseInConversation?: () => void;
  /** Current session's task ledger, or null when no session owns the file. */
  reviewTasks: React.ComponentProps<typeof ReviewNotice>["tasks"];
  workspaceDocument?: WorkspaceDocument;
  sandboxId: string | null;
  toDisplayPath: (virtualPath: string) => string;
  onToggleMaximize: () => void;
}) {
  const t = useT();
  const { language } = usePreferences();
  const [previewWidth, setPreviewWidth] = useState(DEFAULT_PREVIEW_WIDTH);
  const [isResizingPreview, setIsResizingPreview] = useState(false);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [blobError, setBlobError] = useState<string | null>(null);
  const [blobRetry, setBlobRetry] = useState(0);
  const retryLoadBlob = () => setBlobRetry(n => n + 1);
  const [isDownloading, setIsDownloading] = useState(false);
  const [enabledPreviewers, setEnabledPreviewers] = useState<EnabledPreviewer[]>([]);
  const previewResizeStartRef = useRef<{ pointerX: number; width: number } | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const previewKind = file ? getPreviewKind(file.name) : "download";
  const pluginPreviewer = file ? matchEnabledPreviewer(file.name, enabledPreviewers) : null;
  const editable = file ? isInlineEditable(file.name) : false;
  const restoreRequestKey = restoreRequest?.requestKey ?? restoreNotice?.requestKey;
  const previewLoadKey = file ? restorePreviewLoadKey(file.path, restoreRequestKey) : "no-file";

  useEffect(() => {
    if (!isEditing) return;
    const handleSaveShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (editorRef.current?.closest(".workspace--events")) return;
        if (isDirty && !isSaving) onSave(false);
      }
    };
    window.addEventListener("keydown", handleSaveShortcut);
    return () => window.removeEventListener("keydown", handleSaveShortcut);
  }, [isDirty, isEditing, isSaving, onSave]);

  useEffect(() => {
    if (!isEditing || !requestedLine || !editorRef.current) return;
    const lines = draftContent.split("\n");
    const offset = lines.slice(0, Math.max(0, requestedLine - 1)).reduce((sum, line) => sum + line.length + 1, 0);
    editorRef.current.focus();
    editorRef.current.setSelectionRange(offset, offset);
  }, [draftContent, isEditing, requestedLine]);

  useEffect(() => {
    let cancelled = false;
    const load = () => void api.plugins.enabledPreviewers()
      .then((previewers) => { if (!cancelled) setEnabledPreviewers(previewers); })
      .catch(() => { if (!cancelled) setEnabledPreviewers([]); });
    load();
    window.addEventListener("brainpilot:plugins-changed", load);
    return () => { cancelled = true; window.removeEventListener("brainpilot:plugins-changed", load); };
  }, []);

  useLayoutEffect(() => {
    if (
      !file ||
      !sandboxId ||
      pluginPreviewer !== null ||
      (previewKind !== "image" && previewKind !== "pdf") ||
      file.size > MAX_BINARY_PREVIEW
    ) {
      setBlobUrl(null);
      setBlobError(null);
      return;
    }

    let objectUrl: string | null = null;
    let isCancelled = false;

    setBlobUrl(null);
    setBlobError(null);
    void api.sandbox
      .readRawFile(sandboxId, file.path)
      .then((blob) => {
        if (isCancelled) {
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
        if (restoreRequest) onRestoreReloaded(restoreRequest);
      })
      .catch((err) => {
        if (!isCancelled) {
          setBlobError(err instanceof Error ? err.message : t("files.error.loadPreviewFailed"));
        }
      });

    return () => {
      isCancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [blobRetry, file, onRestoreReloaded, pluginPreviewer, previewKind, previewLoadKey, restoreRequest, sandboxId, t]);

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      if (!previewResizeStartRef.current) {
        return;
      }
      const availableWidth = window.innerWidth - MIN_FILE_SIDEBAR_WIDTH - 80;
      const maxWidth = Math.max(MIN_PREVIEW_WIDTH, Math.min(MAX_PREVIEW_WIDTH, availableWidth));
      const delta = previewResizeStartRef.current.pointerX - event.clientX;
      const nextWidth = Math.max(MIN_PREVIEW_WIDTH, Math.min(maxWidth, previewResizeStartRef.current.width + delta));
      setPreviewWidth(nextWidth);
    };
    const handlePointerUp = () => {
      previewResizeStartRef.current = null;
      setIsResizingPreview(false);
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, []);

  if (!file) {
    return null;
  }

  // Size cap is applied PER TYPE: binary (image/pdf) previews tolerate up to
  // MAX_BINARY_PREVIEW (streamed to a blob); text is held inline so it keeps the
  // 1 MB cap. Classifying by previewKind FIRST is what lets a large PDF/image
  // reach its blob branch instead of being force-classified "tooLarge".
  const previewSource: PreviewSource =
    previewKind === "image"
      ? file.size > MAX_BINARY_PREVIEW
        ? { kind: "tooLarge" }
        : { kind: "image", blobUrl: blobUrl ?? undefined }
      : previewKind === "pdf"
        ? file.size > MAX_BINARY_PREVIEW
          ? { kind: "tooLarge" }
          : { kind: "pdf", blobUrl: blobUrl ?? undefined }
        : previewKind === "download"
          ? { kind: "download" }
          : file.size > ONE_MB
            ? { kind: "tooLarge" }
            : content
              ? { kind: "text", text: content.content }
              : editError
                ? { kind: "unreadable" }
                : { kind: "loading", fileName: file.name };

  // The review note is shown only above a loaded, read-only Markdown preview of
  // this session's own /workspace/docs/ — never while editing, loading, failing,
  // reloading a restore, in a plugin preview, or for /data and other files.
  const showReviewNotice = Boolean(
    reviewTasks
    && content
    && !isEditing
    && !editError
    && !conflictContent
    && !restoreRequest
    && !pluginPreviewer
    && previewKind === "text"
    && file.size <= ONE_MB
    && isMarkdown(file.name)
    && file.path.startsWith(`${WORKSPACE_ROOT_PATH}/docs/`),
  );

  const downloadFile = async () => {
    if (!sandboxId) {
      return;
    }
    setIsDownloading(true);
    try {
      const blob = await api.sandbox.readRawFile(sandboxId, file.path);
      downloadBlob(blob, file.name);
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <section
      aria-label={t("files.preview.aria")}
      className={`file-preview-panel is-open ${isMaximized ? "is-maximized" : ""} ${
        isResizingPreview ? "is-resizing" : ""
      }`}
      onKeyDown={(event) => {
        // Escape is scoped to the panel and only in the narrow layout: wide
        // viewports keep whatever global Escape handling already exists.
        if (!compact || event.key !== "Escape") return;
        event.stopPropagation();
        if (isMaximized) {
          onToggleMaximize();
          return;
        }
        onClose();
      }}
      ref={panelRef}
      style={{ "--preview-panel-width": `${previewWidth}px` } as React.CSSProperties}
      tabIndex={-1}
    >
      <div
        aria-label={t("files.preview.ariaResize")}
        className="file-preview-panel__resize-handle"
        onPointerDown={(event) => {
          if (isMaximized) {
            return;
          }
          previewResizeStartRef.current = { pointerX: event.clientX, width: previewWidth };
          setIsResizingPreview(true);
        }}
        role="separator"
      />
      <div className="file-preview__header">
        <div>
          <span className="file-sidebar__eyebrow">{t("files.preview.eyebrow")}</span>
          <h3>{file.name}</h3>
        </div>
        <div className="file-preview__actions">
          {compact ? (
            <button
              className="file-preview__mode file-preview__tree"
              onClick={onShowTree}
              title={t("files.preview.backToTree")}
              type="button"
            >
              <ChevronRight size={16} strokeWidth={1.75} style={{ transform: "rotate(180deg)" }} />
              <span>{t("files.preview.backToTree")}</span>
            </button>
          ) : null}
          {onUseInConversation ? (
            <button
              className="file-preview__use"
              onClick={onUseInConversation}
              title={t("files.preview.useInConversationHint")}
              type="button"
            >
              <MessageSquarePlus size={16} strokeWidth={1.75} />
              <span>{t("files.preview.useInConversation")}</span>
            </button>
          ) : null}
          {editable && previewKind === "text" && !pluginPreviewer && file.size <= ONE_MB ? (
            <>
              <button
                className={`file-preview__mode ${!isEditing ? "is-active" : ""}`}
                disabled={!content}
                onClick={onPreview}
                type="button"
              >
                <Eye size={16} strokeWidth={1.75} />
                <span>{t("files.editor.preview")}</span>
              </button>
              <button
                className={`file-preview__mode ${isEditing ? "is-active" : ""}`}
                disabled={!content}
                onClick={onEdit}
                type="button"
              >
                <Pencil size={16} strokeWidth={1.75} />
                <span>{t("files.editor.edit")}</span>
              </button>
              <button
                className="file-preview__save"
                disabled={!content || !isDirty || isSaving}
                onClick={() => onSave(false)}
                type="button"
              >
                <Save size={16} strokeWidth={1.75} />
                <span>{isSaving ? t("files.editor.saving") : t("files.editor.save")}</span>
              </button>
            </>
          ) : null}
          <IconButton label={isDownloading ? t("files.preview.downloading") : t("files.preview.download")} disabled={!sandboxId || isDownloading} onClick={() => void downloadFile()}>
            <Download size={16} strokeWidth={1.75} />
          </IconButton>
          {compact ? (
            <button
              className="file-preview__mode file-preview__size"
              onClick={onToggleMaximize}
              title={isMaximized ? t("files.preview.restoreSize") : t("files.preview.expand")}
              type="button"
            >
              {isMaximized ? <Minimize2 size={16} strokeWidth={1.75} /> : <Maximize2 size={16} strokeWidth={1.75} />}
              <span>{isMaximized ? t("files.preview.restoreSize") : t("files.preview.expand")}</span>
            </button>
          ) : (
            <IconButton label={isMaximized ? t("files.preview.restore") : t("files.preview.maximize")} onClick={onToggleMaximize}>
              {isMaximized ? <Minimize2 size={16} strokeWidth={1.75} /> : <Maximize2 size={16} strokeWidth={1.75} />}
            </IconButton>
          )}
          <IconButton label={t("files.preview.close")} onClick={onClose}>
            <X size={16} strokeWidth={1.75} />
          </IconButton>
        </div>
      </div>

      {restoreNotice ? (
        <div className="file-preview__restored" role="status">
          <RefreshCw aria-hidden="true" size={14} strokeWidth={1.75} />
          <span>{t("files.preview.restoredVersion", { time: new Date(restoreNotice.restoredAt).toLocaleString() })}</span>
        </div>
      ) : null}

      <DetailsSection className="file-preview__information" summary={<>{formatBytes(file.size)} · {formatModified(file.modified, language)}</>}>
      <dl className="file-preview__meta">
        <div>
          <dt>{t("files.preview.path")}</dt>
          <dd>{toDisplayPath(file.path)}</dd>
        </div>
        <div>
          <dt>{t("files.preview.size")}</dt>
          <dd>{formatBytes(file.size)}</dd>
        </div>
        <div>
          <dt>{t("files.preview.modified")}</dt>
          <dd>{formatModified(file.modified, language)}</dd>
        </div>
        <div>
          <dt>{t("files.preview.mode")}</dt>
          <dd>{file.permissions || "-"}</dd>
        </div>
      </dl>
      </DetailsSection>

      {showReviewNotice && content ? (
        <ReviewNotice
          relativePath={workspaceRelativePath(file.path)}
          tasks={reviewTasks}
          text={editable ? draftContent : content.content}
          unsaved={isDirty}
        />
      ) : null}

      <div className="file-preview__body">
        {editError && previewSource.kind !== "unreadable" ? <p className="file-editor__error" role="alert">{editError}</p> : null}
        {conflictContent ? (
          <div className="file-editor__conflict" role="alert">
            <p>{t("files.editor.conflict")}</p>
            <div>
              <button type="button" onClick={onReloadConflict}>{t("files.editor.reload")}</button>
              <button type="button" onClick={() => onSave(true)}>{t("files.editor.overwrite")}</button>
            </div>
          </div>
        ) : null}

        {editable && content && isEditing ? (
          <textarea
            ref={editorRef}
            aria-label={t("files.editor.aria", { name: file.name })}
            className="file-editor__textarea"
            disabled={isSaving}
            onChange={(event) => onDraftChange(event.target.value)}
            spellCheck={false}
            value={draftContent}
          />
        ) : pluginPreviewer && sandboxId ? (
          <PluginPreviewHost
            key={`${pluginPreviewer.pluginId}:${pluginPreviewer.pluginVersion}:${previewLoadKey}`}
            previewer={pluginPreviewer}
            sandboxId={sandboxId}
            path={file.path}
            name={file.name}
            size={file.size}
            onRendered={restoreRequest ? () => onRestoreReloaded(restoreRequest) : undefined}
          />
        ) : (
          <FilePreviewView
            name={file.name}
            source={editable && content ? { kind: "text", text: draftContent } : previewSource}
            renderMarkdown={isMarkdown(file.name)}
            workspaceDocument={workspaceDocument}
            error={blobError}
            t={t}
            onDownload={sandboxId ? () => void downloadFile() : undefined}
            isDownloading={isDownloading}
            onRetry={(previewKind === "image" || previewKind === "pdf") ? retryLoadBlob : onRetry}
          />
        )}
      </div>
    </section>
  );
}
