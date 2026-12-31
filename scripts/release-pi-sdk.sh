#!/usr/bin/env bash
#
# release-pi-sdk.sh -- build a publishable @brainpilot/pi-sdk tarball.
#
# This script is a dry run by default: it stages, resolves and audits a lock,
# materializes the production tree, packs the tarball and verifies it. It NEVER
# runs `npm publish`, `npm login`, creates a token, commits, tags or pushes.
#
# Usage:
#   scripts/release-pi-sdk.sh [options]
#
# Options:
#   --repo PATH       repository root (default: parent of this script)
#   --src PATH        package source (default: $REPO/packages/pi-sdk)
#   --work PATH       working directory (default: /tmp/pi-sdk-release)
#   --staging PATH    staging package copy (default: $WORK/staging)
#   --art PATH        evidence output (default: $WORK/artifacts)
#   --out PATH        tarball destination (default: $WORK/out)
#   --unpacked PATH   extracted tarball (default: $WORK/unpacked)
#   --keep-staging    keep an existing staging directory (do not rm -rf)
#   -h, --help        show this help
#
# Environment overrides: REPO, SRC, WORK, STAGING, ART, OUT, UNPACKED,
# npm_config_cache, EXPECT_UNDICI, EXPECT_BRACE, EXPECT_MINIMATCH,
# EXPECT_PROTOBUFJS, EXPECT_LOCK_NODES.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="${REPO:-$(cd "$SCRIPT_DIR/.." && pwd)}"
SRC="${SRC:-$REPO/packages/pi-sdk}"
WORK="${WORK:-/tmp/pi-sdk-release}"
STAGING_OVERRIDE="${STAGING:-}"
ART_OVERRIDE="${ART:-}"
OUT_OVERRIDE="${OUT:-}"
UNPACKED_OVERRIDE="${UNPACKED:-}"
KEEP_STAGING=0

export npm_config_cache="${npm_config_cache:-/tmp/piup-npm-cache}"
EXPECT_UNDICI="${EXPECT_UNDICI:-8.12.4}"
EXPECT_BRACE="${EXPECT_BRACE:-5.1.6}"
EXPECT_MINIMATCH="${EXPECT_MINIMATCH:-11.0.31}"
EXPECT_PROTOBUFJS="${EXPECT_PROTOBUFJS:-7.6.6}"
EXPECT_LOCK_NODES="${EXPECT_LOCK_NODES:-121}"
export EXPECT_UNDICI EXPECT_BRACE EXPECT_MINIMATCH EXPECT_PROTOBUFJS EXPECT_LOCK_NODES

die() { echo "ERROR: $*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }
now() { date +%s; }

# Guard the deliberately destructive staging/out/unpacked resets against a
# mistyped override. The script must never remove the repo, home, or work root.
assert_safe_path() {
  local target="$1"
  [ -n "$target" ] || die "refusing to use an empty path"
  case "$target" in
    /|"$HOME"|"$REPO"|"$SRC"|"$WORK") die "refusing to use unsafe path: $target" ;;
  esac
}

safe_rm() {
  assert_safe_path "$1"
  rm -rf -- "$1"
}

usage() {
  sed -n '3,25p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO="$2"; shift 2 ;;
    --src) SRC="$2"; shift 2 ;;
    --work) WORK="$2"; shift 2 ;;
    --staging) STAGING_OVERRIDE="$2"; shift 2 ;;
    --art) ART_OVERRIDE="$2"; shift 2 ;;
    --out) OUT_OVERRIDE="$2"; shift 2 ;;
    --unpacked) UNPACKED_OVERRIDE="$2"; shift 2 ;;
    --keep-staging) KEEP_STAGING=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --publish|--publish=*)
      die "this script never publishes; run the approved npm publish step separately" ;;
    *) die "unknown argument: $1 (use --help)" ;;
  esac
done

STAGING="${STAGING_OVERRIDE:-$WORK/staging}"
ART="${ART_OVERRIDE:-$WORK/artifacts}"
OUT="${OUT_OVERRIDE:-$WORK/out}"
UNPACKED="${UNPACKED_OVERRIDE:-$WORK/unpacked}"
LOGS="$ART/logs"

if [ "$STAGING" = "$ART" ] || [ "$STAGING" = "$OUT" ] || [ "$STAGING" = "$UNPACKED" ] \
  || [ "$ART" = "$OUT" ] || [ "$ART" = "$UNPACKED" ] || [ "$OUT" = "$UNPACKED" ]; then
  die "staging/art/out/unpacked must be distinct paths"
fi
assert_safe_path "$STAGING"
assert_safe_path "$ART"
assert_safe_path "$OUT"
assert_safe_path "$UNPACKED"

