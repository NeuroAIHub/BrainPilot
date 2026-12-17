#!/usr/bin/env node
/**
 * Offline provider contract test. Run from the checkout root after npm ci and
 * npm run build. This checks the compiled principal + Pi SDK, not real provider
 * availability, Cloud, or browser behaviour. No credentials or network services.
 */
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { Socket } from "node:net";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const models = ["kimi-k3", "deepseek-flash", "deepseek-v4-flash", "deepseek-v4-pro"];
const endpoints = {
  "openai-completions": "/v1/chat/completions",
  "openai-responses": "/v1/responses",
  "anthropic-messages": "/v1/messages",
};
const cases = ["none", "read", "default", "reject-400002"];
const help = `Offline only. From the checkout root after npm ci && npm run build:
  node scripts/qa/model-gate.mjs [--json]
    [--model ${models.join("|")}] (default: kimi-k3 and deepseek-flash)
    [--api ${Object.keys(endpoints).join("|")}]
    [--case ${cases.join("|")}]
    [--first-turn]     exercise runtime sessions (Chat Completions, default and rejection)
    [--inject-400002]  replace positive replies with HTTP 400 (expect exit 1)
Exit 0 means local contract checks passed, including the expected rejection.
Exit 1 means a failed check. Exit 2 means usage or setup error.
No real provider is contacted. The output never includes raw requests or errors.`;

const fixture = "fixture.txt";
const marker = "READ_ONLY_FIXTURE_726";
const done = "FIXTURE_OK";
const callId = "call_fixture";
const args = JSON.stringify({ path: fixture });
const denied = {
  error: {
    type: "invalid_request_error",
    code: "400002",
    message: "The request parameter tools[0].***.name is invalid or missing.",
  },
};

class GateFailure extends Error {}
function check(condition, reason) {
  if (!condition) throw new GateFailure(reason);
}

// Only the fixture server chooses replies. No external response, tool input,
// filename, user prompt or destination is accepted from flags or environment.
function reply(res, api, model, call) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  const event = (type, body = {}) => {
    res.write(`event: ${type}\n`);
    send({ type, ...body });
  };
  if (api === "openai-completions") {
    const chunk = (delta, finish_reason = null) => send({
      id: "chatcmpl_1", object: "chat.completion.chunk", created: 1, model,
      choices: [{ index: 0, delta, finish_reason }],
    });
    const tool = { index: 0, id: callId, type: "function", function: { name: "read", arguments: args } };
    chunk({ role: "assistant", ...(call ? { tool_calls: [tool] } : { content: done }) });
    chunk({}, call ? "tool_calls" : "stop");
    res.write("data: [DONE]\n\n");
  } else if (api === "openai-responses") {
    const resp = { id: "resp_1", model, object: "response" };
    const item = call
      ? { type: "function_call", id: "fc_1", call_id: callId, name: "read", arguments: args }
      : { type: "message", id: "msg_1", role: "assistant", content: [{ type: "output_text", text: done, annotations: [] }] };
    event("response.created", { response: { ...resp, status: "in_progress", output: [] } });
    event("response.output_item.added", {
      output_index: 0, item: { ...item, ...(call ? { arguments: "" } : { content: [] }) },
    });
    event(call ? "response.function_call_arguments.delta" : "response.output_text.delta", {
      output_index: 0, item_id: item.id, delta: call ? args : done, content_index: 0,
    });
    event("response.output_item.done", { output_index: 0, item });
    event("response.completed", { response: { ...resp, status: "completed", output: [item] } });
  } else {
    event("message_start", { message: {
      id: "msg_1", type: "message", model, role: "assistant", content: [],
      usage: { input_tokens: 1, output_tokens: 0 },
    } });
    event("content_block_start", { index: 0, content_block: call
      ? { type: "tool_use", id: callId, name: "read", input: {} } : { type: "text", text: "" } });
    event("content_block_delta", { index: 0, delta: call
      ? { type: "input_json_delta", partial_json: args } : { type: "text_delta", text: done } });
    event("content_block_stop", { index: 0 });
    event("message_delta", {
      delta: { stop_reason: call ? "tool_use" : "end_turn", stop_sequence: null },
      usage: { output_tokens: 1 },
    });
    event("message_stop");
  }
  res.end();
}

