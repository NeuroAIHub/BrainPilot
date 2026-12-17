import { describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, symlink, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PerUserDockerOrchestrator } from "../src/per-user-docker-orchestrator.js";

function fake(dataRoot?: string) {
  const start = vi.fn(async () => ({ baseUrl: "http://test.invalid" }));
  const factory = vi.fn(() => ({ ensureRuntime: start, stopRuntime: async () => {}, health: async () => true }));
  const orch = new PerUserDockerOrchestrator({ dataRoot, createOrchestrator: factory, portMin: 8100, portMax: 8100 });
  return { factory, start, orch };
}

describe("tenant-owned data root", () => {
  it("rejects missing, ambiguous or reserved explicit identifiers before allocating a slot", async () => {
    const { factory, orch } = fake();
    await expect(orch.ensureRuntime({})).rejects.toThrow();
    for (const userId of ["", ".", "a/b", "a b", "LOCAL", "__default__", "shared", "alice.", "long".repeat(40)]) {
      await expect(orch.ensureRuntime({ userId })).rejects.toThrow();
      await expect(orch.stopRuntime(userId)).rejects.toThrow();
      await expect(orch.healthOf(userId)).rejects.toThrow();
    }
    expect(factory).not.toHaveBeenCalled();
    await orch.ensureRuntime({ userId: "alice" });
    expect(orch.activeUsers).toEqual(["alice"]);
  });

  it("accepts a direct child but rejects substitutes and caller-selected mounts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bp-tenant-"));
    try {
      const dataRoot = join(dir, "users");
      await mkdir(dataRoot);
      await mkdir(join(dataRoot, "alice"));
      await symlink(join(dataRoot, "alice"), join(dataRoot, "alias"), "junction");
      await writeFile(join(dataRoot, "regular"), "fixture");
      const { factory, orch } = fake(dataRoot);
      await expect(orch.ensureRuntime({ userId: "alias" })).rejects.toThrow();
      await expect(orch.ensureRuntime({ userId: "regular" })).rejects.toThrow();
      await expect(orch.ensureRuntime({ userId: "alice", dataDir: dir })).rejects.toThrow();
      expect(factory).not.toHaveBeenCalled();
      await orch.ensureRuntime({ userId: "alice" });
      expect(factory).toHaveBeenCalledWith(expect.objectContaining({ dataDir: join(dataRoot, "alice"), hostPort: 8100 }));
      expect(orch.activeUsers).toEqual(["alice"]);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
