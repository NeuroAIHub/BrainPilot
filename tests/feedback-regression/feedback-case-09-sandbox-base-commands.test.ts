/**
 * Feedback case 09 — the sandbox base image must provide the commands agents
 * and recipes rely on: python, pip, xxd, rg.
 *
 * This is a static assertion over the image definition; no Docker is run.
 * Current behavior: `python3`, `python3-pip`, `ripgrep` (rg) are installed, but
 * there is no `python` alias and `xxd` is never installed (it lives in
 * vim-common / xxd on Debian). Those two are recorded as `it.fails`.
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

  it.fails("provides a `python` command (alias to python3)", () => {
    expect(imageDefinition).toMatch(
      /(python-is-python3|ln\s+-s[^\n]*python3[^\n]*\/usr\/bin\/python\b|update-alternatives[^\n]*\bpython\b)/,
    );
  });

  it.fails("provides the `xxd` command", () => {
    expect(imageDefinition).toMatch(/\bxxd\b/);
  });
});