function validateTools(body, api, active) {
  const chat = api === "openai-completions";
  const anthropic = api === "anthropic-messages";
  if (!active.length) {
    check(!Object.hasOwn(body, "tools"), "unexpected-tools");
    return;
  }
  check(Array.isArray(body.tools) && body.tools.length === active.length, "wrong-tool-count");
  const seen = new Set();
  for (const [i, tool] of body.tools.entries()) {
    const f = chat ? tool.function : tool;
    check(anthropic ? tool.type === undefined : tool.type === "function", "tool-type");
    check(chat ? !("name" in tool) : !("function" in tool), "tool-envelope");
    check(typeof f?.name === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(f.name), "invalid-name");
    check(!seen.has(f.name), "duplicate-name");
    seen.add(f.name);
    check(f.name === active[i], "name-or-order-changed");
    const schema = anthropic ? f.input_schema : f.parameters;
    check(schema?.type === "object" && schema.properties && typeof schema.properties === "object"
      && !Array.isArray(schema.properties), "invalid-parameters");
    if (chat || Object.hasOwn(schema, "required")) {
      check(Array.isArray(schema.required) &&
        schema.required.every(k => typeof k === "string" && Object.hasOwn(schema.properties, k)), "invalid-required");
    }
    if (f.name === "read") check(schema.required?.includes("path"), "read-path");
  }
}

// Match both halves of the tool exchange by ID and verify the actual file
// contents appear inside the tool result, not elsewhere in the transcript.
function validateReturn(body, api) {
  let invocation, result;
  if (api === "openai-completions") {
    invocation = body.messages.flatMap(m => m.tool_calls ?? []).find(c => c.id === callId)?.function;
    result = body.messages.find(m => m.role === "tool" && m.tool_call_id === callId)?.content;
  } else if (api === "openai-responses") {
    invocation = body.input.find(m => m.type === "function_call" && m.call_id === callId);
    result = body.input.find(m => m.type === "function_call_output" && m.call_id === callId)?.output;
  } else {
    const blocks = body.messages.flatMap(m => m.content);
    invocation = blocks.find(b => b.type === "tool_use" && b.id === callId);
    result = blocks.find(b => b.type === "tool_result" && b.tool_use_id === callId && !b.is_error)?.content;
  }
  check(invocation?.name === "read", "wrong-call");
  const input = invocation.input ?? JSON.parse(invocation.arguments);
  check(input.path === fixture && Object.keys(input).length === 1, "wrong-args");
  check(JSON.stringify(result)?.includes(marker), "missing-read-result");
}

async function serve(req, res, run) {
  const { row, active, reject, read } = run;
  row.requests++;
  check(row.requests <= (read && !reject ? 2 : 1), "unexpected-retry");
  check(req.method === "POST" && req.url.split("?")[0] === endpoints[row.api], "wrong-endpoint");
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  check(body.model === row.model && body.stream === true, "wrong-model-or-stream");
  validateTools(body, row.api, active);
  row.toolCount = active.length;
  if (run.firstTurn) {
    check(active[0] === "read" && active.includes("dispatch_task") && active.includes("ask_user"), "principal-tools");
    row.firstTool = "read";
    if (row.requests === 1) {
      row.exampleReceived = body.messages.some(m => m.role === "user" && JSON.stringify(m.content).includes(example));
      check(row.exampleReceived, "missing-example");
    }
  }
  if (reject) {
    row.http = 400;
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify(denied));
    return;
  }
  if (row.requests === 2) {
    validateReturn(body, row.api);
    row.readReturned = true;
  }
  row.http = 200;
  reply(res, row.api, row.model, read && row.requests === 1);
}

