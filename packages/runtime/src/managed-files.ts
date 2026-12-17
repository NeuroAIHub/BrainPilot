import { randomUUID } from "node:crypto";
import { constants, lstatSync, type Stats } from "node:fs";
import { access, mkdir, open, rename, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isManagedId } from "@brainpilot/protocol";

export class ManagedPathError extends Error {
  constructor(message = "unsafe managed path") { super(message); }
}

export function assertSessionId(id: string): void {
  if (!isManagedId(id)) throw new ManagedPathError("invalid session id");
}

/**
 * The configured directory is the trust anchor. Check every component below
 * it, including dangling links and the existing prefix of a future upload.
 * Recheck at the operation boundary. This prevents following pre-existing
 * links, but is not an OS sandbox against concurrent directory replacement.
 */
export function checkManagedPath(anchor: string, target: string): Stats | undefined {
  let current = resolve(anchor);
  const rel = relative(current, resolve(target));
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel) || rel.includes("\0")) {
    throw new ManagedPathError("path escapes managed root");
  }
  const parts = rel ? rel.split(sep) : [];
  let info: Stats | undefined;
  for (const part of parts) {
    if (process.platform === "win32" && (part.includes(":") || /[. ]$/.test(part))) throw new ManagedPathError();
    current = join(current, part);
    info = lstatSync(current, { throwIfNoEntry: false });
    if (!info) return undefined;
    if (info.isSymbolicLink()) throw new ManagedPathError();
  }
  return info;
}

export async function openManagedFile(anchor: string, path: string) {
  const before = checkManagedPath(anchor, path);
  if (!before?.isFile()) throw new ManagedPathError("file not found");
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const actual = await handle.stat();
    if (!actual.isFile() || actual.dev !== before.dev || actual.ino !== before.ino) throw new ManagedPathError();
    checkManagedPath(anchor, path);
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/** Publish only complete uploads. A rejected upload never unlinks the destination. */
export async function writeManagedFile(
  anchor: string, path: string, source: AsyncIterable<Uint8Array | string> | Uint8Array[], maxBytes: number,
): Promise<number> {
  const prior = checkManagedPath(anchor, path);
  if (prior && !prior.isFile()) throw new ManagedPathError();
  if (prior) await access(path, constants.W_OK);
  const parent = dirname(path);
  await mkdir(parent, { recursive: true });
  checkManagedPath(anchor, path);
  const stage = join(parent, `.bp-upload-${randomUUID()}`);
  const handle = await open(stage, "wx", 0o600);
  let size = 0;
  let staged: Stats | undefined;
  const ownsStage = () => {
    const current = checkManagedPath(anchor, stage);
    return staged && current?.isFile() && current.ino === staged.ino && current.dev === staged.dev;
  };
  try {
    try {
      staged = await handle.stat();
      for await (const part of source) {
        const buffer = typeof part === "string" ? Buffer.from(part) : part;
        size += buffer.byteLength;
        if (size > maxBytes) throw new ManagedPathError(`file too large: ${size} bytes exceeds limit of ${maxBytes}`);
        await handle.writeFile(buffer);
      }
      await handle.chmod(prior ? prior.mode & 0o777 : 0o666 & ~process.umask());
    } finally {
      await handle.close();
    }
    checkManagedPath(anchor, path);
    if (!ownsStage()) throw new ManagedPathError();
    await rename(stage, path);
    return size;
  } catch (error) {
    try {
      if (ownsStage()) await unlink(stage);
    } catch { /* Do not follow a changed parent to clean up. */ }
    throw error;
  }
}
