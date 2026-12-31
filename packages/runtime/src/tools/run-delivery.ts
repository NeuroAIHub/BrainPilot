import { createHash, randomBytes } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { checkManagedPath, openManagedFile } from "../managed-files.js";
import type { SystemTool, SystemToolResult } from "../types.js";
import type { deliverySaver } from "./save-delivery-scripts.js";
import { PairedDeliveryError, runPairedDelivery, type PairedDeliveryJob } from "./delivery-runner.js";

type Options = Pick<PairedDeliveryJob, "csv" | "id" | "group" | "time" | "before" | "after" | "value" | "lang" | "unit" | "version" | "synthetic">;
type Output = Awaited<ReturnType<typeof runPairedDelivery>>;
export type CompletedDelivery = { options: Options; result: Output; reviewVersion?: string };
type Intent = { csv?: string; prior?: CompletedDelivery; synthetic: boolean; unit?: string };
type Turn = {
  goal: object; intent: Intent; signal: AbortSignal; existing: Set<string>;
  done(value: CompletedDelivery, proof: DeliveryProof): void;
  job?: { key: string; promise: Promise<Output> };
  reviewVersion?: string;
};

const filename = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,119}\.csv$/iu;
const version = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const fields = ["id", "group", "time", "before", "after", "value"] as const;
const required = ["csv", ...fields, "lang", "version"];
const contract = "One flat run_delivery object only. Required strings: csv (relative path), id, group, time, value (exact headers), "
  + "before, after (distinct time values), lang (zh or en), version (fresh directory name, ASCII letter first, letters/digits/_/-, max 40). "
  + "Optional: synthetic (boolean), unit (string, only if explicit). No other fields.";
const expected = ["figure.png", "figure.csv", "report.md", "deliver.py", "plot_individuals.py"];
const reviewPaths = (dir: string) => expected.slice(1).map(name => dir + "/" + name);

function reviewInstruction(lang: Options["lang"]) {
  return lang === "zh"
    ? "请核对本版报告、汇总表及两个脚本的一致性。未提交原始数据与图片，不能据此评定原数据和图片。"
    : "Check consistency across this report, summary table and both scripts. The original data and image were not submitted and cannot be assessed here.";
}

// Reject mixed targets before Pi can coerce values, and again on direct tool calls.
function checkVersionRequest(args: Record<string, unknown>) {
  const scopes = args.review_scopes;
  if (args.to !== "auditor" || typeof args.content !== "string" || !args.content.trim()
      || /[\\/]/.test(args.content) || typeof args.review_delivery_version !== "string"
      || !args.review_delivery_version || Object.keys(args).some(key =>
        !["to", "content", "review_delivery_version", "review_scopes"].includes(key))
      || (Object.hasOwn(args, "review_scopes") && (!Array.isArray(scopes) || scopes.length !== 2
        || !scopes.includes("data") || !scopes.includes("methods")))) {
    throw new Error("Use the exact short dispatch_task request from run_delivery. No other targets, files or scopes.");
  }
}

// This adapter is installed only on the eligible Principal's existing guarded dispatch tool.
export function withDeliveryReview(tool: SystemTool): SystemTool {
  return {
    ...tool,
    description: tool.description + " For a run_delivery draft, prefer its short review_delivery_version request instead of the other targets.",
    parameters: { ...tool.parameters, properties: {
      ...tool.parameters.properties as Record<string, unknown>,
      review_delivery_version: { type: "string", description: "Explicitly submit this run_delivery receipt's four texts (report, summary CSV and two scripts) to auditor for data and methods checks. Use its exact version identifier, not the directory. No original data or PNG. Never combine review targets." },
    } },
    prepareArguments(input) {
      if (input && typeof input === "object" && Object.hasOwn(input, "review_delivery_version")) {
        checkVersionRequest(input as Record<string, unknown>);
      }
      return tool.prepareArguments ? tool.prepareArguments(input) : input;
    },
  };
}

export function deliveryVersionText(args: Record<string, unknown>, receipt?: CompletedDelivery) {
  checkVersionRequest(args);
  if (!receipt?.reviewVersion || args.review_delivery_version !== receipt.reviewVersion) {
    throw new Error("No matching run_delivery receipt for this task. Keep the result as a draft.");
  }
  // Human-readable content is a routing note only. Never pass caller paths to reviewers.
  return reviewInstruction(receipt.options.lang) + "\n\n" + reviewPaths(receipt.options.version).join("\n");
}

