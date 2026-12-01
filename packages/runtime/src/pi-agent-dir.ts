/**
 * Pi's global config directory (`getAgentDir()`) holds credentials
 * (`auth*.json`) and Pi-managed state (settings, sessions, models-store,
 * crash logs). BrainPilot must never depend on the invoking user's home being
 * writable, so the runtime points Pi at `<dataDir>/.runtime/pi-agent` unless the
 * operator explicitly set `PI_CODING_AGENT_DIR`.
 *
 * Everything here is deliberately best-effort about *reading* nothing: we only
 * stat/chmod/create the directory and the auth files, never parse credential
 * contents.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** Stable error code consumed by the runtime HTTP layer and the web UI. */
export const PI_AGENT_DIR_NOT_WRITABLE = "PI_AGENT_DIR_NOT_WRITABLE";

/** A writable-dir failure with a key-free, user-actionable path + reason. */
export class PiAgentDirNotWritableError extends Error {
  readonly code = PI_AGENT_DIR_NOT_WRITABLE;

  constructor(
    readonly path: string,
    readonly reason: string,
  ) {
    super(`BrainPilot cannot write its Pi agent config directory: ${path} (${reason})`);
    this.name = "PiAgentDirNotWritableError";
  }
}

/** Expand the leading `~` the way Pi's `getAgentDir()` does. */
function expandHome(value: string): string {
  if (value === "~") return homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return join(homedir(), value.slice(2));
  }
  return value;
}

/** BrainPilot's default Pi config dir under the resolved data directory. */
export function defaultPiAgentDir(dataDir: string): string {
  return join(resolve(dataDir), ".runtime", "pi-agent");
}

/**
 * Effective Pi agent dir for this process. An explicit `PI_CODING_AGENT_DIR`
 * always wins (resolved to an absolute path); otherwise the data dir default.
 */
export function resolvePiAgentDir(
  dataDir: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const explicit = env.PI_CODING_AGENT_DIR?.trim();
  if (!explicit) return defaultPiAgentDir(dataDir);
  return resolve(expandHome(explicit));
}

/**
 * Set `PI_CODING_AGENT_DIR` before Pi is imported when the operator did not set
 * one. Returns the effective path (useful for diagnostics/tests).
 */
export function applyDefaultPiAgentDir(
  dataDir: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const explicit = env.PI_CODING_AGENT_DIR?.trim();
  if (explicit) return resolve(expandHome(explicit));
  const dir = defaultPiAgentDir(dataDir);
  env.PI_CODING_AGENT_DIR = dir;
  return dir;
}

function describeFsError(error: unknown): string {
  if (error && typeof error === "object") {
    const code = (error as NodeJS.ErrnoException).code;
    const message = (error as Error).message;
    if (code && message) return message.startsWith(code) ? message : `${code}: ${message}`;
    if (message) return message;
  }
  return String(error);
}

function asAgentDirError(agentDir: string, error: unknown): PiAgentDirNotWritableError {
  if (error instanceof PiAgentDirNotWritableError) return error;
  return new PiAgentDirNotWritableError(agentDir, describeFsError(error));
}

/**
 * Map a filesystem write failure to the stable typed error, leaving unrelated
 * errors (models.json parse errors, unknown providers, …) untouched.
 */
export function mapPiAgentDirError(agentDir: string, error: unknown): unknown {
  if (error instanceof PiAgentDirNotWritableError) return error;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "EACCES" || code === "EPERM" || code === "EROFS" || code === "ENOTDIR" || code === "EISDIR") {
    return asAgentDirError(agentDir, error);
  }
  return error;
}

/**
 * Create the dir with mode 0700 when missing, then prove it accepts a write.
 * The probe catches read-only mounts and ACL denials that a mode-bit check
 * would miss. We never widen a pre-existing dir: if it is 0500 (locked by the
 * operator or a container policy) the probe fails with the typed error.
 */
export function assertPiAgentDirWritable(agentDir: string): void {
  try {
    if (!existsSync(agentDir)) {
      mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    }
    const probe = join(
      agentDir,
      `.bp-write-probe-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    try {
      writeFileSync(probe, "");
    } finally {
      try {
        rmSync(probe, { force: true });
      } catch {
        /* the write already failed; cleanup is best-effort */
      }
    }
  } catch (error) {
    throw asAgentDirError(agentDir, error);
  }
}

/** Write a non-credential Pi config file, mapping filesystem failures. */
export function writePiAgentFile(agentDir: string, filePath: string, data: string): void {
  try {
    writeFileSync(filePath, data, { encoding: "utf8", mode: 0o600 });
  } catch (error) {
    throw asAgentDirError(agentDir, error);
  }
}

/**
 * Pi creates `auth.json` / `auth-<provider>.json` with 0600 on creation, but a
 * pre-existing file keeps whatever mode it had (including world-readable).
 * Tighten them after the ModelRuntime is created. Never reads their contents.
 */
export function enforcePiCredentialModes(agentDir: string): void {
  let entries: string[];
  try {
    entries = readdirSync(agentDir);
  } catch (error) {
    throw asAgentDirError(agentDir, error);
  }
  for (const name of entries) {
    const isAuthFile = name === "auth.json" || (name.startsWith("auth-") && name.endsWith(".json"));
    if (!isAuthFile) continue;
    try {
      chmodSync(join(agentDir, name), 0o600);
    } catch (error) {
      throw asAgentDirError(agentDir, error);
    }
  }
}