async function runCase(runtime, baseUrl, run) {
  const { row, read, reject } = run;
  const { model, api } = row;
  const role = "principal";
  const cwd = process.cwd();
  const sessionId = [model, api, row.scenario].join("-");
  const deniedAction = () => { throw new GateFailure("unexpected-action"); };
  const builtin = runtime.builtinToolNamesForRole(role, role);
  const full = row.scenario === "default" || row.scenario === "reject-400002";
  // Derive the real principal tool surface. Only the local synthetic read can
  // be requested. No plugin, user MCP server or third-party data is loaded.
  const systemTools = full ? runtime.systemToolsForRole(role, role, {
    sessionId, fromAgent: role, builtinTools: builtin, routerSkillsDir: cwd,
    resumeTask: deniedAction, reportProgress: deniedAction,
  }, null) : [];
  const allowedToolNames = full ? [...builtin, ...systemTools.map(t => t.name)]
    : read ? ["read"] : [];
  const session = await runtime.realAgentFactory({
    sessionId, agentName: role, role, cwd, historyPath: join(cwd, sessionId + ".jsonl"),
    systemPrompt: "Offline protocol fixture.", systemTools, allowedToolNames,
    providerConfig: {
      providerId: "fixture", modelId: model, api, apiKey: "fixture", baseUrl,
      adapter: api === "anthropic-messages" ? "anthropic" : "openai",
    },
  });
  try {
    // Read the pinned SDK's effective selection; e.g. 'glob' may be listed by
    // the runtime but absent from the SDK. Never accept an empty default set.
    run.active = session.s.getActiveToolNames();
    const expected = allowedToolNames.filter(n => n !== "glob" || run.active.includes(n));
    check(run.active.length === expected.length && expected.every(n => run.active.includes(n)), "wrong-selection");
    check(new Set(allowedToolNames).size === allowedToolNames.length, "duplicate-selection");
    if (full) check(["read", "dispatch_task", "ask_user"].every(n => run.active.includes(n)), "principal-tools");
    const messages = [], used = [];
    const unsubscribe = session.subscribe(e => {
      if (e.type === "message_end" && e.message.role === "assistant") messages.push(e.message);
      if (e.type === "tool_execution_end") used.push(e);
    });
    try {
      await session.prompt(read ? "Read fixture.txt and finish." : "Reply OK.");
    } finally {
      unsubscribe();
    }
    if (run.failure) throw run.failure;
    const last = messages.at(-1);
    check(row.requests === (read && !reject ? 2 : 1), "wrong-request-count");
    if (reject) {
      check(row.http === 400 && used.length === 0 && messages.length === 1 &&
        last?.stopReason === "error" && /400002|tools\[0\].+name/.test(last.errorMessage ?? ""),
        "rejection-not-observed");
      row.observed = "rejected-400002";
      check(row.scenario === "reject-400002", "unexpected-400002");
    } else {
      check(last?.stopReason === "stop" && last.content.some(c => c.type === "text" && c.text === done)
        && !messages.some(m => m.errorMessage), "incomplete-reply");
      if (read) {
        check(messages.length === 2 && messages[0].stopReason === "toolUse" && used.length === 1 &&
          used[0].toolName === "read" && !used[0].isError && row.readReturned, "incomplete-read");
      } else {
        check(messages.length === 1 && used.length === 0, "unexpected-execution");
      }
      row.observed = read ? "read-returned-and-completed" : "text-completed";
    }
  } finally {
    await session.dispose();
  }
}