[ -f "$SRC/package.json" ] || die "source package not found: $SRC"
[ -f "$SRC/dist/index.js" ] || die "generated dist missing: $SRC/dist/index.js"
[ -f "$SRC/THIRD_PARTY_NOTICES.md" ] || die "THIRD_PARTY_NOTICES.md missing: $SRC/THIRD_PARTY_NOTICES.md"
[ -f "$REPO/scripts/build-pi-sdk.mjs" ] || die "build script missing: $REPO/scripts/build-pi-sdk.mjs"

node -e '
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 19)) {
  console.error(`Node >=22.19 required, found ${process.versions.node}`);
  process.exit(1);
}
'

mkdir -p "$ART" "$LOGS" "$WORK"

START=$(now)
echo "pi-sdk release dry run (NO PUBLISH)"
echo "repo:    $REPO"
echo "source:  $SRC"
echo "work:    $WORK"
echo "staging: $STAGING"
echo "art:     $ART"
echo "out:     $OUT"
echo "npm:     $(npm --version)  node: $(node --version)"
echo "cache:   $npm_config_cache"

step "0/8 verify the generated source tree"
( cd "$REPO" && node scripts/build-pi-sdk.mjs --check ) | tee "$LOGS/step0-build-check.log"

step "1/8 copy package to an isolated staging directory"
if [ "$KEEP_STAGING" = 1 ] && [ -d "$STAGING" ]; then
  echo "keeping existing staging: $STAGING"
else
  safe_rm "$STAGING"
  mkdir -p "$STAGING"
