// Mirrors cli/paths.ts dataPaths(); inlined here to avoid a cli→backend-core import cycle.
import { join, resolve } from "node:path";

/**
 * Pi's config/credential dir for a BrainPilot data dir. Mirrors
 * `packages/runtime/src/pi-agent-dir.ts`; kept here so the runtime child's env
 * can be built without importing the runtime package. An explicit
 * `PI_CODING_AGENT_DIR` is handled by the caller and always wins.
 */
export function defaultPiAgentDir(dataDir: string): string {
  return join(resolve(dataDir), ".runtime", "pi-agent");
}

export interface RuntimeArtifactPaths {
  /** Where the runtime child's stdout/stderr is appended. */
  runtimeLog: string;
  /** Where the runtime child's pid is written. */
  runtimePid: string;
}

export function runtimeArtifactPaths(dataDir: string): RuntimeArtifactPaths {
  const runtimeDir = join(dataDir, ".runtime");
  return {
    runtimeLog: join(runtimeDir, "logs", "runtime.log"),
    runtimePid: join(runtimeDir, "runtime.pid"),
  };
}
