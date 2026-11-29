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
    // Pi 1.7.0 no longer publishes npm-shrinkwrap.json. Its transitive
    // dependency locking is intentionally not reproduced here.
    manifest.name = "@brainpilot/pi-sdk";
    manifest.version = version;
    manifest.description = "BrainPilot's pinned Pi 1.7.0 SDK";
    // npm workspaces can otherwise float the pinned Pi siblings.
    for (const name of siblings) {
      const dependency = `@earendil-works/${name}`;
      if (manifest.dependencies[dependency] !== "1.7.0") throw new Error(`Unexpected upstream range for ${dependency}`);
      manifest.dependencies[dependency] = "1.7.0";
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
    manifest.files = [...manifest.files, "LICENSE", "UPSTREAM.md"];
    const license = readFileSync(join(output, "LICENSE"));
    if (hash("sha256", license) !== licenseSha256) throw new Error("BrainPilot Pi MIT license differs from pinned text");
    files.set("package.json", { bytes: formatJson(manifest), mode: 0o644 });
    files.set("LICENSE", { bytes: license, mode: 0o644 });
    return files;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

const files = build();
for (const managedRoot of ["dist", "docs", "examples", "schemas"]) {
  const dir = join(output, managedRoot);
  if (!existsSync(dir)) continue;
  for (const name of sourceFiles(dir).keys()) {
    if (!files.has(`${managedRoot}/${name}`)) throw new Error(`Unexpected generated Pi file: ${managedRoot}/${name}`);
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
if (check && changed) throw new Error(`Pi workspace differs from verified backport: ${changed} generated files`);
console.log(`${output}: ${files.size} generated files, ${changed} changed`);
