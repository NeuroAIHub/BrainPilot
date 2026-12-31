import { createHash, randomUUID } from "node:crypto";
import type { Stats } from "node:fs";
import { lstat, open, readFile, realpath, rename, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

// Only exact previously shipped bytes may be replaced. Keep both ends pinned
// so an older runtime cannot silently install a different bundled revision.
const updates = new Map([
  [join("19_Pharmacology", "clinical-trials-database", "references", "clinical_trials_api.md"), {
    previous: "11963ebf291bc736981b92ead528d06f10addc01cf13aff5275d92df7508469f",
    current: "aefdb200c9f33b94a2d4a6403ed10c787923473cfc5d25d66fea8b499f328960",
  }],
  [join("19_Pharmacology", "openfda-database", "references", "api_endpoints.md"), {
    previous: "509d06d9ecf8748ab0fd7a9006f9c5f5cb6bd09a4cce158c762086daaa0c999a",
    current: "a71c471ed7e804521989867f7cfc7ef842f5dd98b0d738aa01a7957a1b2f9912",
  }],
]);

const sameFile = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino;
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function plainFile(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 64 * 1024) return;
  if (await realpath(path) !== resolve(path)) return;
  return stat;
}

/** Best effort. A local edit or a failed check leaves the original in place. */
export async function updateSkillReference(relativePath: string, from: string, to: string): Promise<boolean> {
  const update = updates.get(relativePath);
  if (!update) return false;
  try {
    const old = await plainFile(to);
    if (!old || !(old.mode & 0o222) || digest(await readFile(to)) !== update.previous) return false;
    if (!(await plainFile(from))) return false;
    const bytes = await readFile(from);
    if (digest(bytes) !== update.current) return false;

    const tmp = join(dirname(to), `.bp-${randomUUID()}.tmp`);
    const file = await open(tmp, "wx", 0o600);
    let created: Stats | undefined;
    let replaced = false;
    try {
      try {
        created = await file.stat();
        await file.writeFile(bytes);
        await file.chmod(old.mode & 0o777);
      } finally {
        await file.close();
      }
      // Recheck after staging, including replacements that kept the same text.
      // Rename is atomic, but there is no portable compare-and-swap on paths.
      const staged = await plainFile(tmp);
      const latest = await plainFile(to);
      if (!staged || !sameFile(created, staged) || staged.uid !== old.uid || staged.gid !== old.gid ||
          !latest || !sameFile(old, latest) || latest.mode !== old.mode ||
          digest(await readFile(tmp)) !== update.current || digest(await readFile(to)) !== update.previous) return false;
      await rename(tmp, to);
      replaced = true;
      return true;
    } finally {
      if (!replaced && created && sameFile(created, await lstat(tmp))) await unlink(tmp);
    }
  } catch {
    return false;
  }
}
