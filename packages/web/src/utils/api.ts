import { draftTickets, sameTicket, type DraftAttachment } from "./draftTickets";
import {
  AgentStatus,
  FileContent,
  FileEntry,
  McpServerEntry,
  ProviderCreate,
  ProviderProfile,
  ProviderUpdate,
  Sandbox,
  SandboxStats,
  Session,
  SessionResources,
  DomainResources,
  SessionMessageEntry,
  SettingsData,
  ToolToggles,
  TraceGraph,
  TraceChange,
  AuditReport,
  TraceDependency,
  TraceCheckpointDetail,
  TraceCausalRollbackPreview,
  TraceCausalRollbackResult,
  TraceRestorePreview,
  TraceRestoreResult,
  normalizeFileContent,
  normalizeFileEntry,
  normalizeMcpServer,
  normalizeMcpByokStatus,
  McpByokStatus,
  normalizeProviderProfile,
  normalizeSandbox,
  normalizeSandboxStats,
  normalizeSession,
  normalizeSessionState,
  normalizeSettings,
  normalizeTraceGraph,
  normalizeUser,
  serializeMcpConfig,
  serializeProviderCreate,
  serializeProviderUpdate,
  serializeSettings,
  User,
} from "../contracts/backend";
import { runtimeConfig } from "../config";
import { mockBackend } from "../mocks/backend";
import { RawAgUiEvent } from "../contracts/demoBundle";
import { consumeHistoryPages, type EventHistoryPage } from "./historyPages";
import type { EnabledPreviewer } from "@brainpilot/plugin-sdk/preview";
import type {
  InstalledPlugin,
  MarketplaceEntry,
  MarketplaceSourceStatus,
  PluginCompatibility,
  PluginUpdateStatus,
} from "@brainpilot/plugin-sdk";
import type { ThinkingLevel, TraceCausalRollbackConflict } from "@brainpilot/protocol";

export class ApiResponseError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly conflicts?: TraceCausalRollbackConflict[],
    readonly path?: string,
    readonly reason?: string,
  ) {
    super(message);
    this.name = "ApiResponseError";
  }
}

/** Structured payload the composer shows for PI_AGENT_DIR_NOT_WRITABLE. */
export interface AgentDirErrorDetails {
  /** Key-free config dir path reported by the runtime. */
  path: string;
  /** Filesystem reason (errno + message), no credential contents. */
  reason: string;
  /** Full technical message, kept in the collapsed details. */
  detail: string;
}

export type MarketplaceApiEntry = MarketplaceEntry & { compatibility: PluginCompatibility };
export type InstalledPluginApiEntry = InstalledPlugin & { compatibility: PluginCompatibility };
export interface McpRuntimeServerStatus {
  name: string;
  pluginId?: string;
  state: "ready" | "failed";
  error?: string;
}
export interface McpRuntimeStatus {
  state: "not_loaded" | "unconfigured" | "ready" | "degraded" | "failed";
  servers: McpRuntimeServerStatus[];
}
export interface SkillCatalogEntry {
  id: string;
  name: string;
  description: string;
  /** Chinese description, when the backend ships one. */
  descriptionZh?: string;
  /** Alternate names the method answers to; searched, never displayed. */
  aliases?: string[];
  source: "builtin" | "installed";
  category: string;
  library: "skills" | "router";
  version?: string;
  definitionHash?: string;
  /** Set only for confirmed identical built-in trees in this pilot. */
  contentHash?: string;
}

export interface DatasetCatalogEntry {
  id: string;
  name: string;
  summary: string;
  summaryZh?: string;
  domains?: string[];
  species?: string;
  researchQuestions?: Array<{ en: string; zh: string }>;
  description: string;
  provider: string;
  modalities: string[];
  subjects?: string;
  size?: string;
  license: string;
  access: "direct" | "credentials" | "application";
  accessNote: string;
  accessNoteZh?: string;
  homepage: string;
  citation?: string;
  version?: string;
  formats?: string[];
  tasks?: string[];
  reviewedAt?: string;
  checksumUrl?: string;
  credentialFields?: Array<{ id: string; label: string; secret?: boolean; required?: boolean; help?: string }>;
  tool?: string;
  downloadAvailable?: boolean;
  downloadReviewRequired?: boolean;
  downloadCommand?: string;
  downloadOptions?: Array<{ id: string; label: string; labelZh: string; description: string; descriptionZh: string; tool?: string }>;
}
export interface DatasetDownloadJob {
  id: string;
  datasetId: string;
  datasetName: string;
  selectionId?: string;
  selectionLabel?: string;
  status: "queued" | "downloading" | "completed" | "failed" | "cancelled";
  targetDir: string;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  bytesDownloaded?: number;
  totalBytes?: number;
}

const API_BASE = "/api";

function notifyPluginsChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("brainpilot:plugins-changed"));
}

// Trust-front: the hosted gateway authenticates via an httpOnly cookie that the
// browser carries automatically. The frontend never reads, stores, or attaches a
// token — it just makes credentialed requests.
//
// #106: callers that drive composer state (postMessage / create) pass a
// `timeoutMs`. A hung request used to leave `isSending` true forever (the
// `finally` that resets it never ran), permanently disabling the composer and
// silently dropping the user's input. With a timeout the request rejects, the
// caller's catch surfaces a recoverable error, and `isSending` is released.
function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs, signal, ...rest } = init;
  if (timeoutMs == null) {
    return fetch(input, { credentials: "include", signal, ...rest });
  }
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  // Honour an upstream signal too, if one was supplied.
  const merged = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  return fetch(input, { credentials: "include", signal: merged, ...rest });
}

/** #106: default ceiling for composer-driving requests (create / postMessage). */
const SEND_TIMEOUT_MS = 30_000;

function authHeaders(json = true): Record<string, string> {
  return json ? { "Content-Type": "application/json" } : {};
}

/**
 * #206: build a readable message from a Zod issue list. The backend returns
 * `details: parsed.error.issues` — each issue has a `path` (field) and a
 * `message`. We render `field: message` per issue so a validation 400 tells the
 * user *which* field is wrong (empty name, invalid url, …) instead of degrading
 * to a generic "Request failed (400)".
 */
function formatIssues(details: unknown): string | null {
  if (!Array.isArray(details) || details.length === 0) return null;
  const parts: string[] = [];
  for (const issue of details) {
    if (!issue || typeof issue !== "object") continue;
    const { path, message } = issue as { path?: unknown; message?: unknown };
    if (typeof message !== "string" || message.length === 0) continue;
    const field = Array.isArray(path) ? path.filter((p) => p !== "" && p != null).join(".") : "";
    parts.push(field ? `${field}: ${message}` : message);
  }
  return parts.length > 0 ? parts.join("; ") : null;
}

/** Shared error-body shaping for fetch `parseError` and XHR upload responses. */
function formatErrorBody(
  body: { detail?: unknown; error?: unknown; details?: unknown } | null,
): string | null {
  if (!body) return null;
  // #206: the backend uses two shapes — `{ detail }` (single string) and the
  // Zod validation shape `{ error, details }`. Read all three: detail →
  // error(+formatted details) → error.
  if (typeof body.detail === "string" && body.detail.length > 0) {
    return body.detail;
  }
  const issues = formatIssues(body.details);
  if (typeof body.error === "string" && body.error.length > 0) {
    return issues ? `${body.error} (${issues})` : body.error;
  }
  if (issues) return issues;
  return null;
}

/**
 * #6 upload regression: default attachment cap. Mirrors
 * `BP_UPLOAD_MAX_BYTES` in runtime (1 GiB) so the composer can reject an
 * oversized file before any bytes leave the machine. Tests inject a smaller
 * limit; production uses this constant.
 */
export const DEFAULT_UPLOAD_MAX_BYTES = 1024 * 1024 * 1024;

/** Human-readable byte count for upload limit/error copy. */
export function formatUploadSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "?";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/**
 * Reject an attachment before upload when it exceeds the cap. Returns a
 * user-facing message, or null when the file is acceptable. Pure so the
 * composer and the regression suite share exactly one rule.
 */
export function uploadSizeError(
  size: number,
  limit: number = DEFAULT_UPLOAD_MAX_BYTES,
): string | null {
  if (size <= limit) return null;
  return `文件太大：${formatUploadSize(size)}，超过上限 ${formatUploadSize(limit)}。`;
}

export function parseErrorFromParts(status: number, contentType: string, text: string): string {
  // A proxy may answer 413 with an HTML error page. Never surface that page
  // (or a stack trace) to the user; 413 is always a size problem.
  if (status === 413) {
    return `文件太大，超过上传上限 ${formatUploadSize(DEFAULT_UPLOAD_MAX_BYTES)}。`;
  }
  if (contentType.includes("application/json") && text) {
    try {
      const body = JSON.parse(text) as { detail?: unknown; error?: unknown; details?: unknown };
      const formatted = formatErrorBody(body);
      if (formatted) return formatted;
    } catch {
      // fall through to raw text
    }
  }
  // Non-JSON HTML error bodies are deployment pages, not product copy.
  if (/^\s*<!doctype html|^\s*<html/i.test(text)) {
    return `服务器返回了一个错误页面（HTTP ${status}）。请稍后重试。`;
  }
  return text || `Request failed (${status})`;
}

