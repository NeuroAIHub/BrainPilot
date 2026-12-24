import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { installPlugin, listMarketplace } from "../src/plugins.js";
import { isBrainPilotVersionCompatible } from "@brainpilot/plugin-sdk";

it.each([
  ["org.brainpilot.monitor", "0.2.0", "0.2.1"],
  ["org.brainpilot.nifti-viewer", "0.1.1", "0.1.2"],
  ["external.superpowers", "6.2.1-bp.1", "6.2.1-bp.2"],
  ["org.brainpilot.playwright-mcp", "0.0.79-bp.1", "0.0.79-bp.2"],
])("keeps the 0.3 release of %s intact and selects the compatible version", async (id, previous, current) => {
  const root = await mkdtemp(join(tmpdir(), "bp-plugin-compat-"));
  try {
    const entry = (await listMarketplace(root)).find(x => x.manifest.id === id);
    const old = entry?.releases?.find(r => r.version === previous);
    expect(old?.manifest.engines?.brainpilot).toBe(">=0.3.0 <0.4.0");
    expect(isBrainPilotVersionCompatible(old?.manifest.engines?.brainpilot, "0.3.3")).toBe(true);
    expect(entry?.latestCompatibleVersion).toBe(current);
    await expect(installPlugin(root, id, previous)).rejects.toThrow(/Requires BrainPilot/);
    const installed = await installPlugin(root, id);
    expect(installed?.activeVersion).toBe(current);
    expect(installed?.enabled).toBe(false);
    expect(installed?.compatibility?.compatible).toBe(true);
    expect(isBrainPilotVersionCompatible(installed?.manifest.engines?.brainpilot, "0.5.0")).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