// Replay the English chat.suggestion.4 prompt through real runtime HTTP
// handlers. Both models receive the same fixture, prompt and two outcomes.
const example = "Review key papers on hippocampal replay from the past three years";
async function firstTurn(runtime, baseUrl, run) {
  const { row, reject } = run;
  const dataRoot = join(process.env.BP_DATA_DIR, row.model, row.scenario);
  const templates = join(dataRoot, "bp_template");
  mkdirSync(templates, { recursive: true });
  const profile = {
    id: "fixture", name: "fixture", api: row.api, adapter: "openai",
    baseUrl, apiKey: "fixture", models: [row.model], isShared: true,
  };
  writeFileSync(join(templates, "providers.json"), JSON.stringify({
    profiles: [profile], selectedProfileId: profile.id,
  }), { flag: "wx", mode: 0o600 });
  const { app, manager } = runtime.createServer({
    dataRoot,
    agentFactory: async params => {
      const session = await runtime.realAgentFactory(params);
      if (params.role === "principal") run.active = session.s.getActiveToolNames();
      return session;
    },
  });
  async function request(path, body, status = 200) {
    const response = await app.request(path, body ? {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    } : {});
    check(response.status === status, "runtime-http");
    return response.json();
  }
  const events = [];
  let off;
  try {
    const { id } = await request("/sessions", { providerId: profile.id, modelId: row.model }, 201);
    writeFileSync(join(dataRoot, "workspaces", id, fixture), marker, { flag: "wx", mode: 0o400 });
    off = manager.subscribe(id, event => {
      if (["RUN_STARTED", "RUN_ERROR", "RUN_FINISHED", "TOOL_CALL_START", "TOOL_CALL_END"].includes(event.type)) {
        events.push(event.type);
      }
      if (event.type === "system_message" && event.level === "error" && event.terminal &&
        event.agent === "principal" && event.recoverable === false && event.details?.includes("400002")) {
        row.terminal400002 = true;
      }
    });
    const reply = await request("/sessions/" + id + "/messages",
      { type: "user_message", session_id: id, content: example });
    check(reply.accepted, "message-not-accepted");
    const deadline = Date.now() + 15000;
    while (manager.getSessionState(id)?.workState.active !== false ||
      !events.some(e => e === "RUN_ERROR" || e === "RUN_FINISHED")) {
      check(Date.now() < deadline, "run-timeout");
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const trace = await request("/sessions/" + id + "/trace");
    row.steps = trace.nodes.length;
    row.events = events;
    if (run.failure) throw run.failure;
    check(row.exampleReceived && row.requests === (reject ? 1 : 2), "wrong-first-turn");
    if (reject) {
      check(events.join() === "RUN_STARTED,RUN_ERROR" && row.terminal400002 &&
        row.steps === 1 && trace.nodes[0].type === "session_start", "rejection-not-observed");
      row.observed = "rejected-400002";
      check(row.scenario === "reject-400002", "unexpected-400002");
    } else {
      check(events.join() === "RUN_STARTED,TOOL_CALL_START,TOOL_CALL_END,RUN_FINISHED" &&
        row.readReturned && !row.terminal400002 && trace.nodes.some(n => n.type === "tool"), "incomplete-read");
      row.observed = "read-returned-and-completed";
    }
  } finally {
    off?.();
    await manager.shutdownAndSave();
  }
}

async function exercise(root, options) {
  let current, blocked = 0;
  const server = createServer((req, res) => {
    const run = current;
    if (!run) { res.writeHead(403).end(); return; }
    serve(req, res, run).catch(error => {
      run.failure ??= error instanceof GateFailure ? error : new GateFailure("invalid-payload");
      res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify(denied));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const origin = "http://127.0.0.1:" + port;
  // This child is short-lived. Deny unexpected SDK traffic including redirects
  // at the transport layer, not only at the provider configuration boundary.
  function block() { blocked++; throw new GateFailure("off-fixture-request"); }
  const connect = Socket.prototype.connect;
  Socket.prototype.connect = function (...args) {
    const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (opts?.host !== "127.0.0.1" || Number(opts.port) !== port) block();
    return connect.apply(this, args);
  };
  const fetch = globalThis.fetch;
  globalThis.fetch = (request, init) => {
    if (new URL(request.url ?? request).origin !== origin) block();
    return fetch(request, { ...init, redirect: "error" });
  };
  try {
    const load = name => import(pathToFileURL(join(root, "packages/runtime/dist", name)));
    const runtime = {
      ...(options.firstTurn ? await load("server.js") : {}),
      ...await load("agent-factory.js"),
      ...await load("tools/system-tools.js"),
    };
    writeFileSync(fixture, marker, { flag: "wx", mode: 0o400 });
    const rows = [];
    for (const model of options.models) for (const api of options.apis) for (const scenario of options.cases) {
      const row = { model, api, scenario, requests: 0, passed: false };
      const run = { row, firstTurn: options.firstTurn, read: scenario === "read" || scenario === "default",
        reject: scenario === "reject-400002" || options.inject };
      rows.push(row);
      current = run;
      try {
        const execute = options.firstTurn ? firstTurn : runCase;
        await execute(runtime, origin + "/v1", run);
        row.passed = true;
      } catch (error) {
        row.failure = run.failure?.message ?? (error instanceof GateFailure ? error.message : "runtime-error");
      } finally {
        current = null;
      }
    }
    return { firstTurn: options.firstTurn, rows, blocked, passed: blocked === 0 && rows.length > 0 && rows.every(r => r.passed) };
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

// Start the SDK with an empty HOME and an allowlisted environment *before*
// loading any workspace modules. Only fd 3 carries sanitized output back.
function isolated(options) {
  const root = process.cwd();
  const home = mkdtempSync(join(realpathSync(tmpdir()), "bp-model-gate-"));
  try {
    const cwd = join(home, "work");
    mkdirSync(cwd);
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      cwd, input: JSON.stringify({ root, options }), encoding: "utf8", timeout: 90000,
      killSignal: "SIGKILL", stdio: ["pipe", "ignore", "ignore", "pipe"],
      env: {
        HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, TMP: home,
        PATH: dirname(process.execPath), PI_CODING_AGENT_DIR: join(home, "agent"),
        BP_DATA_DIR: join(home, "data"), BP_GATE_CHILD: "1",
      },
    });
    if (result.error?.code === "ETIMEDOUT") throw new GateFailure("timeout");
    check(result.status === 0 && result.output?.[3], "setup-failed-run-npm-build");
    return JSON.parse(result.output[3]);
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  }
}

function main() {
  const json = process.argv.includes("--json");
  let output, exit;
  try {
    const { values } = parseArgs({ options: {
      model: { type: "string" }, api: { type: "string" }, case: { type: "string" },
      "first-turn": { type: "boolean" },
      json: { type: "boolean" }, help: { type: "boolean" }, "inject-400002": { type: "boolean" },
    } });
    if (values.help) { console.log(help); return 0; }
    function choose(value, list, defaults = list) {
      if (value === undefined) return defaults;
      check(list.includes(value), "invalid-option");
      return [value];
    }
    check(!(values["inject-400002"] && values.case === "reject-400002"), "negative-case-only");
    const sessionMode = !!values["first-turn"];
    output = isolated({
      firstTurn: sessionMode,
      models: choose(values.model, models, models.slice(0, 2)),
      apis: choose(values.api, sessionMode ? ["openai-completions"] : Object.keys(endpoints)),
      cases: choose(values.case, sessionMode ? ["default", "reject-400002"] : cases),
      inject: !!values["inject-400002"],
    });
    exit = output.passed ? 0 : 1;
  } catch (error) {
    output = { passed: false, failure: error instanceof GateFailure ? error.message :
      error.code?.startsWith("ERR_PARSE_ARGS") ? "invalid-option" : "setup-error" };
    exit = 2;
  }
  if (json) console.log(JSON.stringify({ mode: "offline", liveProviderTested: false, ...output }));
  else {
    console.log("Offline fixtures only. Real provider untested.");
    if (output.rows) console.table(output.rows);
    console.log(output.passed ? "PASS" : "FAIL", output.failure ?? "");
    if (exit === 2) console.log(help);
  }
  return exit;
}

if (process.env.BP_GATE_CHILD === "1") {
  const { root, options } = JSON.parse(readFileSync(0, "utf8"));
  check(resolve(process.env.HOME, "work") === process.cwd(), "isolation");
  writeFileSync(3, JSON.stringify(await exercise(root, options)));
} else {
  process.exitCode = main();
}