type ApiErrorPayload = {
  detail?: unknown;
  error?: unknown;
  details?: unknown;
  code?: unknown;
  conflicts?: unknown;
  path?: unknown;
  reason?: unknown;
};

async function parseApiError(res: Response): Promise<{
  message: string;
  code?: string;
  conflicts?: TraceCausalRollbackConflict[];
  path?: string;
  reason?: string;
}> {
  const contentType = res.headers.get("content-type") || "";
  const text = await res.text().catch(() => "");
  if (contentType.includes("application/json")) {
    let body: ApiErrorPayload | null = null;
    try {
      body = text ? JSON.parse(text) as ApiErrorPayload : null;
    } catch {
      body = null;
    }
    const formatted = formatErrorBody(body);
    if (formatted) {
      return {
        message: formatted,
        ...(typeof body?.code === "string" ? { code: body.code } : {}),
        ...(Array.isArray(body?.conflicts)
          ? { conflicts: body.conflicts as TraceCausalRollbackConflict[] }
          : {}),
        ...(typeof body?.path === "string" ? { path: body.path } : {}),
        ...(typeof body?.reason === "string" ? { reason: body.reason } : {}),
      };
    }
  }
  return { message: text || `Request failed (${res.status})` };
}

async function parseError(res: Response): Promise<string> {
  return (await parseApiError(res)).message;
}

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const error = await parseApiError(res);
    throw new ApiResponseError(error.message, res.status, error.code, error.conflicts, error.path, error.reason);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  // Guard the success path against a 2xx that isn't JSON. The classic case is
  // the SPA index.html fallback (an endpoint not implemented on this
  // deployment): res.json() would throw a raw "Unexpected token '<'" that means
  // nothing to the user. Fail with a readable message instead. (getInfo /
  // getEvents / getHistory each defended this inline; this centralizes it for
  // every other caller.)
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error(
      "The server returned an unexpected (non-JSON) response — this endpoint may not be available on this deployment.",
    );
  }
  return (await res.json()) as T;
}

/**
 * #256: files at/above this size upload as a raw `application/octet-stream`
 * stream instead of base64 JSON. Small files stay on the base64 path (one
 * request shape, no streaming overhead); large files avoid the +33% base64
 * inflation and whole-file memory buffering. 4 MiB is a conservative cutoff.
 *
 * #305: UI also uses this as the percent-vs-indeterminate display threshold
 * (small files would flash 0→100 on a fast link).
 */
export const RAW_UPLOAD_THRESHOLD_BYTES = 4 * 1024 * 1024;

/** #305: network upload progress reported by `uploadFile` via XHR. */
export type UploadProgress = {
  loaded: number;
  total: number;
  /** 0–100 when total > 0; else null (indeterminate). */
  percent: number | null;
  /**
   * `uploading` while bytes are handed to the network stack;
   * `processing` after the body is fully sent and the response is still pending
   * (proxy buffering / runtime write).
   */
  phase: "uploading" | "processing";
};

export type UploadFileOptions = {
  onProgress?: (p: UploadProgress) => void;
  signal?: AbortSignal;
};

/** True when `uploadFile` (or fetch) rejected because the request was aborted. */
export function isUploadAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== "undefined" && err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

/** #47: encode a Blob/File as base64 (without the data: prefix) for upload. */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("file read failed"));
    reader.onload = () => {
      const result = reader.result as string;
      // strip the "data:<mime>;base64," prefix
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * #305: POST a file upload with XHR so `upload.onprogress` can report network
 * send progress. fetch() has no portable upload-progress events for a whole
 * Blob body. Credentials match `apiFetch` (cookie auth via withCredentials).
 */
function xhrUploadJson<T>(opts: {
  url: string;
  headers: Record<string, string>;
  body: Document | XMLHttpRequestBodyInit | null;
  onProgress?: (p: UploadProgress) => void;
  signal?: AbortSignal;
}): Promise<T> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new DOMException("Upload aborted", "AbortError"));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open("POST", opts.url);
    xhr.withCredentials = true;
    for (const [key, value] of Object.entries(opts.headers)) {
      xhr.setRequestHeader(key, value);
    }

    const report = (p: UploadProgress) => {
      opts.onProgress?.(p);
    };

    xhr.upload.onprogress = (ev) => {
      const total = ev.lengthComputable ? ev.total : 0;
      const loaded = ev.loaded;
      const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : null;
      report({ loaded, total, percent, phase: "uploading" });
    };

    // Body fully handed off; response (and any proxy/runtime work) still pending.
    xhr.upload.onload = () => {
      report({ loaded: 1, total: 1, percent: 100, phase: "processing" });
    };

    const onAbort = () => {
      xhr.abort();
    };
    opts.signal?.addEventListener("abort", onAbort);

    const cleanup = () => {
      opts.signal?.removeEventListener("abort", onAbort);
    };

    xhr.onerror = () => {
      cleanup();
      reject(new Error("Network error during upload"));
    };

    xhr.onabort = () => {
      cleanup();
      reject(new DOMException("Upload aborted", "AbortError"));
    };

    xhr.onload = () => {
      cleanup();
      const status = xhr.status;
      const contentType = xhr.getResponseHeader("content-type") || "";
      const text = xhr.responseText ?? "";
      if (status < 200 || status >= 300) {
        reject(new Error(parseErrorFromParts(status, contentType, text)));
        return;
      }
      if (status === 204) {
        resolve(undefined as T);
        return;
      }
      if (!contentType.includes("application/json")) {
        reject(
          new Error(
            "The server returned an unexpected (non-JSON) response — this endpoint may not be available on this deployment.",
          ),
        );
        return;
      }
      try {
        resolve(JSON.parse(text) as T);
      } catch {
        reject(new Error("Invalid JSON response"));
      }
    };

    xhr.send(opts.body);
  });
}

export function getSSEUrl(sessionId: string): string {
  // Same origin; relative path lets EventSource follow the current host/port and
  // carry the auth cookie automatically — no token in the query string.
  return `${API_BASE}/sessions/${encodeURIComponent(sessionId)}/sse`;
}

export function getTerminalWsUrl(sandboxId: string, cols = 80, rows = 24): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const params = new URLSearchParams({ cols: String(cols), rows: String(rows) });
  return `${protocol}//${window.location.host}${API_BASE}/sandbox/${sandboxId}/terminal?${params}`;
}

/**
 * On-disk KB inventory — see backend-core/src/kb-inventory.ts::KbInventory
 * for the full contract. Fields kept null-vs-number split so the UI can
 * tell "ledger missing" from "ledger present, value = 0".
 */
export interface KbInventoryIssue {
  stage: "ocr" | "extract" | "chunk" | "vectorize";
  kind: "missing" | "fallback" | "empty" | "unindexed" | "stale";
  count: number;
  msg: string;
}
export interface KbInventory {
  kbRoot: string;
  pdfsOnDisk: number;
  ocred: number | null;
  extracted: { total: number; ok: number; fallback: number; empty: number } | null;
  chunks: {
    total: number;
    distinctPapers: number | null;
    totalChars: number | null;
    meanChars: number | null;
  } | null;
  vectors: { count: number; dim: number; model: string; updatedAt: string | null } | null;
  consistency: { healthy: boolean; issues: KbInventoryIssue[] };
  sampledAt: number;
}

/**
 * The KB pipeline's environment-readiness snapshot. Stays in lock-step with
 * ``packages/backend-core/src/kb-builder.ts::KbEnvironment``. The KB panel
 * narrows on these booleans to decide whether to render "ready", "needs
 * setup", or a specific "missing X" hint.
 */
export interface KbEnvironment {
  python: string;
  pythonIsVenv: boolean;
  venvExists: boolean;
  expectedVenvPath: string;
  scriptsPresent: boolean;
  kbRoot: string;
  /** null = not-yet-probed (e.g. venv absent); false/true = probe result. */
  depsInstalled: boolean | null;
  depsMissing: string[];
  depsError?: string;
  models: { bgeM3: boolean; bgeReranker: boolean };
  pdfsPresent: number;
  readyToBuild: boolean;
  probedAt: number | null;
}

/**
 * The only 409 outcomes the wrap-up endpoint is allowed to treat as a
 * business result rather than an error: there was nothing deliverable left to
 * wrap. Every other failure stays a failure.
 */
export type WrapUpBusinessReason = "no_pending_task" | "already_completed" | "not_running";

export function isWrapUpBusinessReason(reason: unknown): reason is WrapUpBusinessReason {
  return reason === "no_pending_task" || reason === "already_completed" || reason === "not_running";
}

/** Response body of POST /sessions/:id/agents/:name/wrap-up. */
export interface WrapUpAgentApiResponse {
  wrapped: boolean;
  task_id?: string;
  reason?: WrapUpBusinessReason;
}

function draftPath(sandboxId:string){
  return API_BASE+"/sandbox/"+encodeURIComponent(sandboxId)+"/files/drafts";
}

async function draftRequest<T>(path:string, payload?:unknown): Promise<T> {
  const response=await apiFetch(path,{
    ...(payload ? { method:"POST",headers:authHeaders(),body:JSON.stringify(payload) } : {}),
    cache:"no-store",redirect:"error",timeoutMs:SEND_TIMEOUT_MS,
  });
  if (!response.ok)throw new ApiResponseError("Draft request not confirmed",response.status);
  return handleJson<T>(response);
}