// Never infer authority from an arbitrary file reference in a draft.
export function deliveryReviewPaths(text: string, receipt?: CompletedDelivery): string[] | undefined {
  if (!receipt || !/[\\/](?:figure\.(?:csv|png)|report\.md|deliver\.py|plot_individuals\.py)\b/i.test(text)) return;
  const paths = reviewPaths(receipt.options.version);
  const lines = text.trim().split(/\r?\n/);
  const item = (line: string) => line.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/^\x60([^\x60]+)\x60$/, "$1");
  const submitted = lines.splice(-paths.length).map(item);
  // File names in prose and counts like 2/3 do not add evidence.
  const draft = lines.join("\n").trim();
  if (!draft || !paths.every(path => submitted.includes(path))
      || /[\\/]|\]\s*\(|\b(?:data|file|https?|mailto):/i.test(draft.replace(/\d+\s*\/\s*\d+/g, ""))
      || lines.some(line => /^(?:\.|[\w.-]+\.[a-z][\w-]*$)/i.test(item(line)))) {
    throw new Error("Submit the exact draft without links or other files, then the four paths from this run_delivery, one per line.");
  }
  return paths;
}

// A live in-memory witness for the producer's six files. Only the four text
// outputs may be submitted. Neither the CSV input nor the PNG is a review input.
export interface DeliveryProof {
  unchanged(): boolean;
  verify(): Promise<boolean>;
}

const fail = (stage: string, exitCode: number | null = null): SystemToolResult => ({
  isError: true, content: [{ type: "text", text: JSON.stringify({ status: "failed", stage, exitCode }) }],
});

