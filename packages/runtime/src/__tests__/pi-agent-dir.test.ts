import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PI_AGENT_DIR_NOT_WRITABLE,
  PiAgentDirNotWritableError,
  applyDefaultPiAgentDir,
  assertPiAgentDirWritable,
  defaultPiAgentDir,
  enforcePiCredentialModes,
} from "../pi-agent-dir.js";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bp-pi-agent-dir-"));
});

afterEach(() => {
  // Restore write permission on any deliberately-locked fixture before removal.
  try {
    chmodSync(join(root, "locked"), 0o700);
  } catch {
    /* fixture did not exist */
  }
  rmSync(root, { recursive: true, force: true });
});

describe("Pi agent dir resolution", () => {
  it("defaults to <dataDir>/.runtime/pi-agent", () => {
    expect(defaultPiAgentDir("/tmp/bp-data")).toBe("/tmp/bp-data/.runtime/pi-agent");
  });

  it("sets the env default only when the user has not set one", () => {
    const env: Record<string, string | undefined> = {};
    expect(applyDefaultPiAgentDir("/tmp/bp-data", env)).toBe("/tmp/bp-data/.runtime/pi-agent");
    expect(env.PI_CODING_AGENT_DIR).toBe("/tmp/bp-data/.runtime/pi-agent");
  });

  it("respects an explicit env value", () => {
    const env = { PI_CODING_AGENT_DIR: "/custom/agent" };
    expect(applyDefaultPiAgentDir("/tmp/bp-data", env)).toBe("/custom/agent");
    expect(env.PI_CODING_AGENT_DIR).toBe("/custom/agent");
  });
});

describe("Pi agent dir permissions and failures", () => {
  it("creates a missing dir with mode 0700", () => {
    const agentDir = join(root, "nested", "pi-agent");
    assertPiAgentDirWritable(agentDir);
    expect(statSync(agentDir).mode & 0o777).toBe(0o700);
  });

  it("throws the typed code when the dir cannot be written", () => {
    const agentDir = join(root, "locked");
    mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    chmodSync(agentDir, 0o500);

    let thrown: unknown;
    try {
      assertPiAgentDirWritable(agentDir);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(PiAgentDirNotWritableError);
    expect((thrown as PiAgentDirNotWritableError).code).toBe(PI_AGENT_DIR_NOT_WRITABLE);
    expect((thrown as PiAgentDirNotWritableError).path).toBe(agentDir);
    expect((thrown as Error).message).not.toContain("sk-do-not-leak");
  });

  it("tightens existing auth*.json files to 0600 without touching other files", () => {
    const agentDir = join(root, "agent");
    mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    const auth = join(agentDir, "auth-p.json");
    const other = join(agentDir, "settings.json");
    writeFileSync(auth, "{}", { mode: 0o644 });
    writeFileSync(other, "{}", { mode: 0o644 });
    chmodSync(auth, 0o644);
    chmodSync(other, 0o644);

    enforcePiCredentialModes(agentDir);

    expect(statSync(auth).mode & 0o777).toBe(0o600);
    expect(statSync(other).mode & 0o777).toBe(0o644);
  });
});
