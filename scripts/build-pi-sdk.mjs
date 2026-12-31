#!/usr/bin/env node
/** Regenerate @brainpilot/pi-sdk from the verified Pi 1.7.0 npm tarball. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  mkdirSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = join(repoRoot, "packages/pi-sdk");
const upstreamTarball = join(output, "vendor/upstream-1.7.0.tgz");
const upstreamSha512 = "a2945e940d68a95fe8f9c07220231853cee8887b8809e0a48211ccaac66c0f00f3f45eaaa3c1c58681f827fc1992bead05e168afbaf2392c049a966cbac62b6c";
// Pi 1.7.0's npm tarball ships no LICENSE file. The republished workspace keeps
// the MIT text carried over from the previously pinned upstream source commit.
const licenseSha256 = "0457f5bcec3b3b211605dfb5d1a49042fd638f3686a410fe099c24a25af13c48";
const version = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).version;
// Pi 1.7.0 depends on this exact sibling set; pi-client, pi-protocol and
// pi-telemetry are no longer published.
const siblings = ["pi-agent-core", "pi-ai", "pi-codemode", "pi-mcp", "pi-tui"];
const formatJson = (value) => Buffer.from(`${JSON.stringify(value, null, "\t")}\n`);
const hash = (algorithm, bytes) => createHash(algorithm).update(bytes).digest("hex");

// Lockfiles belong to the isolated release staging directory, never to the
// published tarball. Pi 1.7.0 ships three example project locks under
// examples/extensions; those are dropped from the generated tree as well.
const lockfileNames = new Set(["package-lock.json", "npm-shrinkwrap.json"]);
// Files added by this workspace on top of the upstream tarball. UPSTREAM.md and
// THIRD_PARTY_NOTICES.md are maintained here and must exist before a build.
const bundledExtras = ["LICENSE", "UPSTREAM.md", "THIRD_PARTY_NOTICES.md"];

export function isLockfilePath(filePath) {
  return lockfileNames.has(String(filePath).split("/").pop());
}

export function excludeLockfiles(files) {
  const kept = new Map();
  const excluded = [];
  for (const [name, value] of files) {
    if (isLockfilePath(name)) excluded.push(name);
    else kept.set(name, value);
  }
  return { files: kept, excluded };
}

export function findLockfiles(filePaths) {
  return [...filePaths].filter(isLockfilePath).sort();
}

export function assertNoLockfiles(filePaths, label = "tarball") {
  const found = findLockfiles(filePaths);
  if (found.length) throw new Error(`${label} contains lockfiles: ${found.join(", ")}`);
}

function sourceFiles(dir, root = dir, found = new Map()) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const absolute = join(dir, item.name);
    if (item.isDirectory()) sourceFiles(absolute, root, found);
    else if (item.isFile()) found.set(relative(root, absolute).split("\\").join("/"), {
      bytes: readFileSync(absolute), mode: statSync(absolute).mode & 0o777,
    });
    else throw new Error(`Unexpected upstream Pi entry: ${absolute}`);
  }
  return found;
}

function build() {
  const archive = readFileSync(upstreamTarball);
  if (hash("sha512", archive) !== upstreamSha512) throw new Error("Official Pi 1.7.0 npm integrity mismatch");
  const temporary = mkdtempSync(join(tmpdir(), "brainpilot-pi-source-"));
  try {
    execFileSync("tar", ["-xzf", upstreamTarball, "-C", temporary], { stdio: "pipe" });
    const files = sourceFiles(join(temporary, "package"));
    const manifest = JSON.parse(files.get("package.json").bytes);
    if (manifest.name !== "@earendil-works/pi-coding-agent" || manifest.version !== "1.7.0") {
      throw new Error("Unexpected upstream Pi package identity");
    }
    // Pi 1.7.0 no longer publishes npm-shrinkwrap.json. The release pipeline
    // resolves and bundles the production tree from an isolated staging lock
    // (see UPSTREAM.md); this generated workspace deliberately carries no lock.
    manifest.name = "@brainpilot/pi-sdk";
    manifest.version = version;
    manifest.description = "BrainPilot's pinned Pi 1.7.0 SDK";
    // npm workspaces can otherwise float the pinned Pi siblings.
    for (const name of siblings) {
      const dependency = `@earendil-works/${name}`;
      if (manifest.dependencies[dependency] !== "1.7.0") throw new Error(`Unexpected upstream range for ${dependency}`);
      manifest.dependencies[dependency] = name === "pi-mcp" ? "1.8.0" : "1.7.0";
    }
    // Preserve the verified Pi code and fail closed if its upstream pins change.
    for (const [name, source, fixed] of [
      ["cross-spawn", "7.0.6", "7.1.2"],
      ["brace-expansion", "5.0.12", "5.1.6"],
      ["minimatch", "11.0.3", "11.0.31"],
      ["semver", "7.8.5", "7.8.6"],
    ]) {
      if (manifest.dependencies[name] !== source) throw new Error("Unexpected Pi dependency: " + name);
      manifest.dependencies[name] = fixed;
    }
    manifest.scripts = {
      build: "node ../../scripts/build-pi-sdk.mjs --check",
      prepack: "node ../../scripts/build-pi-sdk.mjs --check",
    };
    delete manifest.devDependencies;
    manifest.repository = {
      type: "git", url: "git+https://github.com/NeuroAIHub/BrainPilot.git", directory: "packages/pi-sdk",
    };
    manifest.publishConfig = { access: "public" };
    // Keep Pi 1.7.0's published bin, exports and files shape; only append the
    // extra files this workspace adds.
    manifest.files = [...manifest.files, ...bundledExtras];
    const license = readFileSync(join(output, "LICENSE"));
    if (hash("sha256", license) !== licenseSha256) throw new Error("BrainPilot Pi MIT license differs from pinned text");
    files.set("package.json", { bytes: formatJson(manifest), mode: 0o644 });
    for (const name of bundledExtras) {
      const absolute = join(output, name);
      if (!existsSync(absolute)) throw new Error(`Missing workspace packaging file: ${name}`);
      const bytes = readFileSync(absolute);
      if (name === "LICENSE" && !bytes.equals(license)) throw new Error("Unexpected LICENSE copy");
      files.set(name, { bytes, mode: 0o644 });
    }
    const excluded = excludeLockfiles(files);
    return { files: excluded.files, excludedLockfiles: excluded.excluded };
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function main() {
  const { files, excludedLockfiles } = build();
  const excluded = new Set(excludedLockfiles);
  for (const managedRoot of ["dist", "docs", "examples", "schemas"]) {
    const dir = join(output, managedRoot);
    if (!existsSync(dir)) continue;
    for (const name of sourceFiles(dir).keys()) {
      const relativeName = `${managedRoot}/${name}`;
      // A stale lockfile is expected in the generated tree only until the
      // deletion pass below removes it; check mode still reports it as drift.
      if (excluded.has(relativeName)) continue;
      if (!files.has(relativeName)) throw new Error(`Unexpected generated Pi file: ${relativeName}`);
    }
  }
  const check = process.argv.includes("--check");
  const protectedFiles = new Set(["package.json", "LICENSE"]);
  let changed = 0;
  for (const [name, { bytes, mode }] of files) {
    const target = join(output, name);
    if (existsSync(target) && readFileSync(target).equals(bytes)) continue;
    changed++;
    if (protectedFiles.has(name)) throw new Error(`Tracked Pi metadata differs from verified backport: ${name}`);
    if (!check) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes);
      chmodSync(target, mode);
    }
  }
  for (const name of excludedLockfiles) {
    const target = join(output, name);
    if (!existsSync(target)) continue;
    changed++;
    if (check) continue;
    rmSync(target);
  }
  if (check && changed) throw new Error(`Pi workspace differs from verified backport: ${changed} generated files`);
  console.log(`${output}: ${files.size} generated files, ${changed} changed`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
