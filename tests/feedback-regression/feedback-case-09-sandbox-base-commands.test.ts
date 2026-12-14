/**
 * Feedback case 09 — the sandbox base image must provide the commands agents
 * and recipes rely on: python, pip, xxd, rg.
 *
 * This is a static assertion over the image definition; no Docker is run.
 * `python3`, `python3-pip`, `ripgrep` (rg) and now `python-is-python3` (python
 * alias) + `xxd` are installed in the cpu/gpu shared python baseline. The gpu
 * stage starts from an older published base, so it must also install the two
 * new commands in its own business layer.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function read(name: string): string {
  return readFileSync(new URL(`../../docker/sandbox/${name}`, import.meta.url), "utf8");
}

const dockerfile = read("Dockerfile");
const pythonBase = read("_python-base.sh");
const gpuBase = read("Dockerfile.gpu-base");
const extraDeps = read("extra-deps.sh");
const extraGpuDeps = read("extra-deps.gpu-libs.sh");
const imageDefinition = [dockerfile, pythonBase, gpuBase, extraDeps, extraGpuDeps].join("\n");

describe("feedback-case-09 sandbox base commands", () => {
  it("installs ripgrep (rg) and pip in the shared python baseline", () => {
    expect(pythonBase).toMatch(/ripgrep/);
    expect(pythonBase).toMatch(/rg --version/);
    expect(pythonBase).toMatch(/python3-pip/);
    // The GPU base reuses the same baseline script, so it inherits both.
    expect(gpuBase).toContain("_python-base.sh");
  });

  it("provides a `python` command (alias to python3)", () => {
    expect(imageDefinition).toMatch(
      /(python-is-python3|ln\s+-s[^\n]*python3[^\n]*\/usr\/bin\/python\b|update-alternatives[^\n]*\bpython\b)/,
    );
  });

  it("provides the `xxd` command", () => {
    expect(imageDefinition).toMatch(/\bxxd\b/);
  });

  it("installs python-is-python3 and xxd in the thin gpu business layer", () => {
    // Isolate the gpu stage: it FROM the already-published GPU base, which does
    // not contain the two commands; the shared python baseline is not its parent.
    const gpuStart = dockerfile.indexOf(" AS gpu");
    expect(gpuStart).toBeGreaterThanOrEqual(0);
    const gpuStage = dockerfile
      .slice(gpuStart)
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    const aptInstall = gpuStage.match(/apt-get install[^\n]*/)?.[0] ?? "";
    expect(aptInstall).toMatch(/\bpython-is-python3\b/);
    expect(aptInstall).toMatch(/\bxxd\b/);
    expect(gpuStage).toMatch(/python --version/);
    expect(gpuStage).toMatch(/xxd -v/);
  });
});