// The only handoff across user turns is a receipt, never execution authority.
export function deliveryIntent(input: string, prior?: CompletedDelivery): Intent | undefined {
  const header = /^\[?(?:本次对话附件|Conversation attachments)(?:[（(][^\n）)]*[）)])?[:：]\s*([^\]\n]+)\]?\r?\n\r?\n/iu.exec(input);
  const request = input.slice(header?.[0].length ?? 0);
  if (request.length > 1200 || /(?:不|不要|无需|禁止|勿|别|暂停|先别).{0,15}(?:运行|执行|写入|保存|生成|出图|调用)|只读|只给代码|仅给脚本|不落盘|翻译|举例|审核|如何|\b(?:read.only|inline only|how to|review|translate|(?:not|never|without|don['’]t|no).{0,18}(?:run(?:ning)?|execut\w*|writ\w*|sav\w*|tools?|files?))\b/iu.test(request)) return;
  if (!header && prior && /更正|修正|改为|改成|correct|revise/i.test(request)
      && /另存|新版本|保留原|save.{0,12}(new|separate)|keep.{0,12}original/i.test(request)
      && /重(?:新)?(?:出图|画|绘图)|更新.{0,6}图|replot|regenerate.{0,12}(plot|figure)/i.test(request)
      && /脚本|script/i.test(request) && /结果|报告|简报|markdown|results?|report/i.test(request)) {
    return { prior, synthetic: !!prior.options.synthetic, unit: prior.options.unit };
  }
  if (!header || !filename.test(header[1]!)) return;
  const csv = header[1]!;
  const synthetic = /^synthetic[-_]/i.test(csv) || /合成(?:数据|样例|示例)|\bsynthetic\b/i.test(request);
  // Accept a user-specified measurement only, never infer one from an ID or a design unit.
  const unit = /(?:单位(?:为|是|[:：=])|\bunits?\s*[:=])\s*([a-zµμ][a-zµμ0-9/²³^_-]{0,23})(?=\s|[,.，。;；]|$)/iu.exec(request)?.[1];
  return { csv: ".attachments/" + csv, synthetic, unit };
}

// Pi's default validator can coerce values and echo the entire rejected object.
// Reject before that boundary. Never rewrite or drop arguments.
function validShape(input: unknown): input is Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const args = input as Record<string, unknown>;
  return Reflect.ownKeys(args).every(k => typeof k === "string" && (required.includes(k)
    || (k === "unit" && typeof args.unit === "string") || (k === "synthetic" && typeof args.synthetic === "boolean")))
    && required.every(k => Object.hasOwn(args, k) && typeof args[k] === "string")
    && (args.lang === "zh" || args.lang === "en") && typeof args.version === "string" && version.test(args.version);
}

function invalid() {
  return JSON.stringify({ status: "failed", stage: "invalid_request", exitCode: null,
    guidance: "This call did not run. " + contract + " Check the authorized CSV, visits, and saved instructions. "
      + "Correct only this rejected request within the original authorization. Never retry an uncertain result or use a shell fallback." });
}

function parse(args: Record<string, unknown>, turn: Turn): Options | undefined {
  if (!validShape(args)) return;
  const { csv, lang, unit, synthetic } = args;
  const intent = turn.intent;
  if (typeof csv !== "string" || (lang !== "zh" && lang !== "en") ||
      typeof args.version !== "string" || !version.test(args.version) ||
      (unit !== undefined && unit !== intent.unit) || (synthetic !== undefined && synthetic !== intent.synthetic)) return;
  if (intent.prior) {
    if (!filename.test(csv) || turn.existing.has(csv) || csv === intent.prior.options.csv ||
        fields.some(k => args[k] !== intent.prior!.options[k])) return;
  } else if (csv !== intent.csv) return;
  if (fields.some(k => typeof args[k] !== "string" || !/^[\p{L}\p{N}_][\p{L}\p{N}_ .()-]{0,63}$/u.test(args[k] as string))
      || args.before === args.after || new Set([args.id, args.group, args.time, args.value]).size !== 4) return;
  return { csv, id: String(args.id), group: String(args.group), time: String(args.time), value: String(args.value),
    before: String(args.before), after: String(args.after), lang, version: args.version,
    unit: unit === undefined ? undefined : intent.unit, synthetic: intent.synthetic };
}

export function createRunDelivery(root: string, workspace: string, saver: ReturnType<typeof deliverySaver>, enabled: () => boolean, canReview = () => false) {
  let turn: Turn | undefined;
  const live = (t: Turn) => turn === t && !t.signal.aborted && enabled() && saver.current() === t.goal;
  async function fileDigest(path: string, limit = 16 * 1024 * 1024) {
    const handle = await openManagedFile(root, join(workspace, path));
    try {
      const st = await handle.stat();
      if (st.nlink !== 1 || !st.size || st.size > limit) throw Error();
      return createHash("sha256").update(await handle.readFile()).digest("hex");
    } finally { await handle.close(); }
  }
  async function verified({ options, result }: CompletedDelivery) {
    if (result.exitCode !== 0 || result.files.length !== expected.length ||
        result.inputSha256 !== await fileDigest(options.csv)) return false;
    for (const name of expected) {
      const path = options.version + "/" + name;
      const artifact = result.files.find(f => f.path === path);
      if (!artifact || artifact.sha256 !== await fileDigest(path)) return false;
    }
    return true;
  }

  function reviewProof(receipt: CompletedDelivery): DeliveryProof {
    const paths = [receipt.options.csv, ...receipt.result.files.map(f => f.path)];
    const identity = () => paths.map(path => {
      const s = checkManagedPath(root, join(workspace, path));
      if (!s?.isFile() || s.nlink !== 1 || !(s.mode & 0o444)) throw Error();
      return [s.dev, s.ino, s.size, s.mode, s.mtimeMs, s.ctimeMs].join(":");
    }).join("|");
    const original = identity();
    const unchanged = () => {
      try { return original === identity(); } catch { return false; }
    };
    return { unchanged, verify: async () => unchanged() && await verified(receipt) && unchanged() };
  }

  const tool: SystemTool = {
    name: "run_delivery",
    description: "Run the paired CSV workflow only after save_delivery_scripts, before delegation. Read the CSV first. Pass only the listed fields in one flat object. Never add kind, description, label_ids, commands, script paths or output paths. Returns a draft and optional reviewRequest arguments, never a review verdict. After checking the results, the Principal can submit the whole reviewRequest unchanged in a separate dispatch_task call.",
    parameters: { type: "object", additionalProperties: false, required: [...required],
      properties: {
        csv: { type: "string", description: "Exact workspace-relative CSV path. Use .attachments/ plus the current attachment filename, or the new root filename for an authorized correction." },
        id: { type: "string", description: "Exact CSV header for the individual identifier." },
        group: { type: "string", description: "Exact CSV header for group membership." },
        time: { type: "string", description: "Exact CSV header for the visit column." },
        before: { type: "string", description: "Exact first-visit cell value from the time column." },
        after: { type: "string", description: "Exact second-visit cell value from the time column." },
        value: { type: "string", description: "Exact CSV header for the numeric measurement." },
        lang: { type: "string", enum: ["zh", "en"], description: "Report language, zh or en only." },
        unit: { type: "string", description: "Optional measurement unit explicitly supplied by the user. Omit if uncertain." },
        synthetic: { type: "boolean", description: "Boolean true for known synthetic data. Omit if unspecified." },
        version: { type: "string", pattern: version.source, description: "New single directory name, never a path. Start with an ASCII letter, then only letters, digits, underscores or hyphens. Maximum 40 characters." },
      } },
    prepareArguments(input) {
      if (!validShape(input)) throw new Error(invalid());
      return input;
    },
    async execute(args) {
      const t = turn;
      if (!t || !live(t)) return fail("permission_denied");
      const options = parse(args, t);
      if (!options) return { isError: true, content: [{ type: "text", text: invalid() }] };
      let stage = "scripts_invalid";
      try {
        const scriptsDirectory = await saver.savedDirectory(t.goal);
        if (!scriptsDirectory || !live(t)) return fail("scripts_invalid");
        const key = JSON.stringify(options);
        stage = "input_invalid";
        const input = await fileDigest(options.csv, 1024 * 1024);
        const prior = t.intent.prior;
        if (prior && (!await verified(prior) || input === prior.result.inputSha256)) return fail("input_changed");
        const authorized = async () => live(t) && await saver.savedDirectory(t.goal) === scriptsDirectory
          && input === await fileDigest(options.csv, 1024 * 1024) && (!prior || await verified(prior)) && live(t);
        if (!live(t)) return fail("cancelled");
        // Reserve before the runner can yield. Different parameters cannot join the first job.
        if (t.job && t.job.key !== key) return fail("already_attempted");
        const repeat = !!t.job;
        stage = "execution_failed";
        const result = await (t.job ??= { key, promise: runPairedDelivery({
          ...options, root, workspace, scriptsDirectory, signal: t.signal, authorized,
        }) }).promise;
        if (result.exitCode !== 0) return fail("script_failed", result.exitCode);
        stage = "verification_failed";
        const receipt = { options, result };
        const proof = reviewProof(receipt);
        if (result.inputSha256 !== input || !await proof.verify() || !await authorized() || !proof.unchanged()) {
          return fail("verification_failed", result.exitCode);
        }
        // A directory name can recur across sessions. Only a successful run mints a
        // review identifier. Repeated calls for the same job keep that identifier.
        const reviewVersion = canReview() ? (t.reviewVersion ??= options.version + "-" + randomBytes(8).toString("hex")) : undefined;
        t.done({ ...receipt, reviewVersion }, proof);
        const files = result.files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 }));
        const paths = reviewPaths(options.version).join("\n");
        const review = reviewInstruction(options.lang);
        const versionReviewRequest = reviewVersion && { to: "auditor", content: options.lang === "zh" ? "核对本版四份文本" : "Check this version's four texts",
          review_delivery_version: reviewVersion };
        const submit = versionReviewRequest
          ? "For independent review, call dispatch_task once with versionReviewRequest as the complete argument object. "
            + "This authorizes only the four texts below for data and methods checks. Do not wrap it, add paths or mix targets."
          : "No version review is available. Keep this result as a draft.";
        const text = JSON.stringify({ status: repeat ? "already_completed" : "completed", exitCode: result.exitCode,
          version: options.version, inputSha256: result.inputSha256, files,
          verifiedReplay: { exitCode: 0, fromDeliveredCopy: true, identicalFiles: files.length },
          versionReviewRequest,
          reviewRequest: { to: "auditor", content: review, review_text: review + "\n\n" + paths, review_scopes: ["data", "methods"] },
          nextStep: `The tool already reran the delivered copy and verified identical files. Do not repeat with bash or cp or alter the files. Use read on ${options.version}/figure.csv and ${options.version}/report.md to check the numbers. No review has started. ${submit} Original data and image remain unchecked. If not approved, return a draft and explain gaps. Do not reword and resubmit without new evidence.\n\n${paths}`,
        });
        return { content: [{ type: "text", text }] };
      } catch (e) {
        if (e instanceof PairedDeliveryError) return fail(e.code, e.exitCode);
        return fail(t.signal.aborted ? "cancelled" : stage);
      }
    },
  };
  return {
    tool,
    admit(goal: object, intent: Intent, signal: AbortSignal, done: Turn["done"]) {
      if (goal === turn?.goal) return;
      if (!checkManagedPath(root, workspace)?.isDirectory()) return;
      const existing = new Set(intent.prior ? readdirSync(workspace) : []);
      const admitted = turn = { goal, intent, signal, existing, done };
      saver.setRunUsage(goal, () => {
        if (!live(admitted)) return;
        const input = intent.csv ? "Use csv " + JSON.stringify(intent.csv) + ". "
          : "Use the newly saved corrected CSV filename at the workspace root. Keep the prior headers and visits. ";
        return "Both files are saved. Before delegation, read the CSV and call run_delivery. " + contract + " "
          + input + (intent.synthetic ? "Use synthetic true. " : "Omit synthetic. ")
          + "Do not pre-create the directory or use bash or cp, even on errors. Check the receipt before review.";
      });
    },
  };
}