const drafts = {
  async probe(id:string){
    if(runtimeConfig.useMockBackend)return;
    const probes=await Promise.all([API_BASE+"/sessions/draft/start",draftPath(id)+"/status"].map(
      path=>draftRequest<{version:number;isolatedDrafts:boolean}>(path)));
    if (!probes.every(x=>x?.version===1 && x.isolatedDrafts===true))throw new Error("Draft mode unavailable");
  },
  async check(attachments:DraftAttachment[]){
    const x=await draftRequest<{version:number;matched:boolean}>(API_BASE+"/sessions/draft/check",{version:1,attachments});
    if(x?.version!==1 || x.matched!==true)throw new Error("Draft receipt not confirmed");
  },
  async remove(attachment:DraftAttachment){
    const x=await draftRequest<{version:number;removed:boolean}>(API_BASE+"/sessions/draft/remove",{version:1,attachment,confirmed:true});
    if(x?.version!==1 || x.removed!==true)throw new Error("Draft removal not confirmed");
  },
  async upload(sandboxId:string, file:File, opts:UploadFileOptions):Promise<DraftAttachment>{
    await drafts.probe(sandboxId);
    if(opts.signal?.aborted)throw new DOMException("Upload aborted","AbortError");
    const data:DraftAttachment={name:file.name,size:file.size,receipt:crypto.randomUUID()};
    const raw=file.size>=RAW_UPLOAD_THRESHOLD_BYTES;
    const response=await xhrUploadJson<unknown>({
      url:draftPath(sandboxId)+"/"+data.receipt+(raw ? "?name="+encodeURIComponent(file.name):""),
      headers:{"content-type":raw?"application/octet-stream":"application/json"},
      body:raw ? file : JSON.stringify({name:data.name,contentBase64:await blobToBase64(file)}),
      onProgress:opts.onProgress,signal:opts.signal,
    });
    if(!sameTicket(data,response))throw new Error("Draft receipt not confirmed");
    return data;
  },
  async start(sandboxId:string,parameters:object,attachments:DraftAttachment[],zh:boolean):Promise<Session>{
    const retry=zh?"未确认创建结果。请检查对话列表，再以原内容重试。":"Creation unconfirmed. Check your conversations, then retry the original message.";
    const conflict=zh?"草稿与暂存内容不一致。请核对附件和对话列表，未发出消息。":"The staged draft changed. Check your attachments and conversations. No message sent.";
    try{
      await draftTickets.ready();
      await drafts.probe(sandboxId);
      if(attachments.length && !draftTickets.pending())await drafts.check(attachments);
      const body={version:1,...parameters,attachments,confirmed:true};
      const draftId=await draftTickets.attempt(body);
      if(!draftId)throw new Error(retry);
      const x=await draftRequest<{id:string;session:Parameters<typeof normalizeSession>[0]}>(API_BASE+"/sessions/draft/start",{...body,draftId});
      if(x?.id!==draftId || x.session?.id!==draftId)throw new Error(retry);
      return normalizeSession(x.session);
    }catch(e){
      if(e instanceof ApiResponseError && [400,404,409,413].includes(e.status)){
        draftTickets.finish();
        throw new Error(conflict);
      }
      throw new Error(retry);
    }
  },
};

