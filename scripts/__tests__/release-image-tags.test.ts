/**
 * Release image tag tests — static/stubbed checks that the build and push
 * scripts keep their default `latest` + version behaviour and only stamp the
 * version tag when `--no-latest` (or `RELEASE_TAG_LATEST=0`) is used.
 *
 * No Docker daemon is touched: a fake `docker` on PATH records argv, and a fake
 * `sudo` drops the leading env assignment (`DOCKER_BUILDKIT=0`) before exec.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const scriptsDir = join(repoRoot, "scripts");
const VERSION = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).version;

let tmpDir = "";
let binDir = "";
let dockerLog = "";
let baseEnv: NodeJS.ProcessEnv = {};

function writeStub(name: string, body: string): void {
  const path = join(binDir, name);
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

beforeAll(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "bp-release-tags-"));
  binDir = join(tmpDir, "bin");
  dockerLog = join(tmpDir, "docker.log");
  mkdirSync(binDir);

  writeStub(
    "docker",
    `#!/usr/bin/env bash
{ printf 'CALL'; for a in "$@"; do printf '\\t%s' "$a"; done; printf '\\n'; } >> "\${DOCKER_STUB_LOG:?}"
# Keep the GPU-base preflight happy without a daemon.
exit 0
`,
  );
  writeStub(
    "sudo",
    `#!/usr/bin/env bash
# Drop the inline env assignment(s) sudo accepts before the command name,
# then run the command with this test's PATH so the docker stub wins.
while [ $# -gt 0 ]; do
  case "$1" in
    [A-Za-z_][A-Za-z0-9_]*=*) shift ;;
    *) break ;;
  esac
done
exec "$@"
`,
  );

  baseEnv = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}`, DOCKER_STUB_LOG: dockerLog };
  delete baseEnv.RELEASE_TAG_LATEST;
});

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

function runScript(
  script: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
): { calls: string[][]; stdout: string; stderr: string } {
  rmSync(dockerLog, { force: true });
  const result = spawnSync("bash", [join(scriptsDir, script), ...args], {
    cwd: repoRoot,
    env: { ...baseEnv, ...env },
    encoding: "utf8",
  });
  expect(result.status, result.stderr).toBe(0);
  const calls = existsSync(dockerLog)
    ? readFileSync(dockerLog, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\t").slice(1))
    : [];
  return { calls, stdout: result.stdout, stderr: result.stderr };
}

function buildTags(calls: string[][]): string[] {
  const build = calls.find((call) => call[0] === "build");
  expect(build, "expected a docker build call").toBeDefined();
  const tags: string[] = [];
  for (let i = 0; i < build!.length; i += 1) {
    if (build![i] === "-t") tags.push(build![i + 1]);
  }
  return tags;
}

function pushedRefs(calls: string[][]): string[] {
  return calls.filter((call) => call[0] === "push").map((call) => call[1]);
}

describe("release-build.sh tag selection", () => {
  it("stamps latest and the version by default", () => {
    const { calls } = runScript("release-build.sh", ["main"]);
    expect(buildTags(calls)).toEqual([`brainpilot-main:latest`, `brainpilot-main:${VERSION}`]);
  });

  it("stamps only the version with --no-latest", () => {
    const { calls } = runScript("release-build.sh", ["main", "--no-latest"]);
    expect(buildTags(calls)).toEqual([`brainpilot-main:${VERSION}`]);
  });

  it("stamps only the version with RELEASE_TAG_LATEST=0", () => {
    const { calls } = runScript("release-build.sh", ["main"], { RELEASE_TAG_LATEST: "0" });
    expect(buildTags(calls)).toEqual([`brainpilot-main:${VERSION}`]);
  });

  it("keeps the GPU build path and its target while skipping latest", () => {
    const { calls } = runScript("release-build.sh", ["sandbox-gpu", "--no-latest"]);
    const build = calls.find((call) => call[0] === "build");
    expect(build).toBeDefined();
    expect(build).toContain("gpu");
    expect(buildTags(calls)).toEqual([`brainpilot-sandbox-gpu:${VERSION}`]);
  });
});

describe("release-push.sh tag selection", () => {
  it("pushes the version and latest by default", () => {
    const { calls } = runScript("release-push.sh", ["--image", "main", "--registry", "ghcr"]);
    expect(pushedRefs(calls)).toEqual([
      `ghcr.io/neuroaihub/brainpilot-main:${VERSION}`,
      "ghcr.io/neuroaihub/brainpilot-main:latest",
    ]);
  });

  it("pushes only the version with --no-latest", () => {
    const { calls } = runScript("release-push.sh", [
      "--image",
      "main",
      "--registry",
      "ghcr",
      "--no-latest",
    ]);
    expect(pushedRefs(calls)).toEqual([`ghcr.io/neuroaihub/brainpilot-main:${VERSION}`]);
  });

  it("pushes only the version with RELEASE_TAG_LATEST=0", () => {
    const { calls } = runScript(
      "release-push.sh",
      ["--image", "main", "--registry", "ghcr"],
      { RELEASE_TAG_LATEST: "0" },
    );
    expect(pushedRefs(calls)).toEqual([`ghcr.io/neuroaihub/brainpilot-main:${VERSION}`]);
  });
});

describe("release script syntax", () => {
  it.each(["release-build.sh", "release-push.sh"])("bash -n %s", (script) => {
    const result = spawnSync("bash", ["-n", join(scriptsDir, script)], { encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
  });
});

