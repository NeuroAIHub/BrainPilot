import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { isManagedId } from "@brainpilot/protocol";
import { SessionManager } from "../session-manager.js";
import { createServer } from "../server.js";
import { mockAgentFactory } from "../agent-factory.js";

const encode = (s: string) => Buffer.from(s).toString("base64");

describe("managed identifiers", () => {
  it.each(["local", "alice", "research_1", "case-00", "v1.2", "01234567-89ab-cdef-0123-456789abcdef"])(
    "retains ordinary identifiers (%s)", (id) => expect(isManagedId(id)).toBe(true),
  );

  it.each(["", ".", "..", ".hidden", "tail.", "two..dots", "a/b", "a\\b", "a:b", "a%20", "a\n", "a ",
    "CON", "aux.note", "lPt1", "COM2.txt", "NUL", "x".repeat(129)])(
    "rejects nonportable or ambiguous segments (%#)", (id) => expect(isManagedId(id)).toBe(false),
  );

  it("accepts only strings within the caller's limit", () => {
    expect(isManagedId(null)).toBe(false);
    expect(isManagedId("user", 3)).toBe(false);
    expect(isManagedId("user", 4)).toBe(true);
  });
});

describe("session storage boundaries", () => {
  let root: string;
  let shared: string;
  let manager: SessionManager;
  let workspace: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "bp-managed-"));
    workspace = join(root, "workspaces", "case-1");
    shared = join(root, "fixtures");
    await mkdir(shared);
    await writeFile(join(shared, "sample.txt"), "example");
    manager = new SessionManager({ dataRoot: root, sharedDir: shared, persist: true, agentFactory: mockAgentFactory });
  });
  afterEach(async () => {
    manager.shutdown();
    await rm(root, { recursive: true, force: true });
  });

  it("validates the create body and all session routes before session lookup, including SSE", async () => {
    const { app } = createServer({ manager, dataRoot: root });
    const bad = "invalid id";
    const created = await app.request("/sessions", { method: "POST", body: JSON.stringify({ id: bad }) });
    expect(created.status).toBe(400);
    for (const path of ["/sessions/bad%20id", "/sessions/bad%20id/state", "/sessions/bad%20id/files", "/sse/bad%20id"]) {
      const res = await app.request(path);
      expect(res.status).toBe(400);
      expect(await res.text()).not.toContain(root);
    }
    await expect(manager.createSession({ id: bad })).rejects.toThrow("invalid session id");
    await expect(manager.listSessionFiles(bad, "/data")).rejects.toThrow("invalid session id");
    await expect(manager.readEventHistory(bad)).rejects.toThrow("invalid session id");
    expect(await readdir(root)).not.toContain(".bp");
  });

  it("retains local attachment staging, uncreated IDs, shared read-only and cross-session library access", async () => {
    await manager.writeSessionFile("local", "/attachments/figure.txt", encode("image"));
    await manager.createSession({ id: "case-1" });
    expect((await manager.readSessionFile("case-1", "/attachments/figure.txt")).content).toBe("image");
    await manager.writeSessionFileStream("unknown", "/data/a.csv", Readable.from(["abc"]));
    expect((await manager.readSessionFileRange("case-1", "/data/a.csv", 1, 2)).buffer.toString()).toBe("bc");
    expect((await manager.readSessionFile("unknown", "/shared/sample.txt")).content).toBe("example");
    await expect(manager.deleteSessionFile("case-1", "/shared/sample.txt")).rejects.toThrow(/read-only/);
    await expect(manager.writeSessionFile("unknown", "/shared/new.txt", encode("x"))).rejects.toThrow(/read-only/);
  });

  it("does not allow root mutations through aliases, while ordinary folder deletion still works", async () => {
    await manager.writeSessionFile("case-1", "reports/sub/test.txt", encode("ok"));
    await manager.writeSessionFile("case-1", "/attachments/p.txt", encode("ok"));
    for (const path of ["", ".", "/workspace", "/workspace/reports/..", "/attachments", ".attachments", "/data"]) {
      await expect(manager.deleteSessionFile("case-1", path)).rejects.toThrow(/root/);
      await expect(manager.writeSessionFile("case-1", path, encode("other"))).rejects.toThrow(/root/);
    }
    expect(await manager.deleteSessionFile("case-1", "reports")).toBe(true);
    expect((await manager.readSessionFile("case-1", "/attachments/p.txt")).content).toBe("ok");
  });

  it("rejects linked directories across logical roots and never creates a child beneath one", async () => {
    await manager.ensurePersistentLayout();
    for (const [name, base] of [["/workspace", workspace], ["/attachments", join(workspace, ".attachments")],
      ["/data", join(root, "data")], ["/shared", shared]] as const) {
      await mkdir(base, { recursive: true });
      const other = join(root, "outside");
      await mkdir(other, { recursive: true });
      await symlink(other, join(base, "link"), "junction");
      await expect(manager.listSessionFiles("case-1", name + "/link")).rejects.toThrow(/unsafe/);
      await expect(manager.writeSessionFile("case-1", name + "/link/new/entry.txt", encode("test"))).rejects.toThrow();
      await expect(manager.writeSessionFileStream("case-1", name + "/link/new/entry.txt", Readable.from(["test"]))).rejects.toThrow();
      await expect(manager.deleteSessionFile("case-1", name + "/link/new")).rejects.toThrow();
      expect(await readdir(other)).toEqual([]);
    }
  });

  it.skipIf(process.platform === "win32")("lists link metadata without opening the target or following broken links", async () => {
    await mkdir(workspace, { recursive: true });
    await symlink(join(shared, "sample.txt"), join(workspace, "pointer"));
    await symlink(join(shared, "unused"), join(workspace, "broken"));
    const list = await manager.listSessionFiles("case-1");
    expect(list.map((v) => v.type)).toEqual(["symlink", "symlink"]);
    for (const file of ["pointer", "broken"]) {
      await expect(manager.readSessionFile("case-1", file)).rejects.toThrow(/unsafe/);
      await expect(manager.readSessionFileRaw("case-1", file)).rejects.toThrow(/unsafe/);
      await expect(manager.readSessionFileRange("case-1", file, 0)).rejects.toThrow(/unsafe/);
      await expect(manager.writeSessionFile("case-1", file, encode("ignored"))).rejects.toThrow(/unsafe/);
      await expect(manager.deleteSessionFile("case-1", file)).rejects.toThrow(/unsafe/);
    }
    expect(await readFile(join(shared, "sample.txt"), "utf8")).toBe("example");
    expect(await readdir(shared)).toEqual(["sample.txt"]);
  });

  it("rejects linked session directories and skips invalid metadata without remapping session IDs", async () => {
    await mkdir(join(root, ".bp", "other"), { recursive: true });
    await writeFile(join(root, ".bp", "other", "meta.json"), JSON.stringify({ id: "wrong" }));
    await symlink(shared, join(root, ".bp", "stub"), "junction");
    await expect(manager.readEventHistory("stub")).rejects.toThrow(/unsafe/);
    await expect(manager.createSession({ id: "stub" })).rejects.toThrow(/unsafe/);
    expect(await manager.restoreFromDisk()).toEqual([]);
    expect(await manager.listSessions()).toEqual([]);
    await mkdir(join(root, "workspaces"), { recursive: true });
    await symlink(shared, workspace, "junction");
    await expect(manager.listSessionFiles("case-1")).rejects.toThrow(/unsafe/);
    await expect(manager.createSession({ id: "case-1" })).rejects.toThrow(/unsafe/);
    expect(await readdir(shared)).toEqual(["sample.txt"]);
  });

  it("rejects linked library roots before migration and keeps the target unchanged", async () => {
    await symlink(shared, join(root, "data"), "junction");
    await expect(manager.listSessionFiles("case-1", "/data")).rejects.toThrow(/unsafe/);
    expect(await readdir(shared)).toEqual(["sample.txt"]);
  });

  it("preserves the complete prior file if an upload is rejected", async () => {
    await manager.writeSessionFile("case-1", "report.txt", encode("before"));
    await expect(manager.writeSessionFileStream("case-1", "report.txt", Readable.from(["ab", "cd"]), 3)).rejects.toThrow(/too large/);
    expect(await readFile(join(workspace, "report.txt"), "utf8")).toBe("before");
    expect(await readdir(workspace)).toEqual(["report.txt"]);
    await manager.writeSessionFileStream("case-1", "report.txt", Readable.from(["ab", "cd"]));
    expect(await readFile(join(workspace, "report.txt"), "utf8")).toBe("abcd");
  });
});