export const api = {
  drafts,
  async getVersion(): Promise<{ version: string }> {
    if (runtimeConfig.useMockBackend) {
      return mockBackend.version();
    }
    return handleJson(await apiFetch(`${API_BASE}/version`));
  },

  // #156: real on-disk paths for the Files panel (local mode only). Hosted
  // backends return `{ localMode: false }` with no host path. Best-effort:
  // any failure resolves to a non-local shape so callers fall back cleanly.
  async getInfo(): Promise<{ localMode: boolean; dataDir?: string; workspacesRoot?: string }> {
    if (runtimeConfig.useMockBackend) {
      return { localMode: false };
    }
    try {
      return await handleJson(await apiFetch(`${API_BASE}/info`));
    } catch {
      return { localMode: false };
    }
  },

  runtime: {
    async restart(): Promise<{ status: "ok" }> {
      if (runtimeConfig.useMockBackend) return { status: "ok" };
      return handleJson(await apiFetch(`${API_BASE}/runtime/restart`, {
        method: "POST",
        headers: authHeaders(),
      }));
    },
  },

  mcpRuntime: {
    async status(): Promise<McpRuntimeStatus> {
      if (runtimeConfig.useMockBackend) return { state: "unconfigured", servers: [] };
      return handleJson(await apiFetch(`${API_BASE}/mcp-status`, { headers: authHeaders() }));
    },
  },

  auth: {
    async me(): Promise<User> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.me();
      }
      const raw = await handleJson<unknown>(await apiFetch(`${API_BASE}/auth/me`, { headers: authHeaders() }));
      return normalizeUser(raw as Parameters<typeof normalizeUser>[0]);
    },
  },

  sandbox: {
    async list(): Promise<Sandbox[]> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.listSandboxes();
      }
      const raw = await handleJson<unknown[]>(await apiFetch(`${API_BASE}/sandbox/list`, { headers: authHeaders() }));
      return raw.map((item) => normalizeSandbox(item as Parameters<typeof normalizeSandbox>[0]));
    },

    async create(sandboxName = "default"): Promise<Sandbox> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.createSandbox(sandboxName);
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/sandbox/create`, {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ sandbox_name: sandboxName }),
        }),
      );
      return normalizeSandbox(raw as Parameters<typeof normalizeSandbox>[0]);
    },

    async rebuild(sandboxId: string): Promise<Sandbox> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.rebuildSandbox();
      }
      const params = new URLSearchParams({ sandbox_id: sandboxId });
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/sandbox/rebuild?${params}`, {
          method: "POST",
          headers: authHeaders(),
        }),
      );
      return normalizeSandbox(raw as Parameters<typeof normalizeSandbox>[0]);
    },

    async destroy(sandboxId: string): Promise<void> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.destroySandbox();
      }
      await handleJson<void>(
        await apiFetch(`${API_BASE}/sandbox/${sandboxId}`, {
          method: "DELETE",
          headers: authHeaders(),
        }),
      );
    },

    async stats(sandboxId: string): Promise<SandboxStats> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.sandboxStats();
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/sandbox/${sandboxId}/stats`, { headers: authHeaders() }),
      );
      return normalizeSandboxStats(raw);
    },

    async logs(sandboxId: string, tail = 200): Promise<string> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.sandboxLogs();
      }
      const params = new URLSearchParams({ tail: String(tail) });
      const raw = await handleJson<{ logs?: string }>(
        await apiFetch(`${API_BASE}/sandbox/${sandboxId}/logs?${params}`, { headers: authHeaders() }),
      );
      return raw.logs || "";
    },

    async reloadConfig(sandboxId: string): Promise<{ status: string }> {
      if (runtimeConfig.useMockBackend) {
        return { status: 'ok' }
      }
      const res = await apiFetch(`${API_BASE}/sandbox/reload-config?sandbox_id=${sandboxId}`, {
        method: 'POST',
        headers: authHeaders(),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.detail || `Reload failed (${res.status})`)
      }
      return handleJson(res)
    },

    async health(sandboxId: string): Promise<Record<string, unknown>> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.sandboxHealth();
      }
      return handleJson<Record<string, unknown>>(
        await apiFetch(`${API_BASE}/sandbox/${sandboxId}/health`, { headers: authHeaders() }),
      );
    },

    async listFiles(sandboxId: string, path = "/workspace"): Promise<FileEntry[]> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.listFiles(sandboxId, path);
      }
      const params = new URLSearchParams({ path });
      const raw = await handleJson<unknown[]>(
        await apiFetch(`${API_BASE}/sandbox/${sandboxId}/files?${params}`, { headers: authHeaders() }),
      );
      return raw.map((item) => normalizeFileEntry(item as Parameters<typeof normalizeFileEntry>[0]));
    },

    async readFile(sandboxId: string, path: string): Promise<FileContent> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.readFile(sandboxId, path);
      }
      const params = new URLSearchParams({ path });
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/sandbox/${sandboxId}/files/content?${params}`, { headers: authHeaders() }),
      );
      return normalizeFileContent(raw);
    },

    async readRawFile(sandboxId: string, path: string): Promise<Blob> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.readRawFile(sandboxId, path);
      }
      const params = new URLSearchParams({ path });
      const res = await apiFetch(`${API_BASE}/sandbox/${sandboxId}/files/raw?${params}`, {
        headers: authHeaders(false),
      });
      if (!res.ok) {
        throw new Error(await parseError(res));
      }
      return res.blob();
    },

    async readRawFileRange(sandboxId: string, path: string, offset: number, length: number): Promise<{ blob: Blob; offset: number; totalSize: number }> {
      if (runtimeConfig.useMockBackend) {
        const whole = await mockBackend.readRawFile(sandboxId, path);
        return { blob: whole.slice(offset, offset + length), offset, totalSize: whole.size };
      }
      const params = new URLSearchParams({ path });
      const res = await apiFetch(`${API_BASE}/sandbox/${sandboxId}/files/raw?${params}`, {
        headers: { ...authHeaders(false), Range: `bytes=${offset}-${offset + length - 1}` },
      });
      if (!res.ok) throw new Error(await parseError(res));
      const contentRange = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get("content-range") ?? "");
      if (!contentRange) throw new Error("The preview host did not return a valid Content-Range header.");
      return { blob: await res.blob(), offset: Number(contentRange[1]), totalSize: Number(contentRange[3]) };
    },

    async readFileBlob(sandboxId: string, path: string): Promise<Blob> {
      return this.readRawFile(sandboxId, path);
    },

    async deleteFile(sandboxId: string, path: string): Promise<void> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.deleteFile(sandboxId, path);
      }
      const params = new URLSearchParams({ path });
      const res = await apiFetch(`${API_BASE}/sandbox/${sandboxId}/files?${params}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (!res.ok) {
        throw new Error(await parseError(res));
      }
    },

    // #47/#256/#305: upload a file into the workspace. Files at/above the raw
    // threshold stream as `application/octet-stream` (no +33% base64 inflation,
    // no whole-file buffering on the proxy/runtime); smaller files keep the
    // base64 JSON path. The runtime accepts both (negotiated by Content-Type).
    // Uses XHR (not fetch) so optional `onProgress` can report network send
    // progress; `signal` aborts via xhr.abort(). Cookie auth via withCredentials.
    async uploadFile(
      sandboxId: string,
      path: string,
      file: Blob,
      opts?: UploadFileOptions,
    ): Promise<{ path: string; size: number }> {
      if (file.size >= RAW_UPLOAD_THRESHOLD_BYTES) {
        return xhrUploadJson<{ path: string; size: number }>({
          url: `${API_BASE}/sandbox/${sandboxId}/files?path=${encodeURIComponent(path)}`,
          headers: { "content-type": "application/octet-stream" },
          body: file,
          onProgress: opts?.onProgress,
          signal: opts?.signal,
        });
      }
      const contentBase64 = await blobToBase64(file);
      return xhrUploadJson<{ path: string; size: number }>({
        url: `${API_BASE}/sandbox/${sandboxId}/files`,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path, contentBase64 }),
        onProgress: opts?.onProgress,
        signal: opts?.signal,
      });
    },
  },

  sessions: {
    async list(): Promise<Session[]> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.listSessions();
      }
      // Runtime returns the protocol envelope `{ sessions: [...] }` (see
      // ListSessionsResponseSchema). Unwrap it and tolerate a bare array
      // (legacy / mock). A 200 whose body is neither shape is a real failure:
      // returning [] here used to render "No conversations yet" over a broken
      // endpoint, so reject instead and let the caller show a load error with
      // Retry (cached rows stay on screen).
      const raw = await handleJson<{ sessions?: unknown[] } | unknown[]>(
        await apiFetch(`${API_BASE}/sessions`, { headers: authHeaders() }),
      );
      const list = Array.isArray(raw)
        ? raw
        : Array.isArray((raw as { sessions?: unknown[] })?.sessions)
          ? (raw as { sessions: unknown[] }).sessions
          : null;
      if (!list) {
        throw new Error(
          "The server returned an unexpected session list payload (expected an array or { sessions: [...] }).",
        );
      }
      return list.map((item) => normalizeSession(item as Parameters<typeof normalizeSession>[0]));
    },

    async get(sessionId: string): Promise<Session> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.getSession(sessionId);
      }
      const raw = await handleJson<unknown>(await apiFetch(`${API_BASE}/sessions/${sessionId}`, { headers: authHeaders() }));
      return normalizeSession(raw as Parameters<typeof normalizeSession>[0]);
    },

    async create(
      title = "New research session",
      opts: { draft?:{sandboxId:string;attachments:DraftAttachment[];zh:boolean}; providerId?: string; modelId?: string; domainResources?: DomainResources; resources?: SessionResources; thinkingLevel?: ThinkingLevel } = {},
    ): Promise<Session> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.createSession(title, opts.resources);
      }
      const parameters={
            title,
            ...(opts.providerId ? { providerId: opts.providerId } : {}),
            ...(opts.modelId ? { modelId: opts.modelId } : {}),
            ...(opts.domainResources ? { domainResources: opts.domainResources } : {}),
            ...(opts.resources ? { resources: opts.resources } : {}),
            ...(opts.thinkingLevel ? { thinkingLevel: opts.thinkingLevel } : {}),
      };
      if(opts.draft)return drafts.start(opts.draft.sandboxId,parameters,opts.draft.attachments,opts.draft.zh);
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/sessions`, {
          method: "POST",
          headers: authHeaders(),
          timeoutMs: SEND_TIMEOUT_MS,
          body: JSON.stringify(parameters),
        }),
      );
      // The runtime's POST /sessions returns the envelope `{ id, session }`
      // (server.ts), unlike GET /sessions[/:id] which return the bare session.
      // Unwrap `session` if present so normalizeSession reads the real `title`
      // instead of falling back to `Session <id8>` (#96). Tolerate a bare
      // object too (mock / future shape change).
      const envelope = raw as { session?: unknown } | null;
      const sessionRaw = envelope && typeof envelope === "object" && "session" in envelope
        ? envelope.session
        : raw;
      return normalizeSession(sessionRaw as Parameters<typeof normalizeSession>[0]);
    },

    async update(sessionId: string, title: string): Promise<Session> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.updateSession(sessionId, title);
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/sessions/${sessionId}`, {
          method: "PUT",
          headers: authHeaders(),
          body: JSON.stringify({ title }),
        }),
      );
      return normalizeSession(raw as Parameters<typeof normalizeSession>[0]);
    },

    async updateThinking(sessionId: string, thinkingLevel: ThinkingLevel): Promise<Session> {
      if (runtimeConfig.useMockBackend) {
        const current = await mockBackend.getSession(sessionId);
        return mockBackend.updateSession(sessionId, current.title, thinkingLevel);
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/sessions/${sessionId}`, {
          method: "PUT",
          headers: authHeaders(),
          body: JSON.stringify({ thinkingLevel }),
        }),
      );
      return normalizeSession(raw as Parameters<typeof normalizeSession>[0]);
    },

    async updateResources(sessionId: string, resources: SessionResources): Promise<Session> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.updateSessionResources(sessionId, resources);
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/sessions/${sessionId}`, {
          method: "PUT",
          headers: authHeaders(),
          body: JSON.stringify({ resources }),
        }),
      );
      return normalizeSession(raw as Parameters<typeof normalizeSession>[0]);
    },

    async remove(sessionId: string): Promise<void> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.removeSession(sessionId);
      }
      await handleJson<void>(
        await apiFetch(`${API_BASE}/sessions/${sessionId}`, {
          method: "DELETE",
          headers: authHeaders(),
        }),
      );
    },

    async interrupt(sessionId: string, agent?: string): Promise<{ interrupted: boolean; reason?: "already_idle" }> {
      if (runtimeConfig.useMockBackend) {
        return { interrupted: true };
      }
      // #90: Stop = whole-session interrupt. Hit the dedicated interrupt route
      // (RUNTIME_ROUTES.interrupt), NOT /messages — the messages endpoint's body
      // schema rejects {type:"interrupt"} so the agent was never actually
      // stopped. Empty body = interrupt every agent in the session.
      return handleJson<{ interrupted: boolean; reason?: "already_idle" }>(
        await apiFetch(`${API_BASE}/sessions/${sessionId}/interrupt`, {
          method: "POST",
          headers: { ...authHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify(agent ? { agent } : {}),
        }),
      );
    },

    /**
     * Soft early delivery for one expert. The runtime keeps the running turn,
     * makes the next step final, and returns the task as partial.
     *
     * `taskId` + `resumeCount` pin the exact task generation observed at
     * render time, so a stale click can never wrap a newer generation. Only
     * the three typed 409 outcomes are business results (returned, not
     * thrown); every other non-2xx response stays a real failure.
     */
    async wrapUp(
      sessionId: string,
      agent: string,
      taskId?: string,
      resumeCount?: number,
    ): Promise<WrapUpAgentApiResponse> {
      if (runtimeConfig.useMockBackend) {
        return { wrapped: true, ...(taskId ? { task_id: taskId } : {}) };
      }
      const res = await apiFetch(
        `${API_BASE}/sessions/${encodeURIComponent(sessionId)}/agents/${encodeURIComponent(agent)}/wrap-up`,
        {
          method: "POST",
          headers: { ...authHeaders(), "Content-Type": "application/json" },
          timeoutMs: SEND_TIMEOUT_MS,
          body: JSON.stringify({
            ...(taskId ? { task_id: taskId } : {}),
            ...(taskId && typeof resumeCount === "number" && Number.isFinite(resumeCount)
              ? { resume_count: resumeCount }
              : {}),
          }),
        },
      );
      // A 409 that names a known lifecycle outcome is an expected business
      // result (nothing was sent / the task already ended). Anything else —
      // including a 409 we don't recognize — falls through to the shared
      // error path so it is never mistaken for success.
      if (res.status === 409) {
        const body = await res.clone().json().catch(() => null) as {
          wrapped?: unknown;
          task_id?: unknown;
          reason?: unknown;
        } | null;
        const reason = typeof body?.reason === "string" ? body.reason : undefined;
        if (body?.wrapped === false && isWrapUpBusinessReason(reason)) {
          return {
            wrapped: false,
            reason,
            ...(typeof body.task_id === "string" ? { task_id: body.task_id } : {}),
          };
        }
      }
      return handleJson<WrapUpAgentApiResponse>(res);
    },

    /** Continue a partial/interrupted task with the same expert (same context). */
    async resumeTask(
      sessionId: string,
      taskId: string,
      opts: { additionalSteps?: number; instruction?: string } = {},
    ): Promise<{ resumed: boolean; reason?: string }> {
      if (runtimeConfig.useMockBackend) {
        return { resumed: true };
      }
      return handleJson<{ resumed: boolean; reason?: string }>(
        await apiFetch(
          `${API_BASE}/sessions/${encodeURIComponent(sessionId)}/tasks/${encodeURIComponent(taskId)}/resume`,
          {
            method: "POST",
            headers: { ...authHeaders(), "Content-Type": "application/json" },
            body: JSON.stringify({
              ...(opts.additionalSteps ? { additional_steps: opts.additionalSteps } : {}),
              ...(opts.instruction ? { instruction: opts.instruction } : {}),
            }),
          },
        ),
      );
    },

    async interruptTool(
      sessionId: string,
      toolCallId: string,
    ): Promise<{ interrupted: boolean; toolCallId: string; reason?: string }> {
      if (runtimeConfig.useMockBackend) {
        return { interrupted: true, toolCallId };
      }
      const response = await apiFetch(
          `${API_BASE}/sessions/${encodeURIComponent(sessionId)}/tools/${encodeURIComponent(toolCallId)}/interrupt`,
          { method: "POST", headers: authHeaders() },
        );
      // A timeout is deliberately HTTP 504 but still has a typed lifecycle
      // body the UI can turn into an actionable Stop-task fallback.
      if (response.headers.get("content-type")?.includes("application/json")) {
        const body = await response.clone().json().catch(() => null) as {
          interrupted?: unknown;
          toolCallId?: unknown;
          reason?: unknown;
        } | null;
        if (body && typeof body.interrupted === "boolean" && typeof body.toolCallId === "string") {
          return body as { interrupted: boolean; toolCallId: string; reason?: string };
        }
      }
      return handleJson(response);
    },

    async adjustTask(sessionId: string, runId: string, adjustment: string, uuid: string, timestamp: string) {
      const receipt = await handleJson<Record<string, unknown>>(
        await apiFetch(`${API_BASE}/sessions/${encodeURIComponent(sessionId)}/messages`, {
          method: "POST",
          headers: { ...authHeaders(), "Content-Type": "application/json" },
          timeoutMs: SEND_TIMEOUT_MS,
          body: JSON.stringify({
            type: "adjust_task", session_id: sessionId, run_id: runId, adjustment,
            data: { uuid, timestamp },
          }),
        }),
      );
      if (receipt?.accepted !== true || receipt.queued !== true ||
          receipt.runId !== runId || receipt.delivery !== "steer") {
        throw new Error("Unconfirmed adjustment");
      }
    },

    async postMessage(
      sessionId: string,
      payload: { content: string; uuid: string; timestamp: string; type?: string },
    ): Promise<{ accepted: boolean; runId?: string; queued?: boolean; delivery?: "followUp" }> {
      if (runtimeConfig.useMockBackend) {
        // Mock path: route through the existing mock helper if needed by the UI.
        return { accepted: true };
      }
      return handleJson<{ accepted: boolean; runId?: string; queued?: boolean; delivery?: "followUp" }>(
        await apiFetch(`${API_BASE}/sessions/${sessionId}/messages`, {
          method: "POST",
          headers: { ...authHeaders(), "Content-Type": "application/json" },
          timeoutMs: SEND_TIMEOUT_MS,
          body: JSON.stringify({
            type: payload.type ?? "user_message",
            content: payload.content,
            session_id: sessionId,
            data: { uuid: payload.uuid, timestamp: payload.timestamp },
          }),
        }),
      );
    },

    async commands(sessionId: string): Promise<{ commands: string[] }> {
      if (runtimeConfig.useMockBackend) {
        // ✅ 已通过真实 API 测试：/compact /context /cost 有效
        // ❌ 已移除：/usage（返回空） /clear /init（Unknown skill）
        return { commands: ["/compact", "/context", "/cost"] };
      }
      return handleJson<{ commands: string[] }>(
        await apiFetch(`${API_BASE}/sessions/${sessionId}/commands`, { headers: authHeaders() }),
      );
    },

    // 修正6 — answer an ask_user (user_input_request) prompt. Posts a
    // user_input_response back through the same /messages endpoint the
    // composer uses, carrying the request_id so the runtime can match it.
    async respondToInput(
      sessionId: string,
      payload: { requestId: string; answer: string },
    ): Promise<{ status: "ok" | "stale"; reason?: string }> {
      if (runtimeConfig.useMockBackend) {
        return { status: "ok" };
      }
      const res = await apiFetch(`${API_BASE}/sessions/${sessionId}/messages`, {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "user_input_response",
          session_id: sessionId,
          request_id: payload.requestId,
          answer: payload.answer,
        }),
      });
      // A stale ask_user response is an expected lifecycle outcome. Preserve
      // its structured status so the context can close the card explicitly;
      // all other failures still use the shared error handling.
      if (res.status === 409) {
        const body = await res.clone().json().catch(() => null) as
          | { status?: unknown; reason?: unknown }
          | null;
        if (body?.status === "stale") {
          return {
            status: "stale",
            reason: typeof body.reason === "string" ? body.reason : undefined,
          };
        }
      }
      return handleJson<{ status: "ok" | "stale"; reason?: string }>(res);
    },

    async getTrace(sessionId: string): Promise<TraceGraph> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.getTrace(sessionId);
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/sessions/${sessionId}/trace`, { headers: authHeaders() }),
      );
      return normalizeTraceGraph(raw);
    },

    async getTraceChanges(sessionId: string, limit = 200): Promise<TraceChange[]> {
      if (runtimeConfig.useMockBackend) return [];
      const raw = await handleJson<{ changes: TraceChange[] }>(
        await apiFetch(`${API_BASE}/sessions/${sessionId}/trace/changes?limit=${encodeURIComponent(limit)}`, { headers: authHeaders() }),
      );
      return raw.changes ?? [];
    },

    async getAuditReports(sessionId: string): Promise<AuditReport[]> {
      if (runtimeConfig.useMockBackend) return [];
      const raw = await handleJson<{ reports: AuditReport[] }>(
        await apiFetch(`${API_BASE}/sessions/${sessionId}/audits`, { headers: authHeaders() }),
      );
      return raw.reports ?? [];
    },

    async decideTraceDependency(sessionId: string, dependencyId: string, decision: "accept" | "reject", reason?: string): Promise<TraceDependency> {
      return handleJson<TraceDependency>(await apiFetch(
        `${API_BASE}/sessions/${sessionId}/trace/dependencies/${encodeURIComponent(dependencyId)}/decision`,
        { method: "POST", headers: { ...authHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ decision, ...(reason ? { reason } : {}) }) },
      ));
    },

    async getTraceNodeCheckpoints(sessionId: string, nodeId: string): Promise<TraceCheckpointDetail[]> {
      if (runtimeConfig.useMockBackend) return [];
      const raw = await handleJson<{ checkpoints: TraceCheckpointDetail[] }>(await apiFetch(
        `${API_BASE}/sessions/${sessionId}/trace/nodes/${encodeURIComponent(nodeId)}/checkpoints`, { headers: authHeaders() },
      ));
      return raw.checkpoints ?? [];
    },

    async getTraceCausalRollbackPreview(sessionId: string, nodeId: string): Promise<TraceCausalRollbackPreview> {
      return handleJson<TraceCausalRollbackPreview>(await apiFetch(
        `${API_BASE}/sessions/${sessionId}/trace/nodes/${encodeURIComponent(nodeId)}/rollback-preview`, { headers: authHeaders() },
      ));
    },

    async rollbackTraceNode(sessionId: string, nodeId: string, stateToken: string): Promise<TraceCausalRollbackResult> {
      return handleJson<TraceCausalRollbackResult>(await apiFetch(
        `${API_BASE}/sessions/${sessionId}/trace/nodes/${encodeURIComponent(nodeId)}/rollback`,
        { method: "POST", headers: { ...authHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ stateToken }) },
      ));
    },

    async getTraceCheckpointDiff(sessionId: string, checkpointId: string, path: string): Promise<string> {
      if (runtimeConfig.useMockBackend) return "";
      const raw = await handleJson<{ diff: string }>(await apiFetch(
        `${API_BASE}/sessions/${sessionId}/trace/checkpoints/${encodeURIComponent(checkpointId)}/diff?${new URLSearchParams({ path })}`,
        { headers: authHeaders() },
      ));
      return raw.diff;
    },

    async getTraceRestorePreview(sessionId: string, checkpointId: string): Promise<TraceRestorePreview> {
      return handleJson<TraceRestorePreview>(await apiFetch(
        `${API_BASE}/sessions/${sessionId}/trace/checkpoints/${encodeURIComponent(checkpointId)}/restore-preview`, { headers: authHeaders() },
      ));
    },

    async restoreTraceCheckpoint(sessionId: string, checkpointId: string, stateToken: string): Promise<TraceRestoreResult> {
      return handleJson<TraceRestoreResult>(await apiFetch(
        `${API_BASE}/sessions/${sessionId}/trace/checkpoints/${encodeURIComponent(checkpointId)}/restore`,
        { method: "POST", headers: { ...authHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ stateToken }) },
      ));
    },

    async getEvents(sessionId: string): Promise<RawAgUiEvent[]> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.getSessionEvents(sessionId);
      }
      // `/sessions/:id/events` is an SSE alias in backend-core (sseHandler), not
      // a JSON route — so res.json() would reject. Treat any non-ok / non-JSON
      // response as "no events" and let callers (demoBundle) use their ordered
      // fallback instead of crashing on a stream body.
      const res = await apiFetch(`${API_BASE}/sessions/${sessionId}/events`, { headers: authHeaders() });
      if (!res.ok) return [];
      const contentType = res.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) return [];
      const raw = (await res.json().catch(() => ({}))) as { events?: unknown[] };
      return Array.isArray(raw.events) ? (raw.events as RawAgUiEvent[]) : [];
    },

    /**
     * Persisted AG-UI event history from `events.jsonl` — used to rehydrate
     * the chat list (and trace/agents seed) when a session is activated after
     * a runtime restart. SSE only replays the in-memory ring buffer; this
     * endpoint returns a bounded tail, including when limit is zero. Use
     * consumeHistory for a lossless, bounded walk from the beginning.
     *
     * A missing transcript is empty. Other failures and malformed pages must
     * surface so callers do not mistake incomplete history for a full load.
     */
    async getHistory(
      sessionId: string,
      opts: { limit?: number; cursor?: string; signal?: AbortSignal } = {},
    ): Promise<EventHistoryPage<RawAgUiEvent>> {
      if (runtimeConfig.useMockBackend) {
        return { events: [], total: 0, truncated: false };
      }
      const params = new URLSearchParams();
      if (opts.limit !== undefined) params.set("limit", String(opts.limit));
      if (opts.cursor !== undefined) params.set("cursor", opts.cursor);
      const qs = params.size ? `?${params}` : "";
      const res = await apiFetch(
        `${API_BASE}/sessions/${sessionId}/history${qs}`,
        { headers: authHeaders(), signal: opts.signal },
      );
      // A 404 means the session has no transcript on disk (genuinely empty) —
      // return an empty history. Any OTHER non-OK status is a real failure
      // (routing / storage / auth); surface it instead of silently rendering an
      // empty transcript, which historically masked broken rehydrates (#223).
      if (res.status === 404) return { events: [], total: 0, truncated: false };
      if (!res.ok) {
        const detail = await res.json().catch(() => null) as { error?: string } | null;
        throw new Error(`history fetch failed: ${res.status} ${detail?.error ?? res.statusText}`);
      }
      const raw = (await res.json().catch(() => null)) as
        | { events?: unknown[]; total?: number | null; truncated?: boolean; nextCursor?: string }
        | null;
      if (!raw || !Array.isArray(raw.events)) {
        throw new Error("The server returned an unexpected history payload (malformed response; expected { events: [...] }).");
      }
      return {
        events: raw.events as RawAgUiEvent[],
        total: raw.total === null ? null : typeof raw.total === "number" ? raw.total : 0,
        truncated: Boolean(raw.truncated),
        ...(typeof raw.nextCursor === "string" ? { nextCursor: raw.nextCursor } : {}),
      };
    },

    async consumeHistory(
      sessionId: string,
      consume: (events: RawAgUiEvent[]) => void | Promise<void>,
      signal?: AbortSignal,
    ): Promise<void> {
      await consumeHistoryPages(
        (cursor) => api.sessions.getHistory(sessionId, { cursor, limit: 1000, signal }), consume, signal,
      );
    },

    async state(sessionId: string): Promise<ReturnType<typeof normalizeSessionState>> {
      if (runtimeConfig.useMockBackend) {
        return normalizeSessionState(await mockBackend.state());
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/sessions/${sessionId}/state`, { headers: authHeaders() }),
      );
      return normalizeSessionState(raw);
    },
  },

  ui: {
    async promptSuggestions(): Promise<string[]> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.promptSuggestions();
      }
      return [];
    },
  },

  settings: {
    async get(): Promise<SettingsData> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.getSettings();
      }
      const raw = await handleJson<unknown>(await apiFetch(`${API_BASE}/settings`, { headers: authHeaders() }));
      return normalizeSettings(raw as Parameters<typeof normalizeSettings>[0]);
    },

    async update(data: Partial<SettingsData>): Promise<SettingsData> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.updateSettings(data);
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/settings`, {
          method: "PUT",
          headers: authHeaders(),
          body: JSON.stringify(serializeSettings(data)),
        }),
      );
      return normalizeSettings(raw as Parameters<typeof normalizeSettings>[0]);
    },

    async resetConfig(): Promise<void> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.resetConfig();
      }
      await handleJson<void>(
        await apiFetch(`${API_BASE}/settings/reset-config`, {
          method: "POST",
          headers: authHeaders(),
        }),
      );
    },
  },

  mcpServers: {
    async list(): Promise<McpServerEntry[]> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.listMcpServers();
      }
      const raw = await handleJson<unknown[]>(await apiFetch(`${API_BASE}/mcp-servers`, { headers: authHeaders() }));
      return raw.map(normalizeMcpServer);
    },

    async add(name: string, config: Omit<McpServerEntry, "name">): Promise<McpServerEntry> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.addMcpServer(name, config);
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/mcp-servers`, {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ name, config: serializeMcpConfig(config) }),
        }),
      );
      return normalizeMcpServer(raw);
    },

    async update(name: string, config: Omit<McpServerEntry, "name">): Promise<McpServerEntry> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.updateMcpServer(name, config);
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/mcp-servers/${name}`, {
          method: "PUT",
          headers: authHeaders(),
          body: JSON.stringify(serializeMcpConfig(config)),
        }),
      );
      return normalizeMcpServer(raw);
    },

    async remove(name: string): Promise<void> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.removeMcpServer(name);
      }
      await handleJson<void>(
        await apiFetch(`${API_BASE}/mcp-servers/${name}`, {
          method: "DELETE",
          headers: authHeaders(),
        }),
      );
    },
  },

  plugins: {
    async marketplace(): Promise<MarketplaceApiEntry[]> {
      if (runtimeConfig.useMockBackend) return [];
      return handleJson(await apiFetch(`${API_BASE}/plugins/marketplace`, { headers: authHeaders() }));
    },

    async installed(): Promise<InstalledPluginApiEntry[]> {
      if (runtimeConfig.useMockBackend) return [];
      return handleJson(await apiFetch(`${API_BASE}/plugins/installed`, { headers: authHeaders() }));
    },
    async fileContextEnabled(): Promise<boolean> {
      if (runtimeConfig.useMockBackend) return false;
      const value = await handleJson<{ enabled: boolean }>(await apiFetch(`${API_BASE}/plugins/file-context-enabled`, { headers: authHeaders() }));
      return value.enabled === true;
    },

    async enabledPreviewers(): Promise<EnabledPreviewer[]> {
      if (runtimeConfig.useMockBackend) return [];
      return handleJson(await apiFetch(`${API_BASE}/plugins/enabled-previewers`, { headers: authHeaders() }));
    },

    async sources(): Promise<MarketplaceSourceStatus[]> {
      if (runtimeConfig.useMockBackend) return [];
      return handleJson(await apiFetch(`${API_BASE}/plugins/sources`, { headers: authHeaders() }));
    },

    async updates(): Promise<PluginUpdateStatus[]> {
      if (runtimeConfig.useMockBackend) return [];
      return handleJson(await apiFetch(`${API_BASE}/plugins/updates`, { headers: authHeaders() }));
    },

    async install(id: string, version?: string): Promise<InstalledPluginApiEntry> {
      const result = await handleJson<InstalledPluginApiEntry>(await apiFetch(`${API_BASE}/plugins/install`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ id, ...(version ? { version } : {}) }),
      }));
      notifyPluginsChanged();
      return result;
    },

    async setEnabled(id: string, enabled: boolean): Promise<InstalledPluginApiEntry> {
      const result = await handleJson<InstalledPluginApiEntry>(await apiFetch(`${API_BASE}/plugins/${encodeURIComponent(id)}/enabled`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({ enabled }),
      }));
      notifyPluginsChanged();
      return result;
    },

    async update(id: string): Promise<InstalledPluginApiEntry> {
      const result = await handleJson<InstalledPluginApiEntry>(await apiFetch(`${API_BASE}/plugins/${encodeURIComponent(id)}/update`, { method: "POST", headers: authHeaders() }));
      notifyPluginsChanged();
      return result;
    },

    async rollback(id: string): Promise<InstalledPluginApiEntry> {
      const result = await handleJson<InstalledPluginApiEntry>(await apiFetch(`${API_BASE}/plugins/${encodeURIComponent(id)}/rollback`, { method: "POST", headers: authHeaders() }));
      notifyPluginsChanged();
      return result;
    },

    async remove(id: string): Promise<void> {
      await handleJson<void>(await apiFetch(`${API_BASE}/plugins/${encodeURIComponent(id)}`, { method: "DELETE", headers: authHeaders(false) }));
      notifyPluginsChanged();
    },

    previewAssetUrl(pluginId: string, version: string, asset: string): string {
      const encodedAsset = asset.split("/").map(encodeURIComponent).join("/");
      return `${API_BASE}/plugins/${encodeURIComponent(pluginId)}/${encodeURIComponent(version)}/assets/${encodedAsset}`;
    },
  },

  skills: {
    async list(): Promise<SkillCatalogEntry[]> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.listSkills();
      }
      return handleJson<SkillCatalogEntry[]>(
        await apiFetch(`${API_BASE}/skills`, { headers: authHeaders() }),
      );
    },
  },

  datasets: {
    async requirements(id: string, selectionId: string): Promise<{ tools: string[]; missing: string[] }> {
      if (runtimeConfig.useMockBackend) return { tools: [], missing: [] };
      const params = new URLSearchParams({ selectionId });
      return handleJson(await apiFetch(`${API_BASE}/datasets/${encodeURIComponent(id)}/requirements?${params}`, { headers: authHeaders() }));
    },
    async catalog(): Promise<DatasetCatalogEntry[]> {
      if (runtimeConfig.useMockBackend) return [];
      return handleJson(await apiFetch(`${API_BASE}/datasets`, { headers: authHeaders() }));
    },
    async downloads(): Promise<DatasetDownloadJob[]> {
      if (runtimeConfig.useMockBackend) return [];
      return handleJson(await apiFetch(`${API_BASE}/datasets/downloads`, { headers: authHeaders() }));
    },
    async cancel(id: string): Promise<DatasetDownloadJob> {
      return handleJson(await apiFetch(`${API_BASE}/datasets/downloads/${encodeURIComponent(id)}/cancel`, { method: "POST", headers: authHeaders() }));
    },
    async download(id: string, credentials: Record<string, string>, selectionId = "full"): Promise<DatasetDownloadJob> {
      return handleJson(await apiFetch(`${API_BASE}/datasets/${encodeURIComponent(id)}/download`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ credentials, ...(selectionId === "full" ? {} : { selectionId }) }),
      }));
    },
  },

  // #377: preset BYOK — hosted-only endpoints. Self-hosted builds don't implement
  // them, so `support()` returns null (rather than throwing) and the Settings UI
  // falls back to today's behavior. Only `save`/`clear` may throw: by then the
  // probe has already confirmed the deployment speaks BYOK, so a failure there is
  // a real error the user needs to see.
  mcpByok: {
    /**
     * `null` = this deployment has no BYOK support. That covers a 404, a 2xx that
     * isn't JSON (the SPA index.html fallback serves unknown /api paths on some
     * self-hosted setups), a non-array body, and a network error — none of which
     * should surface as an error banner on an otherwise-healthy Settings dialog.
     */
    async support(): Promise<McpByokStatus[] | null> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.listMcpByok();
      }
      try {
        const res = await apiFetch(`${API_BASE}/mcp-servers/byok`, { headers: authHeaders() });
        if (!res.ok) return null;
        if (!(res.headers.get("content-type") || "").includes("application/json")) return null;
        const raw = (await res.json()) as unknown;
        if (!Array.isArray(raw)) return null;
        // A row without a usable `kind` can't be matched to a preset or addressed
        // on the PUT/DELETE path, so drop it rather than rendering a dead card.
        // normalizeMcpByokStatus trims, so a whitespace-only kind lands here as "".
        return raw.map(normalizeMcpByokStatus).filter((row) => row.kind !== "");
      } catch {
        return null;
      }
    },

    async save(kind: string, apiKey: string): Promise<void> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.saveMcpByok(kind, apiKey);
      }
      await handleJson<void>(
        await apiFetch(`${API_BASE}/mcp-servers/byok/${encodeURIComponent(kind)}`, {
          method: "PUT",
          headers: authHeaders(),
          body: JSON.stringify({ apiKey }),
        }),
      );
    },

    async clear(kind: string): Promise<void> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.clearMcpByok(kind);
      }
      await handleJson<void>(
        await apiFetch(`${API_BASE}/mcp-servers/byok/${encodeURIComponent(kind)}`, {
          method: "DELETE",
          headers: authHeaders(),
        }),
      );
    },
  },

  // Built-in tool toggles. Missing / non-boolean → runtime treats as enabled;
  // a fresh backend returns `{}`. `update` is a PATCH — pass one field to flip
  // just that tool. The backend merges and returns the resulting full state.
  //
  // See BuiltinToolsSection.tsx for the UI. Changes on this endpoint DO NOT
  // affect already-running sessions — the runtime lazy-reads this file once
  // per process. Restart the backend, or create a new session, to apply.
  toolToggles: {
    async get(): Promise<ToolToggles> {
      if (runtimeConfig.useMockBackend) {
        // Mock: pretend all enabled. Keeps demo mode from surfacing a real
        // network error when the UI reads on mount.
        return {};
      }
      return handleJson<ToolToggles>(
        await apiFetch(`${API_BASE}/tool-toggles`, { headers: authHeaders() }),
      );
    },
    async update(patch: ToolToggles): Promise<ToolToggles> {
      if (runtimeConfig.useMockBackend) {
        return patch;
      }
      return handleJson<ToolToggles>(
        await apiFetch(`${API_BASE}/tool-toggles`, {
          method: "PUT",
          headers: { ...authHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        }),
      );
    },
  },

  providers: {
    async list(): Promise<ProviderProfile[]> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.listProviders();
      }
      const raw = await handleJson<unknown[]>(
        await apiFetch(`${API_BASE}/provider/profiles`, { headers: authHeaders() }),
      );
      return raw.map((item) => normalizeProviderProfile(item as Parameters<typeof normalizeProviderProfile>[0]));
    },

    async create(data: ProviderCreate): Promise<ProviderProfile> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.createProvider(data);
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/provider/profiles`, {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify(serializeProviderCreate(data)),
        }),
      );
      return normalizeProviderProfile(raw as Parameters<typeof normalizeProviderProfile>[0]);
    },

    async update(id: string, data: ProviderUpdate): Promise<ProviderProfile> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.updateProvider(id, data);
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/provider/profiles/${id}`, {
          method: "PUT",
          headers: authHeaders(),
          body: JSON.stringify(serializeProviderUpdate(data)),
        }),
      );
      return normalizeProviderProfile(raw as Parameters<typeof normalizeProviderProfile>[0]);
    },

    async remove(id: string): Promise<void> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.removeProvider(id);
      }
      await handleJson<void>(
        await apiFetch(`${API_BASE}/provider/profiles/${id}`, {
          method: "DELETE",
          headers: authHeaders(),
        }),
      );
    },

    async getActive(): Promise<ProviderProfile | null> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.getActiveProvider();
      }
      const res = await apiFetch(`${API_BASE}/provider/profiles/active`, { headers: authHeaders() });
      if (res.status === 204) {
        return null;
      }
      return normalizeProviderProfile((await handleJson<unknown>(res)) as Parameters<typeof normalizeProviderProfile>[0]);
    },

    async setActive(id: string): Promise<ProviderProfile> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.setActiveProvider(id);
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/provider/profiles/active`, {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ id }),
        }),
      );
      return normalizeProviderProfile(raw as Parameters<typeof normalizeProviderProfile>[0]);
    },

    async health(): Promise<ProviderProfile[]> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.listProvidersHealth();
      }
      const raw = await handleJson<unknown[]>(
        await apiFetch(`${API_BASE}/provider/profiles/health`, { headers: authHeaders() }),
      );
      return raw.map((item) => normalizeProviderProfile(item as Parameters<typeof normalizeProviderProfile>[0]));
    },

    async test(id: string, currentProfile?: ProviderProfile): Promise<ProviderProfile> {
      if (runtimeConfig.useMockBackend) {
        return mockBackend.testProvider(id);
      }
      const raw = await handleJson<unknown>(
        await apiFetch(`${API_BASE}/provider/profiles/${id}/test`, {
          method: "POST",
          headers: authHeaders(),
        }),
      );

      // Cloud snapshot compatibility
      if (
        currentProfile?.isShared === true &&
        currentProfile.id === id &&
        !currentProfile.id.toLowerCase().startsWith("custom-model") &&
        !currentProfile.name.toLowerCase().startsWith("custom-model") &&
        !currentProfile.models.some((m) => m.toLowerCase().startsWith("custom-model"))
      ) {
        const snapshot = raw as Record<string, unknown>;
        if (!snapshot || typeof snapshot !== "object") throw new Error("Invalid provider test response");
        if (
          typeof snapshot.overallStatus === "string" &&
          !(Array.isArray(snapshot.models) && snapshot.models.length > 0 && typeof snapshot.models[0] === "string")
        ) {
          if (typeof snapshot.id === "string" && snapshot.id !== id) {
            throw new Error("Invalid provider test response");
          }

          const sourceRows = (snapshot.modelHealth ?? snapshot.models) as unknown;
          if (!Array.isArray(sourceRows)) {
            throw new Error("Invalid provider test response");
          }

          const rows: ProviderProfile["modelHealth"] = [];
          for (const item of sourceRows) {
            if (!item || typeof item !== "object") continue;
            const row = item as Record<string, unknown>;
            const model = typeof row.model === "string" ? row.model.trim() : "";
            if (!model || !currentProfile.models.includes(model)) continue;

            const statusRaw = typeof row.status === "string" ? row.status : "";
            if (!["healthy", "degraded", "unavailable", "unknown"].includes(statusRaw)) continue;
            const status = statusRaw as "healthy" | "degraded" | "unavailable" | "unknown";

            const latencyMs = typeof row.latencyMs === "number" && Number.isFinite(row.latencyMs) ? row.latencyMs : undefined;
            rows.push({ model, status, latencyMs });
          }

          if (rows.length === 0) {
            throw new Error("Invalid provider test response");
          }

          const healthCheckedAt = typeof snapshot.healthCheckedAt === "number"
            ? snapshot.healthCheckedAt
            : typeof snapshot.checkedAt === "number"
            ? snapshot.checkedAt
            : undefined;

          if (typeof healthCheckedAt !== "number" || !Number.isFinite(healthCheckedAt) || healthCheckedAt <= 0) {
            throw new Error("Invalid provider test response");
          }

          let computedStatus: "healthy" | "degraded" | "unavailable" | "unknown";
          const allUnknown = rows.every((r) => r.status === "unknown");
          const allUnavailable = currentProfile.models.length > 0 && currentProfile.models.every((model) => rows.some((r) => r.model === model && r.status === "unavailable"));
          const hasFailed = rows.some((r) => r.status === "unavailable" || r.status === "degraded");

          if (allUnavailable) {
            computedStatus = "unavailable";
          } else if (hasFailed) {
            computedStatus = "degraded";
          } else if (allUnknown) {
            computedStatus = "unknown";
          } else {
            computedStatus = "healthy";
          }

          const healthStatus = typeof snapshot.healthStatus === "string" &&
            ["healthy", "degraded", "unavailable", "unknown"].includes(snapshot.healthStatus)
            ? (snapshot.healthStatus as "healthy" | "degraded" | "unavailable" | "unknown")
            : computedStatus;

          return {
            ...currentProfile,
            healthStatus,
            healthCheckedAt,
            modelHealth: rows,
          };
        }
      }

      // Open-source full profile
      return normalizeProviderProfile(raw as Parameters<typeof normalizeProviderProfile>[0]);
    },
  },

  // Knowledge Base — local pipeline build orchestration.
  // Mirrors the backend /api/kb/* routes. The SSE event stream is consumed
  // directly via `new EventSource()` in the panel component (so it can stay
  // attached for the lifetime of the dialog), so we don't expose a helper
  // here for it.
  kb: {
    async build(opts: {
      /** OCR provider preset id — one of siliconflow | openai | anthropic
       *  | mistral | zhipu | qwen | custom. Omit to reuse whatever the
       *  backend has persisted (from a prior save via /kb/api-config). */
      ocrPreset?: string;
      /** OpenAI-compatible base URL, overrides the preset default. */
      ocrBaseUrl?: string;
      /** Vision model id (e.g. gpt-4o, deepseek-ai/DeepSeek-OCR). */
      ocrModel?: string;
      /** Custom instruction sent with each page image. */
      ocrPrompt?: string;
      ocrApiKey?: string;
      metaApiKey?: string;
      metaBaseUrl?: string;
      metaModel?: string;
      kbRoot?: string;
      ocrConcurrency?: number;
      ocrLimit?: number;
      skip?: Array<"ocr" | "extract" | "chunk" | "vectorize">;
      only?: Array<"ocr" | "extract" | "chunk" | "vectorize">;
      hfMirror?: string;
    }): Promise<{ ok: boolean; startedAt?: number; error?: string }> {
      const res = await apiFetch(`${API_BASE}/kb/build`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(opts),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        return { ok: false, error: body.error || `kb build failed (${res.status})` };
      }
      return handleJson(res);
    },

    async status(): Promise<{
      active: boolean;
      startedAt: number | null;
      finishedAt: number | null;
      exitCode: number | null | undefined;
      error?: string;
      recentEvents: Array<{
        ts: string;
        stage: string;
        event: string;
        msg: string;
        [k: string]: unknown;
      }>;
      environment: KbEnvironment;
    }> {
      return handleJson(await apiFetch(`${API_BASE}/kb/status`));
    },

    // Force-refresh the env-completeness probe (bypasses the /kb/status 60s
    // cache). Called from the "Re-check" button.
    async probe(): Promise<{ environment: KbEnvironment }> {
      return handleJson(
        await apiFetch(`${API_BASE}/kb/probe`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      );
    },

    // Read the on-disk inventory of the four pipeline stages + a
    // consistency check. Freshly computed on every call — no server-side
    // cache, because it's cheap and users will hit it right after adding
    // a PDF.
    async inventory(): Promise<{ inventory: KbInventory }> {
      return handleJson(await apiFetch(`${API_BASE}/kb/inventory`));
    },

    async uploadPdf(file: File): Promise<{
      ok: boolean;
      filename?: string;
      size?: number;
      error?: string;
      code?: string;
    }> {
      const params = new URLSearchParams({ filename: file.name });
      const res = await apiFetch(`${API_BASE}/kb/pdfs?${params}`, {
        method: "POST",
        headers: { "content-type": "application/pdf" },
        body: file,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        return {
          ok: false,
          error: body.error || `PDF upload failed (${res.status})`,
          code: typeof body.code === "string" ? body.code : undefined,
        };
      }
      return handleJson(res);
    },

    async cancel(): Promise<{ ok: boolean; message?: string }> {
      const res = await apiFetch(`${API_BASE}/kb/cancel`, { method: "POST" });
      return res.json().catch(() => ({ ok: false }));
    },

    // Bootstrap the Python venv (KnowledgeBase/.venv) before the first
    // build can run. Streams progress on the same SSE channel as `build`,
    // so the panel only needs one EventSource subscription.
    async setupEnv(opts: {
      python?: string;
      reinstall?: boolean;
      pipIndexUrl?: string;
      kbRoot?: string;
    } = {}): Promise<{ ok: boolean; startedAt?: number; error?: string }> {
      const res = await apiFetch(`${API_BASE}/kb/setup-env`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(opts),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        return { ok: false, error: body.error || `setup-env failed (${res.status})` };
      }
      return handleJson(res);
    },

    // Download bge-m3 + bge-reranker-v2-m3 model weights (~2.5 GB) via
    // `scripts/setup_models.py`. Independent slot from setupEnv — the two
    // can run concurrently, and setupFull() chains them.
    async setupModels(opts: {
      hfMirror?: string;
      hfToken?: string;
      kbRoot?: string;
    } = {}): Promise<{ ok: boolean; startedAt?: number; error?: string }> {
      const res = await apiFetch(`${API_BASE}/kb/setup-models`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(opts),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        return { ok: false, error: body.error || `setup-models failed (${res.status})` };
      }
      return handleJson(res);
    },

    // One-click orchestration: create venv, then download models when venv
    // exits 0. Preferred entry point from the KB panel — one button, two
    // progress rows in the UI.
    async setupFull(opts: {
      python?: string;
      reinstall?: boolean;
      hfMirror?: string;
      hfToken?: string;
      pipIndexUrl?: string;
      kbRoot?: string;
    } = {}): Promise<{ ok: boolean; startedAt?: number; error?: string }> {
      const res = await apiFetch(`${API_BASE}/kb/setup-full`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(opts),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        return { ok: false, error: body.error || `setup-full failed (${res.status})` };
      }
      return handleJson(res);
    },

    // Persisted KB OCR provider config. Backend never returns the
    // plaintext API key — only a masked preview + boolean — so the browser
    // can indicate "already saved" without ever holding the secret. The
    // other provider fields (preset / base URL / model / prompt) are not
    // secret and come back verbatim so the UI can pre-fill the form.
    async getApiConfig(): Promise<{
      hasOcrApiKey: boolean;
      ocrApiKeyPreview: string;
      ocrPreset: string;
      ocrBaseUrl: string;
      ocrModel: string;
      ocrPrompt: string;
    }> {
      const res = await apiFetch(`${API_BASE}/kb/api-config`);
      if (!res.ok) {
        return {
          hasOcrApiKey: false, ocrApiKeyPreview: "",
          ocrPreset: "", ocrBaseUrl: "", ocrModel: "", ocrPrompt: "",
        };
      }
      return handleJson(res);
    },

    async saveApiConfig(patch: {
      ocrPreset?: string;
      ocrBaseUrl?: string;
      ocrModel?: string;
      ocrPrompt?: string;
      ocrApiKey?: string;
    }): Promise<{ ok: boolean; error?: string }> {
      const res = await apiFetch(`${API_BASE}/kb/api-config`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        return { ok: false, error: body.error || `save failed (${res.status})` };
      }
      return handleJson(res);
    },

    eventsUrl(): string {
      return `${API_BASE}/kb/events`;
    },
  },
};
