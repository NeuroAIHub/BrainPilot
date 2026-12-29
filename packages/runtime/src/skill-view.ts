import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { getBundledSkillRevision, type BundledSkillRevision } from "@brainpilot/protocol";
import { resolveBundledSkillsDir } from "./materialize-skills.js";

const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

async function regularFile(path: string, reference = false): Promise<Buffer> {
  const before = await lstat(path);
  if (!before.isFile()) throw new Error("Expected a skill file");
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const file = await handle.stat();
    if (!file.isFile() || file.dev !== before.dev || file.ino !== before.ino ||
        (reference && (file.size > 256 * 1024 || file.nlink !== 1))) {
      throw new Error("Unverified skill file");
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

async function definition(root: string, id: string) {
  const [category, name, extra] = id.split("/");
  if (!category || !name || extra !== undefined ||
      [category, name].some(p => p === "." || p === ".." || /[\\:\0]/.test(p))) {
    throw new Error("Invalid skill id");
  }
  const dir = join(root, category, name);
  for (const path of [root, join(root, category), dir]) {
    if (!(await lstat(path)).isDirectory()) throw new Error("Expected a skill directory");
  }
  const bytes = await regularFile(join(dir, "SKILL.md"));
  return { dir, text: bytes.toString("utf8"), hash: sha(bytes) };
}

// The reviewed set has one references/ directory. Do not follow or hash other
// files. A missing, added, edited or linked reference disqualifies the view.
async function fingerprint(
  { dir, hash }: Awaited<ReturnType<typeof definition>>,
  revision: BundledSkillRevision,
): Promise<string | undefined> {
  if (hash !== revision.beforeDefinitionHash && hash !== revision.definitionHash) return;
  const entries = await readdir(dir, { withFileTypes: true });
  if (entries.length !== 2 || !entries.some(e => e.isDirectory() && e.name === "references") ||
      !entries.some(e => e.isFile() && e.name === "SKILL.md")) return;
  const refs = await readdir(join(dir, "references"), { withFileTypes: true });
  if (refs.length + 1 !== revision.files.length ||
      !refs.every(e => e.isFile() && revision.files.includes("references/" + e.name))) return;
  const pairs = await Promise.all(revision.files.map(async path =>
    [path, path === "SKILL.md" ? hash : sha(await regularFile(join(dir, path), true))],
  ));
  return sha(JSON.stringify(pairs));
}

// Additional method notes don't replace these definitions. Their path and
// content hashes are independent of the picker/upgrade manifest. Only inspect
// supporting files for the requested method, never during routine listing.
const noteEditions = new Map([
  ["16_Animal_Behavior/deeplabcut", {
    paths: "2f5cdef0c2b9e434517a84036efcb86402f45960bc4c8a84601823fab42183ce",
    content: "f0b43aab56f9290f56ad694d417085a8f860a7584db1823fed2d8e0dd8679ea5",
    definition: "db29582c1ae42f293cc77bc37875abadd46cd1c6b7f94ad506043a6f6a5c9300",
  }],
  ["07_Computational_Modeling/bayesian-cognitive-model-builder", {
    paths: "c87c146feebd4d09dc5bec7b979179c307c433dcba1c9e276dc378c0b26f89bb",
    content: "673965fcd5691f188d0fefe9c670736c350cac0cc0ebdc9d15842b15f70d156b",
    definition: "57804822cc69979c75d289515bb68d5ff73193ba5321b3b761dbd223a407f8c3",
  }],
  ["08_Computational_Neuroscience/neural-population-analysis-guide", {
    paths: "5e948ba9d2975f41bd04d981bc82f8c6314d324dd2fd068807087f70deb3fe78",
    content: "53a2889d10ee5c41699ea616b365b77e140314dda07f57d48453b21fb17d6eaa",
    definition: "a3637c0cda7ebdb31ada84b6b1538973e8b52217060ef754224207417932dac6",
  }],
  ["21_Electrophysiology/spikeinterface-skill", {
    paths: "4d7291759284a38e77c7eed7ff33b6373233591ef972417355a8d871d1d1c179",
    content: "38a6ead522b98e7aa26cc1a7ec0a655c235b69fcf09a35b74fb9603bcc7efc2a",
    definition: "85448a325edd9180ae30af445d5829a0c7a76b87cc15c7541a9c81c82ed2eb1d",
  }],
  ["09_Cellular_Molecular_Neuroscience/calcium-imaging-analysis-guide", {
    paths: "baeeddb1ace65b252ea3cbf7c3f0836630154c1c8d2eb3bbb65d06c92ab08fb8",
    content: "a0a6e15e7824d396dd1e1f7b95cf2740f3c1a70200b5c7c93541cfc1dd9c68eb",
    definition: "8945e5716e80798f47d0e680279bc205604e596264a05d84a0e6aee0fc1fa493",
  }],
  ["08_Computational_Neuroscience/spiking-network-model-builder", {
    paths: "a37e956845ac8021dd094a344734d8b4f5307582c03d5ef3341609de370a10c9",
    content: "e37a1fcd4328459172eae41709a6ceebea584c5f9925b27e9c013dc3b171ac3c",
    definition: "ac8320ce634cc3b23a9471a821d80ef2f95bd181e7c33cdc9c61c3561fbfdc1a",
  }],
]);

async function verifiedForNotes(id: string, local: Awaited<ReturnType<typeof definition>>) {
  const expected = noteEditions.get(id);
  if (!expected || expected.definition !== local.hash) return false;
  const names: string[] = [];
  const files = new Set<string>();
  async function list(prefix: string, depth: number): Promise<boolean> {
    if (depth > 3) return false;
    const entries = await readdir(join(local.dir, prefix), { withFileTypes: true });
    for (const entry of entries) {
      const name = prefix + entry.name;
      if (names.push(name) > 300) return false;
      if (entry.isFile()) files.add(name);
      else if (!entry.isDirectory() || !(await list(name + "/", depth + 1))) return false;
    }
    return true;
  }
  if (!(await list("", 0))) return false;
  names.sort();
  if (sha(JSON.stringify(names)) !== expected.paths) return false;
  const pairs: string[][] = [];
  const ordered = names.filter(n => files.has(n));
  for (let i = 0; i < ordered.length; i += 12) {
    pairs.push(...await Promise.all(ordered.slice(i, i + 12).map(async name => [
      name, name === "SKILL.md" ? local.hash : sha(await regularFile(join(local.dir, name), true)),
    ])));
  }
  return sha(JSON.stringify(pairs)) === expected.content;
}

export interface SkillView {
  text: string;
  /** Internal proof that the entire active method matches the reviewed package. */
  verified?: true;
  /** Present only for a verified, equivalent, multi-category built-in. */
  contentHash?: string;
}

/** IDs are checked against the conversation scope by the caller before any read.
 * The 0.4.0 file remains untouched. Unknown editions always use the local text. */
export async function readSkillView(
  root: string, id: string, bundledRoot?: string | null, verifyNotes = false,
): Promise<SkillView> {
  const local = await definition(root, id);
  const original = { text: local.text };
  const revision = getBundledSkillRevision(id);
  try {
    if (!revision) {
      return verifyNotes && await verifiedForNotes(id, local) ? { ...original, verified: true } : original;
    }
    const hash = await fingerprint(local, revision);
    let text = local.text;
    if (hash !== revision.currentHash) {
      if (hash !== revision.beforeHash) return original;
      const bundled = bundledRoot === undefined ? resolveBundledSkillsDir() : bundledRoot;
      if (!bundled) return original;
      const replacement = await definition(bundled, id);
      if (await fingerprint(replacement, revision) !== revision.currentHash) return original;
      text = replacement.text;
    }
    return /\/(brain-connectivity-modeler|neural-decoding-analysis)$/.test(id)
      ? { text, verified: true, contentHash: revision.currentHash } : { text, verified: true };
  } catch {
    return original;
  }
}
