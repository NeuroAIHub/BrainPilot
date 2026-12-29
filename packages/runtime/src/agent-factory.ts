/**
 * Agent session factories.
 *
 *  - `mockAgentFactory`: deterministic, no API. Used when BP_MOCK=1.
 *  - `realAgentFactory`: wraps the vendored Pi SDK's AgentSession.
 *
 * `selectFactory()` picks based on env (BP_MOCK).
 *
 * Real factory notes (confirmed against installed Pi SDK v0.79):
 *   - `createAgentSession({ cwd, tools, customTools, sessionManager, ... })`
 *     returns `{ session }`.
 *   - `session.subscribe(cb)` streams `AgentSessionEvent`s; `session.prompt()`,
 *     `session.abort()`, `session.dispose()`.
 *   - `SystemTool` is adapted to Pi's `defineTool` (params is a plain JSON
 *     schema, which `defineTool` accepts — verified empirically).
 */
import { readFile, readdir, stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import type { AgentSessionFactory, IAgentSession, PiAgentEvent, PromptOptions, QueueAdmission, QueueDelivery, SystemTool } from "./types.js";
import { MockAgentSession } from "./mock-agent.js";
import {
  resolveCompactionSettings,
  resolveGatewayModel,
  resolveSessionModel,
  type PiProviderSdk,
} from "./pi-provider.js";
import { independentReviewOrder } from "./extensions/independent-review-order.js";
import { makeTraceReminderExt } from "./extensions/trace-reminder.js";
import { methodReferenceExtensions } from "./extensions/method-reference.js";
import { makeAgentStatusExt } from "./extensions/agent-status.js";
import { makeTaskContextExt } from "./extensions/task-context.js";
import { makeRouterSkillGuardExt } from "./extensions/router-skill-guard.js";
import { makeManagedPathGuardExt } from "./extensions/managed-path-guard.js";
import { makeOpenAiToolSchemaCompatExt } from "./extensions/openai-tool-schema-compat.js";
import { makeMcpHistoryExt, needsMcpHistoryProjection } from "./mcp-tool-names.js";
import { makeAzureResponsesStatelessExt } from "./extensions/azure-responses-stateless.js";
import { makePrincipalWorkflowGuardExt } from "./extensions/principal-workflow-guard.js";
import { makeCompatHooksExt } from "./compat-hooks.js";
import { installContextCompactionGuard } from "./context-compaction.js";
import {
  installBrainPilotRetryClassifier,
  PROVIDER_MAX_RETRIES,
  PROVIDER_RETRY_BASE_DELAY_MS,
} from "./pi-retry.js";

export function isMockMode(env: Record<string, string | undefined> = process.env): boolean {
  return env.BP_MOCK === "1" || env.BP_MOCK === "true";
}

export const mockAgentFactory: AgentSessionFactory = async ({ sessionId, agentName, cwd, systemTools }) => {
  return new MockAgentSession({ sessionId, agentName, cwd, systemTools });
};

/**
 * Wrap the real Pi SDK. Imported lazily so mock-mode tests never load the SDK
 * (and never need API credentials).
 */
export const realAgentFactory: AgentSessionFactory = async (params) => {
  const sdk = (await import("@brainpilot/pi-sdk")) as unknown as PiSdk;
  const {
    createAgentSession,
    createBashToolDefinition,
    createEditToolDefinition,
    createGrepToolDefinition,
    createWriteToolDefinition,
    defineTool,
    SessionManager,
    SettingsManager,
    DefaultResourceLoader,
    getAgentDir,
  } = sdk;

  const agentDir = getAgentDir();
  const settingsManager = SettingsManager.create(params.cwd, agentDir, {
    projectTrusted: true,
  });
  // Override Pi's built-in bash with the public factory so each invocation
  // gets a tool-local signal. Aborting this signal ends only that command;
  // Pi receives the error result and continues the current model turn.
  const bashControllers = new Map<string, AbortController>();
  const officialBash = createBashToolDefinition(params.cwd, {
    commandPrefix: settingsManager.getShellCommandPrefix(),
    shellPath: settingsManager.getShellPath(),
  });
  const cancellableBash = wrapCancellableBash(officialBash, bashControllers);
  const officialGrep = createGrepToolDefinition(params.cwd);
  const fallbackGrep = wrapGrepWithFallback(officialGrep, params.cwd);
  // #24a: accept the argument shapes models actually emit without weakening
  // validation. Both wrappers use Pi's own `prepareArguments` hook, which runs
  // before schema validation, so a call that is already correct reaches the
  // official tool definition byte-for-byte unchanged.
  const compatibleEdit = wrapEditArgumentCompatibility(createEditToolDefinition(params.cwd));
  const compatibleWrite = wrapWriteArgumentCompatibility(createWriteToolDefinition(params.cwd));
  const customTools = [
    ...params.systemTools.map((t) => adaptTool(defineTool, t)),
    ...(params.allowedToolNames.includes("bash") ? [cancellableBash] : []),
    ...(params.allowedToolNames.includes("edit") ? [compatibleEdit] : []),
    ...(params.allowedToolNames.includes("grep") ? [fallbackGrep] : []),
    ...(params.allowedToolNames.includes("write") ? [compatibleWrite] : []),
  ];

  // Target a custom Anthropic-compatible gateway. A per-session providerConfig
  // (from providers.json) wins and isolates its key via setRuntimeApiKey;
  // otherwise fall back to the env-based gateway (Docker/static compat).
  const resolved = params.providerConfig
    ? await resolveSessionModel(sdk as unknown as PiProviderSdk, agentDir, params.providerConfig)
    : await resolveGatewayModel(sdk as unknown as PiProviderSdk, agentDir);
  const { model, modelRuntime } = resolved;

  // #365: Pi performs retries inside the same LLM turn, before any subsequent
  // tool call can run. Pi increases the fixed 2s base exponentially, yielding
  // bounded waits of 2s, 4s, 8s, 16s, and 32s.
  //
  // A3: compaction must follow the model the request actually uses. Both the
  // env-only path (pi-provider.ts resolveGatewayModel models.json) and the
  // providerConfig path (resolveSessionModel) encode the final window in
  // `model.contextWindow`; reading the raw providerConfig missed the env-only
  // 1M case and left Pi on its 16K reserve. The raw value is kept only as a
  // fallback for a descriptor without contextWindow.
  const compaction = resolveCompactionSettings(
    model as { contextWindow?: number } | undefined,
    params.providerConfig?.contextWindow,
  );
  const settingsOverrides = {
    retry: {
      enabled: true,
      maxRetries: PROVIDER_MAX_RETRIES,
      baseDelayMs: PROVIDER_RETRY_BASE_DELAY_MS,
    },
    ...(compaction ? { compaction } : {}),
  };
  settingsManager.applyOverrides(settingsOverrides);

  // `createAgentSession` has NO `systemPrompt`/`instructions` option — the
  // per-role persona is injected through a DefaultResourceLoader. We use
  // `appendSystemPrompt` (NOT `systemPrompt`) so Pi's built-in tool-calling
  // guidance is preserved and our role persona is appended after it.
  //
  // Skills: Pi's DefaultResourceLoader otherwise auto-discovers skills from the
  // HOST machine's global dirs (~/.pi/agent/skills, ~/.agents/skills), which
  // makes agent behaviour depend on whoever runs the runtime — not reproducible.
  // We set `noSkills: true` to drop that implicit discovery, then load ONLY our
  // controlled skill dir(s) via `additionalSkillPaths` (honored even with
  // noSkills, verified against Pi v0.79 source). Pi's native skill pipeline
  // already does progressive disclosure: each skill's name+description goes into
  // the system prompt and the body is read on demand. The built-in skill content
  // (@brainpilot/skills) is materialized into `<dataRoot>/bp_template/skills`,
  // which the SessionManager passes here as `params.skillPaths`.
  // Context files: for the SAME reproducibility reason we set `noContextFiles: true`.
  // Pi would otherwise walk cwd→root collecting every AGENTS.md / CLAUDE.md and
  // inject them as project context. Agents run with cwd under the host repo, so
  // they'd absorb whatever AGENTS.md/CLAUDE.md happen to sit in the ancestry —
  // e.g. the legacy "MAS Platform Phase 1" doc — and mis-identify themselves.
  // Agent identity must come ONLY from the per-role persona below.
  // Pi-native hooks: register the trace-reminder extension per AgentSession (its
  // closure state is naturally per-agent). Only the real factory loads it — the
  // mock factory has no Pi event loop, so behavioural hooks are verified in real
  // mode (design §7 / T2).
  // #97: inject a fresh team-status block at the top of every turn, but only for
  // the agent the host supplied a renderer for (the principal). The `context`
  // hook recomputes per turn and the rewrite is ephemeral (never persisted).
  const extensionFactories: unknown[] = [];
  if (params.compatPluginProjections?.length) {
    extensionFactories.push(makeCompatHooksExt(params.compatPluginProjections));
  }
  if (!params.suppressCoordinationHooks) {
    extensionFactories.push(makeTraceReminderExt({
      role: params.role,
      name: params.agentName,
      onUnreplied: params.onUnreplied ?? (() => {}),
      hasPendingTasks: params.hasPendingTasks,
      claimTaskReminder: params.claimTaskReminder,
    }));
  }
  // Observe the actual input before status/task hooks add their own context.
  if (params.agentName === "principal" && params.role === "principal" && params.renderMethodReference
      && !params.blockRouterSkills && params.allowedToolNames.includes("skill_search")) {
    extensionFactories.push(...methodReferenceExtensions(params.renderMethodReference, params.managedPathRoots));
  }
  if (params.renderAgentStatus) {
    extensionFactories.push(makeAgentStatusExt({ renderStatus: params.renderAgentStatus }));
  }
  if (params.renderTaskContext) {
    extensionFactories.push(makeTaskContextExt({ renderTasks: params.renderTaskContext }));
  }
  if (params.agentName === "principal" && params.role === "principal") {
    extensionFactories.push(independentReviewOrder);
  }
  if (params.principalWorkflowGuard) {
    extensionFactories.push(makePrincipalWorkflowGuardExt(params.principalWorkflowGuard));
  }
  // #346: rewrite logical /workspace (and /data, …) onto durable volume roots
  // BEFORE other path guards run, so subsequent handlers see post-rewrite paths.
  if (params.managedPathRoots) {
    extensionFactories.push(
      makeManagedPathGuardExt({
        roots: {
          cwd: params.managedPathRoots.cwd,
          persistentDir: params.managedPathRoots.persistentDir,
          ...(params.managedPathRoots.sharedDir
            ? { sharedDir: params.managedPathRoots.sharedDir }
            : {}),
        },
      }),
    );
  }
  // #309: when skill_search is off, hard-deny file-tool access to skills-router.
  if (params.blockRouterSkills && params.routerSkillsDir) {
    extensionFactories.push(
      makeRouterSkillGuardExt({
        routerSkillsDir: params.routerSkillsDir,
        cwd: params.cwd,
        enforce: true,
      }),
    );
  }
  const sessionManager = SessionManager.open(params.historyPath);
  if (needsMcpHistoryProjection(sessionManager)) {
    extensionFactories.push(makeMcpHistoryExt(params.allowedToolNames));
  }
  // #452: keep this LAST. Pi has already combined built-in, custom, MCP, and
  // extension tools when before_provider_request runs, so one final rewrite
  // fixes every active tool source without changing their canonical schemas.
  extensionFactories.push(makeOpenAiToolSchemaCompatExt(), makeAzureResponsesStatelessExt());
  const additionalExtensionPaths = params.compatPluginProjections
    ?.flatMap((projection) => projection.extensionPaths ?? []);
  const resourceLoader = new DefaultResourceLoader({
    cwd: params.cwd,
    agentDir,
    settingsManager,
    noSkills: true,
    noExtensions: true,
    noContextFiles: true,
    ...(additionalExtensionPaths?.length ? { additionalExtensionPaths } : {}),
    ...(params.skillPaths && params.skillPaths.length > 0
      ? { additionalSkillPaths: params.skillPaths }
      : {}),
    appendSystemPrompt: params.systemPrompt ? [params.systemPrompt] : [],
    extensionFactories,
  });
  await resourceLoader.reload();

  const { session } = await createAgentSession({
    cwd: params.cwd,
    tools: params.allowedToolNames,
    customTools,
    resourceLoader,
    settingsManager,
    sessionManager,
    thinkingLevel: params.thinkingLevel,
    ...(model ? { model } : {}),
    ...(modelRuntime ? { modelRuntime } : {}),
  });

  // Pi reloads SettingsManager during session creation, which discards the
  // pre-creation overrides above. Restore them before the first model request.
  settingsManager.applyOverrides(settingsOverrides);

  // #365: Pi's built-in classifier intentionally excludes most HTTP 400s.
  // Extend it for the narrow, trace-id-only transient shape seen in production.
  installBrainPilotRetryClassifier(session);
  installContextCompactionGuard(session, sdk.estimateTokens);

  return new RealAgentSession(session, bashControllers, params.allowedToolNames);
};

type BashDefinition = ReturnType<PiSdk["createBashToolDefinition"]>;

export const DEFAULT_FOREGROUND_BASH_TIMEOUT_SECONDS = 120;
export const MAX_FOREGROUND_BASH_TIMEOUT_SECONDS = 300;
const BASH_TIMEOUT_LIMIT_NOTE =
  "Timeout exceeded the maximum (300 seconds); the command was executed with a 300 second deadline.";

/**
 * Pi's `prepareArguments` hook runs once, before schema validation. Chaining it
 * keeps every official compatibility shim (for example edit's legacy
 * top-level oldText/newText form) while adding only the transformations that
 * production data justifies. Returning the original reference when nothing
 * changes keeps correctly-shaped calls byte-for-byte identical downstream.
 */
interface PreparableToolDefinition {
  prepareArguments?: (args: unknown) => unknown;
  [key: string]: unknown;
}

function withPreparedArguments<T extends PreparableToolDefinition>(
  definition: T,
  normalize: (args: unknown) => unknown,
): T {
  const prepare = definition.prepareArguments;
  return {
    ...definition,
    prepareArguments: (args: unknown) => normalize(prepare ? prepare(args) : args),
  } as T;
}

/**
 * Some models put the shared target path inside every `edits[]` entry instead
 * of at the top level. Lift it only when the intent is unambiguous: no
 * top-level path, a non-empty edits array, and the same string path on every
 * entry. Mixed or conflicting paths keep the original validation error.
 */
function liftEditPathArgument(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const args = input as Record<string, unknown>;
  if (args.path !== undefined) return args;
  const edits = args.edits;
  if (!Array.isArray(edits) || edits.length === 0) return args;
  const paths: string[] = [];
  for (const edit of edits) {
    if (!edit || typeof edit !== "object" || Array.isArray(edit)) return args;
    const path = (edit as Record<string, unknown>).path;
    if (typeof path !== "string") return args;
    paths.push(path);
  }
  const path = paths[0];
  if (path === undefined || paths.some((candidate) => candidate !== path)) return args;
  const strippedEdits = edits.map((edit) => {
    const { path: _path, ...rest } = edit as Record<string, unknown>;
    return rest;
  });
  return { ...args, path, edits: strippedEdits };
}

/** Accept only the `file_path` spelling; a real `path` always wins. */
function aliasWriteFilePathArgument(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const args = input as Record<string, unknown>;
  if (args.path !== undefined) return args;
  const filePath = args.file_path;
  if (typeof filePath !== "string") return args;
  const { file_path: _filePath, ...rest } = args;
  return { ...rest, path: filePath };
}

export function wrapEditArgumentCompatibility<T extends PreparableToolDefinition>(definition: T): T {
  return withPreparedArguments(definition, liftEditPathArgument);
}

export function wrapWriteArgumentCompatibility<T extends PreparableToolDefinition>(definition: T): T {
  return withPreparedArguments(definition, aliasWriteFilePathArgument);
}

function prependTimeoutLimitNote(result: unknown): unknown {
  if (typeof result === "string") return `${BASH_TIMEOUT_LIMIT_NOTE}\n${result}`;
  if (!result || typeof result !== "object") return result;
  const record = result as Record<string, unknown>;
  if (Array.isArray(record.content)) {
    return {
      ...record,
      content: [{ type: "text", text: BASH_TIMEOUT_LIMIT_NOTE }, ...record.content],
    };
  }
  if (typeof record.content === "string") {
    return { ...record, content: `${BASH_TIMEOUT_LIMIT_NOTE}\n${record.content}` };
  }
  return result;
}

/**
 * Preserve Pi's official Bash behavior while always bounding a foreground
 * command. `timeout` is optional here (the successful production traffic
 * overwhelmingly omits it); an omitted value means 120s and an oversized value
 * is clamped to 300s. Everything else keeps Pi's own coercion and validation:
 * `"30"` and `true` are coerced by the schema as before, while a value that
 * cannot become a number of at least 1s still fails.
 */
export function wrapCancellableBash(
  officialBash: BashDefinition,
  controllers: Map<string, AbortController>,
): BashDefinition {
  const parameters = officialBash.parameters as Record<string, unknown> | undefined;
  const properties = parameters?.properties as Record<string, unknown> | undefined;
  const required = Array.isArray(parameters?.required)
    ? parameters.required.filter((name): name is string => typeof name === "string")
    : ["command"];
  return {
    ...officialBash,
    parameters: {
      ...(parameters ?? { type: "object" }),
      properties: {
        ...(properties ?? { command: { type: "string" } }),
        timeout: {
          type: "number",
          minimum: 1,
          description:
            "Optional foreground command deadline in seconds (default 120, maximum 300; values above 300 run as 300).",
        },
      },
      required: required.filter((name) => name !== "timeout"),
    },
    // Before #24a `timeout` was required, so Pi never treated an explicit null
    // as "omitted": it coerced null to 0 and the `minimum: 1` check rejected it.
    // Since the property is optional now, Pi would drop a null as if it were
    // absent and the call would silently run with the 120s default. Reject only
    // that historical edge here; every coercible value ("30" -> 30, true -> 1)
    // still goes through Pi's own coercion and range validation.
    prepareArguments: (input: unknown) => {
      if (
        input && typeof input === "object" && !Array.isArray(input)
        && (input as Record<string, unknown>).timeout === null
      ) {
        throw new Error("bash timeout must be a number of at least 1 second");
      }
      return input;
    },
    async execute(
      toolCallId: string,
      args: Record<string, unknown>,
      runSignal: AbortSignal | undefined,
      onUpdate?: (update: unknown) => void,
      context?: unknown,
    ): Promise<unknown> {
      const requestedTimeout = args.timeout;
      const timeout = requestedTimeout === undefined
        ? DEFAULT_FOREGROUND_BASH_TIMEOUT_SECONDS
        : requestedTimeout;
      if (
        typeof timeout !== "number"
        || !Number.isFinite(timeout)
        || timeout < 1
      ) {
        throw new Error("bash timeout must be a number of at least 1 second");
      }
      const exceededMaximum = timeout > MAX_FOREGROUND_BASH_TIMEOUT_SECONDS;
      const effectiveArgs = exceededMaximum
        ? { ...args, timeout: MAX_FOREGROUND_BASH_TIMEOUT_SECONDS }
        : timeout === requestedTimeout
          ? args
          : { ...args, timeout };
      const controller = new AbortController();
      controllers.set(toolCallId, controller);
      try {
        const signal = runSignal
          ? AbortSignal.any([runSignal, controller.signal])
          : controller.signal;
        const result = await officialBash.execute(toolCallId, effectiveArgs, signal, onUpdate, context);
        return exceededMaximum ? prependTimeoutLimitNote(result) : result;
      } catch (error) {
        const raw = error instanceof Error ? error.message.trim() : String(error).trim();
        if (controller.signal.aborted && !runSignal?.aborted) {
          throw new Error(
            raw
              ? `${raw}\nCommand interrupted by user`
              : "Command interrupted by user",
          );
        }
        if (!runSignal?.aborted && /\btimed?\s*out\b|\btimeout\b/i.test(raw)) {
          // Preserve the partial stdout the official bash tool includes in its
          // timeout message, but surface a stable product headline the UI can
          // recognize ("命令超时") instead of a transport-shaped sentence.
          throw new Error(`命令超时（已有输出已保留）\n${raw}`);
        }
        throw error;
      } finally {
        controllers.delete(toolCallId);
      }
    },
  };
}

export function selectFactory(): AgentSessionFactory {
  return isMockMode() ? mockAgentFactory : realAgentFactory;
}

/** Adapt a BrainPilot SystemTool to a Pi `defineTool` definition. */
function adaptTool(defineTool: PiSdk["defineTool"], tool: SystemTool): unknown {
  return defineTool({
    name: tool.name,
    // `label` is a REQUIRED field on Pi's ToolDefinition (UI display name).
    label: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    ...(tool.prepareArguments ? { prepareArguments: tool.prepareArguments } : {}),
    execute: async (_toolCallId: string, params: Record<string, unknown>) => {
      const res = await tool.execute(params ?? {});
      // Pi's AgentToolResult has NO `isError`; failures are signalled by
      // THROWING. Surface our SystemToolResult.isError as a thrown error so
      // the agent sees a failed tool call (→ tool_execution_end isError →
      // system_message warning in MasAgent).
      if (res.isError) {
        const text = res.content.map((c) => c.text).join("\n");
        throw new Error(text || `${tool.name} failed`);
      }
      return { content: res.content, details: {} };
    },
  });
}

/** Thin adapter implementing IAgentSession over the real Pi AgentSession. */
export class RealAgentSession implements IAgentSession {
  private promptCheckpoint: string | null | undefined;
  private retainCheckpointForAbort = false;

  private readonly initialToolNames: string[];

  constructor(
    private readonly s: PiSession,
    private readonly bashControllers: Map<string, AbortController>,
    initialToolNames: string[] = [],
  ) {
    this.initialToolNames = [...initialToolNames];
  }
  get sessionId(): string {
    return this.s.sessionId;
  }
  get isStreaming(): boolean {
    return this.s.isStreaming;
  }
  subscribe(listener: (e: PiAgentEvent) => void): () => void {
    return this.s.subscribe((e: unknown) => listener(e as PiAgentEvent));
  }
  prompt(text: string, opts?: PromptOptions): Promise<void> {
    // A top-level BrainPilot prompt begins a new user turn. Remember the last
    // completed Pi leaf so Stop can branch away from any partially persisted
    // user/assistant/tool entries. Follow-ups belong to the same turn and must
    // never replace this checkpoint.
    const topLevel = opts?.streamingBehavior === undefined && !this.s.isStreaming;
    if (topLevel) {
      this.promptCheckpoint = this.s.sessionManager.getLeafId();
      this.retainCheckpointForAbort = false;
    }
    return this.s.prompt(text, opts).finally(() => {
      if (topLevel && !this.retainCheckpointForAbort) {
        this.promptCheckpoint = undefined;
      }
    });
  }
  get canQueue(): boolean {
    const signal = this.s.agent?.signal;
    return this.s.isStreaming && !!signal && !signal.aborted
      && typeof this.s.steer === "function" && typeof this.s._queueSteer === "function";
  }

  async queueUserMessage(
    text: string, delivery: QueueDelivery, current: () => boolean, onQueued: (message: object) => void,
  ): Promise<QueueAdmission> {
    const session = this.s;
    const signal = session.agent?.signal;
    if (!signal || signal.aborted || !current()) return "task_changed";
    // Pi 1.7 awaits input hooks, then writes the display queue and enqueues a
    // user object synchronously. Scope both checks to this invocation so a
    // concurrent internal notification cannot be mistaken for this UUID.
    // No SDK globals, prototype changes or injected markers in model context.
    const hook = delivery === "steer" ? "_queueSteer" : "_queueFollowUp";
    const append = session[hook];
    if (typeof append !== "function") return "queue_rejected";
    let changed = false;
    let attempted = false;
    let queued = false;
    const scoped: PiSession = Object.create(session, {
      [hook]: { value: (...args: unknown[]) => {
        if (signal.aborted || session.agent.signal !== signal || !current()) {
          changed = true;
          return;
        }
        return append.apply(scoped, args);
      } },
      agent: { value: Object.create(session.agent, {
        [delivery]: { value: (message: object) => {
          attempted = true;
          session.agent[delivery](message);
          queued = true;
          onQueued(message);
        } },
      }) },
    });
    try {
      const result = await scoped[delivery](text);
      if (changed) return "task_changed";
      // A hook can handle a command itself. It may have caused side effects,
      // so a second execution is unsafe even though the queue did not grow.
      return result === "queued" && queued ? "queued" : "message_delivery_unknown";
    } catch {
      return attempted ? "message_delivery_unknown" : "queue_rejected";
    }
  }

  setThinkingLevel(level: import("@brainpilot/protocol").ThinkingLevel): void {
    this.s.setThinkingLevel(level);
  }
  setActiveToolsByName(toolNames: string[]): void {
    this.s.setActiveToolsByName(toolNames);
  }
  restoreActiveTools(): void {
    if (this.initialToolNames.length > 0) this.s.setActiveToolsByName(this.initialToolNames);
  }
  abort(): Promise<void> {
    if (this.promptCheckpoint !== undefined) this.retainCheckpointForAbort = true;
    return this.s.abort();
  }
  clearQueue(): unknown {
    return this.s.clearQueue();
  }
  rollbackInterruptedTurn(): void {
    const checkpoint = this.promptCheckpoint;
    if (checkpoint === undefined) return;
    if (checkpoint === null) {
      this.s.sessionManager.resetLeaf();
    } else if (this.s.sessionManager.getLeafId() !== checkpoint) {
      this.s.sessionManager.branch(checkpoint);
    }
    // Pi 1.7.0 rebuilds every provider request from
    // SessionManager.buildSessionProjection() in AgentSession.prepareRequest,
    // so moving the canonical leaf above is sufficient. There is no separate
    // Agent transcript to resynchronise: overwriting it is ignored by the next
    // request and would only duplicate the projection's source of truth.
    this.promptCheckpoint = undefined;
    this.retainCheckpointForAbort = false;
  }
  interruptTool(toolCallId: string): boolean {
    const controller = this.bashControllers.get(toolCallId);
    if (!controller || controller.signal.aborted) return false;
    controller.abort();
    return true;
  }
  dispose(): void {
    this.s.dispose();
  }
}

/* ---- Minimal structural types for the Pi SDK (avoids hard type-coupling) ---- */
interface PiSession {
  readonly agent: {
    readonly signal?: AbortSignal;
    steer(message: object): void;
    followUp(message: object): void;
  };
  steer(text: string): Promise<"handled" | "queued">;
  followUp(text: string): Promise<"handled" | "queued">;
  _queueSteer(...args: unknown[]): Promise<void>;
  _queueFollowUp(...args: unknown[]): Promise<void>;
  readonly sessionId: string;
  readonly isStreaming: boolean;
  readonly sessionManager: {
    getLeafId(): string | null;
    branch(entryId: string): void;
    resetLeaf(): void;
  };
  subscribe(listener: (e: unknown) => void): () => void;
  prompt(text: string, opts?: { streamingBehavior?: "steer" | "followUp" }): Promise<void>;
  setThinkingLevel(level: import("@brainpilot/protocol").ThinkingLevel): void;
  setActiveToolsByName(toolNames: string[]): void;
  abort(): Promise<void>;
  clearQueue(): unknown;
  dispose(): void;
}
type GrepDefinition = ReturnType<PiSdk["createGrepToolDefinition"]>;

const FALLBACK_SKIP_DIRS = new Set([
  ".git", "node_modules", "dist", "build", ".venv", "venv", "__pycache__",
  ".next", ".cache", "coverage",
]);
const FALLBACK_MAX_FILE_BYTES = 2 * 1024 * 1024;

function globToRegExp(glob: string): RegExp {
  const normalized = glob.replace(/\\/g, "/").replace(/\*\*\//g, "\u0000");
  let out = "^";
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!;
    if (ch === "\u0000") {
      // `**/` may match zero directories, not just one or more.
      out += "(?:.*/)?";
    } else if (ch === "*") {
      if (normalized[i + 1] === "*") {
        out += ".*";
        i += 1;
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`${out}$`);
}

/**
 * Built-in search fallback for hosts without `ripgrep` (or where the Pi
 * binary download is blocked). The official Pi grep tool throws before it can
 * search; BrainPilot keeps the feature alive with a bounded JS scan instead of
 * failing the whole turn (#11).
 */
export function wrapGrepWithFallback(officialGrep: GrepDefinition, cwd: string): GrepDefinition {
  return {
    ...officialGrep,
    async execute(
      toolCallId: string,
      args: Record<string, unknown>,
      signal: AbortSignal | undefined,
      onUpdate?: (update: unknown) => void,
      context?: unknown,
    ): Promise<unknown> {
      try {
        return await officialGrep.execute(toolCallId, args, signal, onUpdate, context);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/(?:ripgrep|\brg\b)[^\n]*(?:not available|could not be downloaded|failed to run|enoent|not found)/i.test(message)) {
          throw error;
        }
        return fallbackGrepSearch(args, cwd, signal);
      }
    },
  } as GrepDefinition;
}

async function fallbackGrepSearch(
  args: Record<string, unknown>,
  cwd: string,
  signal: AbortSignal | undefined,
): Promise<{ content: Array<{ type: "text"; text: string }> }> {
  if (signal?.aborted) throw new Error("Operation aborted");
  const pattern = typeof args.pattern === "string" ? args.pattern : "";
  if (!pattern) throw new Error("pattern is required");
  const searchPath = resolve(cwd, typeof args.path === "string" && args.path ? args.path : ".");
  try {
    await stat(searchPath);
  } catch {
    throw new Error(`Path not found: ${searchPath}`);
  }
  const flags = args.ignoreCase === true ? "i" : "";
  let matcher: RegExp;
  try {
    matcher = new RegExp(args.literal === true ? pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : pattern, flags);
  } catch (error) {
    throw new Error(`Invalid pattern: ${(error as Error).message}`);
  }
  const glob = typeof args.glob === "string" && args.glob ? globToRegExp(args.glob) : null;
  const limit = Math.max(1, Math.min(1000, Math.floor(Number(args.limit) || 100)));
  const contextLines = Math.max(0, Math.min(10, Math.floor(Number(args.context) || 0)));
  const matches: string[] = [];

  const visit = async (filePath: string): Promise<void> => {
    if (signal?.aborted) throw new Error("Operation aborted");
    if (matches.length >= limit) return;
    const info = await stat(filePath);
    if (info.isDirectory()) {
      const name = filePath.split(sep).pop() ?? "";
      if (FALLBACK_SKIP_DIRS.has(name)) return;
      const entries = await readdir(filePath);
      entries.sort();
      for (const entry of entries) {
        if (matches.length >= limit) break;
        await visit(resolve(filePath, entry));
      }
      return;
    }
    if (!info.isFile() || info.size > FALLBACK_MAX_FILE_BYTES) return;
    const relativePath = relative(cwd, filePath).split(sep).join("/");
    if (glob && !glob.test(relativePath) && !glob.test(relativePath.split("/").pop() ?? "")) return;
    let text: string;
    try {
      text = await readFile(filePath, "utf8");
    } catch {
      return;
    }
    if (text.includes("\u0000")) return;
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length && matches.length < limit; index += 1) {
      if (!matcher.test(lines[index]!)) continue;
      const start = Math.max(0, index - contextLines);
      const end = Math.min(lines.length - 1, index + contextLines);
      for (let line = start; line <= end; line += 1) {
        const marker = line === index ? ":" : "-";
        matches.push(`${relativePath}${marker}${line + 1}${marker} ${lines[line]}`);
      }
    }
  };

  await visit(searchPath);
  if (matches.length === 0) {
    return { content: [{ type: "text", text: "No matches found." }] };
  }
  return { content: [{ type: "text", text: matches.join("\n") }] };
}

interface PiToolDefinition {
  name: string;
  parameters?: Record<string, unknown>;
  prepareArguments?: (args: unknown) => unknown;
  execute(
    toolCallId: string,
    args: Record<string, unknown>,
    signal: AbortSignal | undefined,
    onUpdate?: (update: unknown) => void,
    context?: unknown,
  ): Promise<unknown>;
  [key: string]: unknown;
}

interface PiSdk {
  estimateTokens(message: unknown): number;
  createBashToolDefinition(
    cwd: string,
    options: { commandPrefix?: string; shellPath?: string },
  ): {
    name: string;
    execute(
      toolCallId: string,
      args: Record<string, unknown>,
      signal: AbortSignal | undefined,
      onUpdate?: (update: unknown) => void,
      context?: unknown,
    ): Promise<unknown>;
    [key: string]: unknown;
  };
  createEditToolDefinition(cwd: string): PiToolDefinition;
  createWriteToolDefinition(cwd: string): PiToolDefinition;
  createGrepToolDefinition(cwd: string): {
    name: string;
    execute(
      toolCallId: string,
      args: Record<string, unknown>,
      signal: AbortSignal | undefined,
      onUpdate?: (update: unknown) => void,
      context?: unknown,
    ): Promise<unknown>;
    [key: string]: unknown;
  };
  createAgentSession(opts: {
    cwd?: string;
    tools?: string[];
    customTools?: unknown[];
    resourceLoader?: unknown;
    settingsManager?: unknown;
    sessionManager?: unknown;
    model?: unknown;
    modelRuntime?: unknown;
    thinkingLevel?: import("@brainpilot/protocol").ThinkingLevel;
  }): Promise<{ session: PiSession }>;
  defineTool(def: {
    name: string;
    label: string;
    description: string;
    parameters: Record<string, unknown>;
    prepareArguments?: (input: unknown) => unknown;
    execute: (toolCallId: string, params: Record<string, unknown>) => Promise<unknown>;
  }): unknown;
  SessionManager: {
    open(path: string): Parameters<typeof needsMcpHistoryProjection>[0];
    inMemory(cwd?: string): unknown;
  };
  SettingsManager: {
    create(
      cwd: string,
      agentDir?: string,
      options?: { projectTrusted?: boolean },
    ): {
      applyOverrides(overrides: {
        retry: { enabled: boolean; maxRetries: number; baseDelayMs: number };
        compaction?: { enabled: boolean; reserveTokens: number; keepRecentTokens: number };
      }): void;
      getShellCommandPrefix(): string | undefined;
      getShellPath(): string | undefined;
    };
  };
  DefaultResourceLoader: new (opts: {
    cwd: string;
    agentDir: string;
    settingsManager?: unknown;
    appendSystemPrompt?: string[];
    systemPrompt?: string;
    /** Drop host-global skill auto-discovery (~/.pi/agent/skills, etc.). */
    noSkills?: boolean;
    /** Drop host-global extension discovery while retaining explicit plugin paths. */
    noExtensions?: boolean;
    /** Drop the AGENTS.md/CLAUDE.md cwd→root context-file walk (host-dependent identity). */
    noContextFiles?: boolean;
    /** Explicit skill dirs/files; loaded even when noSkills is true, and not trust-gated. */
    additionalSkillPaths?: string[];
    /** Explicit trusted Pi extension files; loaded even when noExtensions is true. */
    additionalExtensionPaths?: string[];
    /** Inline Pi extensions: each is called with the per-session ExtensionAPI. */
    extensionFactories?: unknown[];
  }) => { reload(): Promise<void> };
  getAgentDir(): string;
  ModelRuntime: PiProviderSdk["ModelRuntime"];
}
