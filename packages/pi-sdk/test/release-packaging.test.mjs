/**
 * Release-packaging invariants for @brainpilot/pi-sdk.
 *
 * These tests intentionally live outside the generated dist/ tree: they guard
 * the checked-in packaging metadata (THIRD_PARTY_NOTICES.md and the files list)
 * and the lockfile exclusion policy, not the upstream Pi code.
 *
 * Run with: node --test packages/pi-sdk/test/release-packaging.test.mjs
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(packageRoot, "../..");
const buildScript = join(repoRoot, "scripts/build-pi-sdk.mjs");

const LOCKFILE_NAMES = new Set(["package-lock.json", "npm-shrinkwrap.json"]);
const NO_LICENSE_PACKAGES = [
  "@aws-sdk/credential-provider-http",
  "@aws-sdk/credential-provider-login",
  "@aws-sdk/nested-clients",
  "@earendil-works/pi-agent-core",
  "@earendil-works/pi-ai",
  "@earendil-works/pi-codemode",
  "@earendil-works/pi-mcp",
  "@earendil-works/pi-schema",
  "@earendil-works/pi-telemetry",
  "@earendil-works/pi-tui",
  "data-uri-to-buffer",
  "proxy-agent-negotiate",
  "standardwebhooks",
];

async function loadBuildModule() {
  return import(pathToFileURL(buildScript).href);
}

function walk(dir, skip, found = []) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(item.name)) continue;
    const absolute = join(dir, item.name);
    if (item.isDirectory()) walk(absolute, skip, found);
    else if (item.isFile()) found.push(absolute);
  }
  return found;
}

test("build file policy strips every package-lock.json / npm-shrinkwrap.json", async () => {
  const { excludeLockfiles } = await loadBuildModule();
  assert.equal(typeof excludeLockfiles, "function", "excludeLockfiles must be exported");
  const files = new Map([
    ["dist/index.js", { bytes: Buffer.from("x") }],
    ["examples/extensions/a/package-lock.json", { bytes: Buffer.from("{}") }],
    ["examples/extensions/b/npm-shrinkwrap.json", { bytes: Buffer.from("{}") }],
    ["examples/extensions/c/package.json", { bytes: Buffer.from("{}") }],
  ]);
  const { files: kept, excluded } = excludeLockfiles(files);
  assert.deepEqual([...kept.keys()].sort(), ["dist/index.js", "examples/extensions/c/package.json"]);
  assert.deepEqual(excluded.sort(), [
    "examples/extensions/a/package-lock.json",
    "examples/extensions/b/npm-shrinkwrap.json",
  ]);
});

test("post-pack assertion fails on any lockfile entry and passes on a clean tarball", async () => {
  const { assertNoLockfiles } = await loadBuildModule();
  assert.equal(typeof assertNoLockfiles, "function", "assertNoLockfiles must be exported");
  assert.throws(
    () => assertNoLockfiles(["package/dist/index.js", "package/examples/x/package-lock.json"]),
    /lockfile/i,
  );
  assert.throws(
    () => assertNoLockfiles(["package/examples/y/npm-shrinkwrap.json"]),
    /lockfile/i,
  );
  assert.doesNotThrow(() => assertNoLockfiles(["package/dist/index.js", "package/THIRD_PARTY_NOTICES.md"]));
});

test("generated package tree contains no lockfile artifacts", () => {
  const skip = new Set(["node_modules", "vendor", "test", ".git"]);
  const locks = walk(packageRoot, skip).filter((file) => LOCKFILE_NAMES.has(file.split("/").pop()));
  assert.deepEqual(locks, [], `unexpected lockfiles: ${locks.join(", ")}`);
});

test("THIRD_PARTY_NOTICES.md inventories the 122-package tree by license", () => {
  const noticesPath = join(packageRoot, "THIRD_PARTY_NOTICES.md");
  assert.ok(existsSync(noticesPath), "THIRD_PARTY_NOTICES.md must exist");
  const notices = readFileSync(noticesPath, "utf8");

  assert.match(notices, /122 package instances \/ 116 unique package names/);
  assert.match(notices, /## MIT \(59\)/);
  assert.match(notices, /## Apache-2\.0 \(38\)/);
  assert.match(notices, /## BSD-3-Clause \(13\)/);
  assert.match(notices, /## ISC \(6\)/);
  assert.match(notices, /## BlueOak-1\.0\.0 \(4\)/);
  assert.match(notices, /## Unlicense \(1\)/);
  assert.match(notices, /## 0BSD \(1\)/);

  // Every package that ships no license file is marked in its group listing and
  // appears in the authoritative-repository table.
  const marked = notices.split("\n").filter((line) => /^- `[^`]+` †/.test(line));
  assert.equal(marked.length, NO_LICENSE_PACKAGES.length);
  for (const name of NO_LICENSE_PACKAGES) {
    assert.ok(marked.some((line) => line.includes(`\`${name}@`)), `${name} must be marked †`);
    assert.ok(notices.includes(`| \`${name}\` |`), `${name} must be in the no-license table`);
  }
  assert.match(notices, /their own repository declaration governs/);
});

test("package manifest ships THIRD_PARTY_NOTICES.md in the tarball", () => {
  const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
  assert.ok(
    manifest.files.includes("THIRD_PARTY_NOTICES.md"),
    `files must include THIRD_PARTY_NOTICES.md; got ${JSON.stringify(manifest.files)}`,
  );
});