fi
rsync -a --exclude 'node_modules' --exclude '.git' "$SRC/" "$STAGING/"
( cd "$STAGING" && node -e '
const p = require("./package.json");
if (p.workspaces) throw new Error("staging package.json unexpectedly declares workspaces");
console.log(`${p.name}@${p.version}: ${Object.keys(p.dependencies || {}).length} direct dependencies`);
' )

step "2/8 resolve the staging lock outside the workspace"
( cd "$STAGING" && npm install --package-lock-only --ignore-scripts ) > "$LOGS/step2-lock.log" 2>&1
tail -n 3 "$LOGS/step2-lock.log"

step "3/8 audit the lock and gate key versions"
if ! ( cd "$STAGING" && npm audit --json ) > "$ART/staging-audit.json" 2> "$LOGS/step3-audit.err"; then
  echo "npm audit returned non-zero; parsing JSON for vulnerabilities" >&2
fi
ART="$ART" node - "$STAGING" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const root = process.argv[2];
const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
const keys = Object.keys(lock.packages).filter((k) => k.startsWith("node_modules/"));
const nameOf = (key) => {
  const parts = key.split("/");
  const i = parts.lastIndexOf("node_modules");
  const rest = parts.slice(i + 1);
  return rest[0].startsWith("@") ? rest.slice(0, 2).join("/") : rest[0];
};
const uniqueNames = new Set(keys.map(nameOf));
const want = {
  undici: process.env.EXPECT_UNDICI,
  "brace-expansion": process.env.EXPECT_BRACE,
  minimatch: process.env.EXPECT_MINIMATCH,
  "@isaacs/nonrecursive-glob-match": "1.1.14",
  ws: "8.23.4",
  "cross-spawn": "7.1.2",
  "@earendil-works/pi-mcp": "1.8.0",
  semver: "7.8.6",
  protobufjs: process.env.EXPECT_PROTOBUFJS,
};
const versions = {};
let bad = 0;
for (const key of keys) {
  const name = nameOf(key);
  if (["cross-spawn", "minimatch", "brace-expansion", "@isaacs/nonrecursive-glob-match", "ws", "semver", "@earendil-works/pi-mcp"].includes(name) &&
      lock.packages[key].version !== want[name]) {
    console.error(`unexpected nested version of ${name} at ${key}`);
    bad++;
  }
}
for (const [name, expected] of Object.entries(want)) {
  const entry = lock.packages["node_modules/" + name];
  const actual = entry && entry.version;
  versions[name] = actual;
  if (actual !== expected) { console.error(`${name}: got ${actual}, expected ${expected}`); bad++; }
}
const audit = JSON.parse(fs.readFileSync(path.join(process.env.ART, "staging-audit.json"), "utf8"));
const vulnerabilities = audit.metadata && audit.metadata.vulnerabilities;
if (!vulnerabilities) { console.error("npm audit JSON has no metadata.vulnerabilities"); bad++; }
else if (vulnerabilities.high || vulnerabilities.critical) {
  console.error(`audit has high=${vulnerabilities.high} critical=${vulnerabilities.critical}`);
  bad++;
}
if (lock.lockfileVersion !== 3) { console.error(`lockfileVersion ${lock.lockfileVersion}, expected 3`); bad++; }
if (keys.length !== Number(process.env.EXPECT_LOCK_NODES)) {
  console.error(`locked production nodes ${keys.length}, expected ${process.env.EXPECT_LOCK_NODES}`);
  bad++;
}
const summary = {
  lockfileVersion: lock.lockfileVersion,
  lockedNodes: keys.length,
  uniqueNames: uniqueNames.size,
  nestedCopies: keys.length - uniqueNames.size,
  versions,
  vulnerabilities,
};
fs.writeFileSync(path.join(process.env.ART, "lock-audit.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary));
if (bad) process.exit(1);
NODE

step "4/8 materialize the locked production tree"
( cd "$STAGING" && npm ci --omit=dev --ignore-scripts ) > "$LOGS/step4-ci.log" 2>&1
tail -n 3 "$LOGS/step4-ci.log"
( cd "$STAGING" && node -e '
const fs = require("node:fs");
const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
const expected = Object.keys(lock.packages).filter((k) => k.startsWith("node_modules/"));
const missing = expected.filter((k) => !fs.existsSync(k + "/package.json"));
console.log(`materialized ${expected.length - missing.length}/${expected.length} locked packages; missing ${missing.length}`);
if (missing.length) { console.error(missing.join("\n")); process.exit(1); }
' )
echo "node_modules: $(du -sh "$STAGING/node_modules" | cut -f1)"

step "5/8 verify THIRD_PARTY_NOTICES.md covers the locked tree"
STAGING="$STAGING" ART="$ART" node - <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const root = process.env.STAGING;
const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
const keys = Object.keys(lock.packages).filter((k) => k.startsWith("node_modules/"));
const notices = fs.readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf8");
const licenseFileRe = /^(licen[cs]e|copying|notice|unlicense)([.\-].*)?$/i;
const noLicense = new Set();
const missingNotices = [];
for (const key of keys) {
  const dir = path.join(root, key);
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  if (!notices.includes("`" + pkg.name + "@" + pkg.version + "`")) {
    missingNotices.push(`${pkg.name}@${pkg.version}`);
  }
  const hasLicense = fs.readdirSync(dir, { withFileTypes: true })
    .some((e) => e.isFile() && licenseFileRe.test(e.name));
  if (!hasLicense) noLicense.add(`${pkg.name}@${pkg.version}`);
}
const marked = new Set(
  notices.split("\n").map((line) => line.match(/^- `([^`]+)` †/)).filter(Boolean).map((m) => m[1]),
);
const markedNotNoLicense = [...marked].filter((entry) => !noLicense.has(entry));
const noLicenseNotMarked = [...noLicense].filter((entry) => !marked.has(entry));
const summary = {
  lockedPackages: keys.length,
  noticesEntries: missingNotices.length === 0,
  missingNotices,
  packagesWithoutLicenseFile: noLicense.size,
  markedWithoutLicenseFile: marked.size,
  markedNotNoLicense,
  noLicenseNotMarked,
};
fs.writeFileSync(path.join(process.env.ART, "notices-audit.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary));
if (missingNotices.length || markedNotNoLicense.length || noLicenseNotMarked.length) process.exit(1);
NODE

step "6/8 enable bundleDependencies in the staging manifest only"
( cd "$STAGING" && node -e '
const fs = require("node:fs");
const p = JSON.parse(fs.readFileSync("package.json", "utf8"));
p.bundleDependencies = true;
fs.writeFileSync("package.json", JSON.stringify(p, null, 2) + "\n");
console.log("bundleDependencies:", p.bundleDependencies);
' )

step "7/8 pack and assert tarball integrity"
safe_rm "$OUT"
safe_rm "$UNPACKED"
mkdir -p "$OUT"
( cd "$STAGING" && npm pack --ignore-scripts --json --pack-destination "$OUT" ) > "$ART/pack.json" 2> "$LOGS/step7-pack.err"
TGZ_NAME=$(ART="$ART" node -e 'const fs=require("node:fs");const j=JSON.parse(fs.readFileSync(process.env.ART+"/pack.json","utf8"));process.stdout.write(j[0].filename)')
TGZ="$OUT/$TGZ_NAME"
[ -f "$TGZ" ] || die "npm pack did not produce $TGZ"

tar -tzf "$TGZ" > "$ART/tar-filelist.txt"
node --input-type=module - "$REPO/scripts/build-pi-sdk.mjs" "$ART/tar-filelist.txt" <<'NODE'
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const [modulePath, listPath] = process.argv.slice(2);
const { assertNoLockfiles, findLockfiles } = await import(pathToFileURL(modulePath).href);
const entries = readFileSync(listPath, "utf8").split("\n").filter(Boolean);
assertNoLockfiles(entries, "pi-sdk tarball");
console.log(`lockfile entries in tarball: ${findLockfiles(entries).length}`);
NODE
if ! grep -qx 'package/THIRD_PARTY_NOTICES.md' "$ART/tar-filelist.txt"; then
  die "THIRD_PARTY_NOTICES.md is missing from the tarball"
fi
echo "THIRD_PARTY_NOTICES.md: present"

mkdir -p "$UNPACKED"
tar -xzf "$TGZ" -C "$UNPACKED"
STAGING="$STAGING" UNPACKED="$UNPACKED" ART="$ART" node - <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const lock = JSON.parse(fs.readFileSync(path.join(process.env.STAGING, "package-lock.json"), "utf8"));
const keys = Object.keys(lock.packages).filter((k) => k.startsWith("node_modules/"));
const missing = [];
const versionMismatches = [];
for (const key of keys) {
  const manifestPath = path.join(process.env.UNPACKED, "package", key, "package.json");
  if (!fs.existsSync(manifestPath)) { missing.push(key); continue; }
  const pkg = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (pkg.version !== lock.packages[key].version) {
    versionMismatches.push({ key, expected: lock.packages[key].version, actual: pkg.version });
  }
}
const summary = {
  lockedPackages: keys.length,
  present: keys.length - missing.length,
  missing,
  versionMismatches,
};
fs.writeFileSync(path.join(process.env.ART, "integrity.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(`locked packages: ${keys.length}; present: ${summary.present}; missing: ${missing.length}; version mismatches: ${versionMismatches.length}`);
if (missing.length || versionMismatches.length) {
  console.error(JSON.stringify(summary, null, 2));
  process.exit(1);
}
NODE

step "8/8 report sizes and write the summary"
SHA512=$(node -e 'const c=require("node:crypto"),f=require("node:fs");const b=f.readFileSync(process.argv[1]);process.stdout.write(c.createHash("sha512").update(b).digest("hex"))' "$TGZ")
UNPACKED_KIB=$(du -sk "$UNPACKED" | cut -f1)
UNPACKED_HUMAN=$(du -sh "$UNPACKED" | cut -f1)
TGZ_BYTES=$(wc -c < "$TGZ" | tr -d ' ')
TAR_ENTRIES=$(wc -l < "$ART/tar-filelist.txt" | tr -d ' ')
ELAPSED=$(( $(now) - START ))
ART="$ART" OUT="$OUT" TGZ="$TGZ" TGZ_BYTES="$TGZ_BYTES" SHA512="$SHA512" \
  UNPACKED_KIB="$UNPACKED_KIB" UNPACKED_HUMAN="$UNPACKED_HUMAN" TAR_ENTRIES="$TAR_ENTRIES" \
  ELAPSED="$ELAPSED" node - <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const art = process.env.ART;
const pack = JSON.parse(fs.readFileSync(path.join(art, "pack.json"), "utf8"))[0];
const integrity = JSON.parse(fs.readFileSync(path.join(art, "integrity.json"), "utf8"));
const lock = JSON.parse(fs.readFileSync(path.join(art, "lock-audit.json"), "utf8"));
const notices = JSON.parse(fs.readFileSync(path.join(art, "notices-audit.json"), "utf8"));
const summary = {
  dryRun: true,
  published: false,
  tarball: process.env.TGZ,
  filename: pack.filename,
  compressedBytes: Number(process.env.TGZ_BYTES),
  compressedMiB: Number((Number(process.env.TGZ_BYTES) / 1048576).toFixed(2)),
  npmUnpackedBytes: pack.unpackedSize,
  npmUnpackedMiB: Number((pack.unpackedSize / 1048576).toFixed(2)),
  extractedKiB: Number(process.env.UNPACKED_KIB),
  extractedHuman: process.env.UNPACKED_HUMAN,
  tarEntries: Number(process.env.TAR_ENTRIES),
  integrity: pack.integrity,
  sha512: process.env.SHA512,
  lockedPackages: integrity.lockedPackages,
  presentPackages: integrity.present,
  missingPackages: integrity.missing.length,
  versionMismatches: integrity.versionMismatches.length,
  lockfileEntriesInTarball: 0,
  thirdPartyNoticesInTarball: true,
  thirdPartyNoticesPackages: notices.lockedPackages,
  packagesWithoutLicenseFile: notices.packagesWithoutLicenseFile,
  lockedUniqueNames: lock.uniqueNames,
  auditVulnerabilities: lock.vulnerabilities,
  elapsedSeconds: Number(process.env.ELAPSED),
};
fs.writeFileSync(path.join(art, "release-summary.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
NODE

echo ""
echo "DRY RUN complete: $TGZ"
echo "evidence: $ART"
echo "No publish, login, commit, tag or push was performed."
