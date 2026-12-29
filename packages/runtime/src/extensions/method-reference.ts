import { expectedCoverage, selectionScope, type Coverage } from "./selection-coverage.js";
import { checkManagedPath } from "../managed-files.js";
import { rewriteLogicalPath, type ManagedPathRoots } from "../managed-path-rewrite.js";
import { isTraceReminder } from "./trace-reminder.js";

/** Model-only context. Pi clones its history before this hook; never send a
 * message, emit a tool event or mutate a user's original content. */
interface ContextMessage {
  role: string;
  content?: string | Array<{ type: string; text?: string; id?: string; name?: string; arguments?: Record<string, unknown> }>;
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  toolsAdded?: unknown[];
  display?: boolean;
  timestamp?: number;
  customType?: string;
}
interface ReferenceHooks {
  getActiveTools(): string[];
  on(event: "context", handler: (event: { messages: ContextMessage[] }) =>
    Promise<{ messages: ContextMessage[] } | void>): void;
}

// Walk only a contiguous chain of complete tool exchanges. A fresh user
// message, internal notification, compaction boundary or incomplete batch
// cannot be crossed to recover context from an earlier input.
function inputIndex(messages: ContextMessage[]): number {
  let i = messages.length - 1;
  const seen = new Set<string>();
  while (messages[i]?.role === "toolResult") {
    const results = new Map<string, string>();
    while (messages[i]?.role === "toolResult") {
      const { toolCallId, toolName } = messages[i--]!;
      if (!toolCallId || !toolName || seen.has(toolCallId)) return -1;
      seen.add(toolCallId);
      results.set(toolCallId, toolName);
    }
    const assistant = messages[i--];
    if (assistant?.role !== "assistant" || !Array.isArray(assistant.content)) return -1;
    for (const part of assistant.content) {
      if (part.type !== "toolCall") continue;
      if (!part.id || !part.name || results.get(part.id) !== part.name) return -1;
      results.delete(part.id);
    }
    if (results.size) return -1;
  }
  return messages[i]?.role === "user" ? i : -1;
}

type MatchedReference = {
  text: string;
  delivery?: "direct" | "after-lookup";
  sourceUrl: string;
  zh: boolean;
};

export type MethodContext = MatchedReference | {
  selectionNote: string;
  zh: boolean;
  multiple?: boolean;
  isPreviousInput?: (candidate: string) => boolean;
};

// A ban on commands or recomputation limits the means, not an explicit
// request to use the file tools. Only ignore an entire standalone clause
// for the veto check. Never rewrite the admitted text, path or scope.
function noteVeto(request: string) {
  const clauses = request.split(/[，。；,;\n]|\.(?=\s|$)/u).map(part => part.trim());
  const meansOnly = /^(?:请)?(?:不要|禁止|无需|不用|勿|别)(?:(?:运行|执行|使用)(?:任何)?命令|另算|重算|重新计算)$|^(?:please )?(?:do not|don['’]t|never) (?:(?:run|execute|use) (?:any )?(?:shell )?commands?|recompute|recalculate)$/iu;
  const rest = clauses.filter(part => !meansOnly.test(part));
  if (rest.length !== clauses.length && rest.some(part =>
    /不|勿|禁止|别|取消|删除|清空|如果|是否|假如|[?？]|^(?:和|或|以及)|\b(?:if|or|without|cannot|can['’]t|avoid|delete|remove|unless|skip)\b/iu.test(part))) return true;
  return /不要|不用|不需|禁止|勿|别写|不写|无需|正式|分析|统计|推断|审核|复核|审计|验证|\b(?:no|not|never|don['’]t|audit|review|formal|statistics|analysis)\b/iu.test(rest.join("\n"));
}

/** Narrow handoff for a user-requested Markdown note from supplied readings.
 * This branch cannot initiate a write, change permissions or approve a result. */
export function selectionNoteRequest(
  text: string, previous?: (candidate: string) => boolean,
): MethodContext | undefined {
  const split = text.search(/\n\n(?:A · )?【[^】\n]+本机计算】/);
  if (split < 0) return;
  const request = text.slice(0, split);
  if (!/写入|保存|另存|写成|\b(?:save|write)\b/i.test(request)
      || noteVeto(request)
      || !/读数|选段|峰峰值|时间窗|\b(?:readings|selections?|windows?|peak.to.peak)\b/i.test(request)) return;
  const paths = [...request.matchAll(/(?:^|[\s"'一-龥`])([\w.-]+(?:\/[\w.-]+)*\.md)(?=$|[\s"'一-龥`，。；,.!?])/giu)];
  const path = paths[0]?.[1];
  if (paths.length !== 1 || !path || path.split("/").some(p => p.startsWith("."))) return;
  const scope = selectionScope(request);
  return {
    selectionNote: path, zh: /\p{Script=Han}/u.test(request),
    multiple: scope !== "current", isPreviousInput: scope === "pair" ? previous : undefined,
  };
}

// Scan only the immediately preceding exchange in the same Pi projection.
// An exact internal reminder may intervene, but text alone is never authority.
function previousInput(messages: ContextMessage[], index: number, accepted?: (text: string) => boolean) {
  if (!accepted) return;
  let reminderSeen = false;
  for (let i = index - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === "assistant" || m.role === "toolResult") continue;
    if (m.role !== "user") return;
    const text = typeof m.content === "string" ? m.content
      : m.content?.length === 1 && m.content[0]?.type === "text" ? m.content[0].text : undefined;
    if (!text) return;
    if (accepted(text)) return text;
    if (reminderSeen || !isTraceReminder(text)) return;
    reminderSeen = true;
  }
}

/** Resolve the tool's managed path without searching for files or reading
 * their contents. A basename match cannot identify the session workspace. */
export function sameNotePath(file: string, path: unknown, roots?: ManagedPathRoots): boolean {
  if (typeof path !== "string" || !path || path !== path.trim() || path.includes("\0")
    || path.split(/[\\/]/).includes("..")) return false;
  if (!roots) return path === file;
  const requested = rewriteLogicalPath(file, roots);
  const target = rewriteLogicalPath(path, roots);
  if (!target.ok || !requested.ok || target.root !== "workspace" ||
      requested.root !== "workspace" || target.abs !== requested.abs) return false;
  try {
    const info = checkManagedPath(roots.cwd, target.abs);
    return !!info?.isFile() && info.nlink === 1;
  } catch {
    return false;
  }
}

function fileHint(file: string, zh: boolean, chain: ContextMessage[], coverage?: Coverage, roots?: ManagedPathRoots) {
  const replies = new Map(chain.filter(m => m.role === "toolResult").map(m => [m.toolCallId, m]));
  const fileCalls = chain.flatMap(m => m.role === "assistant" && Array.isArray(m.content) ? m.content : [])
    .filter(p => p.type === "toolCall" && ["read", "write", "edit"].includes(p.name ?? ""));
  const calls = fileCalls.filter(p => sameNotePath(file, p.arguments?.path, roots));
  const lastWrite = calls.findLastIndex(p => p.name === "write" || p.name === "edit");
  const write = calls[lastWrite];
  if (coverage?.kind === "ask") return zh
    ? "无法确认两次选段来自同一记录且条件齐全。先请用户确认或重新提供缺少的选段，不推测、不拼接其他记录。"
    : "Both selections and their common recording are not confirmed. Ask for the missing information before combining them.";
  if (!write && coverage && !fileCalls.some(p => p.name === "write" || p.name === "edit")) return zh
    ? "用户要求整理两个选段。每次选择各有前后两窗。分别核对条件、读数、差值和单位，避免把一对窗口当成两次选择。"
    : "Cover both selections. Each has its own before and after windows. Check the conditions, readings, change and units for each.";
  if (write?.name !== "write" || typeof write.arguments?.content !== "string") return;
  const written = replies.get(write.id);
  const read = calls.slice(lastWrite + 1).findLast(p => p.name === "read");
  const result = read && replies.get(read.id);
  const returned = Array.isArray(result?.content) ? result.content.map(p => p.text ?? "").join("") : result?.content;
  if (!coverage && chain.at(-1)?.toolCallId !== (read ?? write).id) return;
  if (!written || written.isError !== false || (read && (!result || result.isError !== false || returned?.trim() !== write.arguments.content.trim()))) {
    return zh ? "文件写入或读回尚未核对一致。说明缺口，不要声称已核实交付。" : "The write or readback is unconfirmed. Report the gap without claiming verified delivery.";
  }
  const title = coverage?.narrowTitle(write.arguments.content)
    ? zh ? "标题似乎只提到一个条件，提醒核对标题范围。" : " The title appears to mention one condition only. Flag its scope."
    : "";
  if (!read) {
    // A successful write only confirms the operation. The submitted text
    // can already expose a gap, but cannot establish what is on disk.
    const draft = coverage?.status(write.arguments.content);
    const check = zh
      ? "已写入用户指定的读数笔记。先用 read 读回刚才写入的同一路径，核对内容。写入本身不能证明准确。"
      : "The requested note was written. Read back the same path and check its contents before claiming accuracy.";
    if (draft === "missing") return check + (zh
      ? "提交的草稿未能确认两次选段齐全，可能漏了一次。核对后按原授权补齐并再读回；不宣称完整。"
      : " The draft appears to omit a selection. Check both, complete the authorized draft and read it back before claiming coverage.");
    if (draft === "unconfirmed") return check + (zh
      ? "提交的草稿未能确认选段覆盖完整，请核对每次选择的两窗、差值与单位，说明仍待核的部分。"
      : " Coverage of both selections is uncertain. Check their windows, changes and units and state any gaps.");
    return check + title;
  }
  const status = coverage?.status(returned ?? "");
  if (status === "unconfirmed") return zh
    ? "未能确认选段覆盖完整。请逐项检查每次选择的事件标识、前后窗、单位及差值；若仍不明确，说明待核部分，不宣称完整或改写原件。"
    : "Coverage is unclear. Check each event, both windows, units and change. Identify any uncertainty without claiming completion or rewriting the file.";
  if (status === "missing") return zh
    ? "读回后未能确认两次选段都完整。请核对前一次和当前一次各自的前后两窗、差值和单位。按原授权补齐或修正草稿并再次读回；无法确认时请说明缺口，不能宣称交付完整。"
    : "Readback does not establish coverage of both selections. Check both windows, change and units separately for each. Correct the authorized draft and read it back, or report the gap.";
  if (status === "covered") return (zh
    ? "同一文件已读回。两次选段的前后峰峰值与差值已对应。简短答复，先给原文件预览链接，注明仅作草稿，其他指标与解释未核实，保留必要审核。"
    : "The same file was read back. Both selections’ peak-to-peak values and changes match. Lead with the original preview link. Briefly note draft status, unverified interpretations and other measures. Retain required review.") + title;
  return zh ? "同一文件已读回。核对本题各次选段的条件、读数、差值和单位。一致时先给原文件预览链接并说明复核状态。独立复核前仅作草稿；有出入则说明缺口。保留必要审核。" :
    "The same file was read back. Check each selection, condition, value, difference and unit. If consistent, share the original preview link first with review status. Keep it a draft until independently checked. Report discrepancies and retain required review.";
}

type Render = (input: string, reuseOnly: boolean) => Promise<MethodContext | string | undefined>;

function deliveryHint(reference: MatchedReference, chain: ContextMessage[]) {
  if (!reference.delivery) return;
  if (reference.delivery === "after-lookup") {
    const results = chain.filter(m => m.role === "toolResult");
    if (!results.length || results.some(r => !["skill_search", "read", "find", "grep", "ls", "bash"].includes(r.toolName ?? ""))) return;
    const settled = results.some(r => r.isError === true ||
      (r.toolName === "skill_search" && Array.isArray(r.content) && r.content.some(b => b.text?.includes(reference.sourceUrl))));
    if (!settled) return;
  }
  const results = chain.filter(m => m.role === "toolResult");
  const prompt = reference.zh
    ? "先给简短结论，再给随附链接和适用边界。只说来源直接支持的内容。适用条件不证明个案已满足，不补写文件结构、步骤或参数，不声称已独立复核。"
    : "Lead with a brief answer, the supplied link and its limits. State only supported facts. Applicability does not prove the case meets the conditions. Do not add file layouts, steps or parameters or claim independent review.";
  const channel = !results.length
    ? (reference.zh ? "仅据随附的资料摘要，本次未打开网页，链接供查阅。" :
      "Only the attached notes were available. No web page was opened for this answer. The link is for reference.")
    : results.every(r => r.toolName === "skill_search")
      ? (reference.zh ? "本次只检索了本地方法资料，未打开网页。" : "Only local method notes were searched. No web page was opened.")
      : (reference.zh ? "按工具实际返回交代查到了什么。没有成功读取页面的证据就不能说已打开或核实原文。" :
        "Describe only what the tools returned. Claim page access only if a successful page read is evidenced.");
  const failed = results.some(m => m.isError);
  const gap = failed ? (reference.zh ? "补充核验未成功。请交代这项限制，保留已知依据。" : "The extra check failed. Report that limit and retain supported facts.") : "";
  return ["<bp_method_delivery>", channel, prompt, gap, "</bp_method_delivery>"].filter(Boolean).join("\n");
}

interface RequestProjection {
  on(event: "context_with_system", handler: (event: { messages: ContextMessage[] }) =>
    { messages: ContextMessage[] } | void): void;
}

/** Pi clones the transcript before firing these hooks. Only an object this
 * session just created can mark an answer-only request. Text in a user's
 * message, a tool response or a saved transcript cannot act as a marker. */
export function methodReferenceExtensions(render: Render, roots?: ManagedPathRoots) {
  const ready = new WeakSet<ContextMessage>();
  const project = (pi: RequestProjection) => {
    pi.on("context_with_system", ({ messages }) => {
      if (!messages.some(message => ready.has(message))) return;
      return { messages: messages.map(message => message.role === "system" && message.toolsAdded
        ? { ...message, toolsAdded: [] } : message) };
    });
  };
  return [makeMethodReferenceExt(render, ready, roots), project];
}

export function makeMethodReferenceExt(
  render: Render, ready?: WeakSet<ContextMessage>, roots?: ManagedPathRoots,
): (pi: ReferenceHooks) => void {
  return (pi) => {
    pi.on("context", async ({ messages }) => {
      if (!pi.getActiveTools().includes("skill_search")) return;
      const index = inputIndex(messages);
      if (index === -1) return;
      const current = messages[index]!;
      const text = typeof current.content === "string" ? current.content
        : current.content?.filter(p => p.type === "text").map(p => p.text).join("\n");
      if (!text) return;
      try {
        const reference = await render(text, index !== messages.length - 1);
        if (!reference || !pi.getActiveTools().includes("skill_search")) return;
        if (typeof reference !== "string" && "selectionNote" in reference) {
          const active = pi.getActiveTools();
          if (!active.includes("read") || !active.includes("write")) return;
          const coverage = reference.multiple
            ? expectedCoverage(text, previousInput(messages, index, reference.isPreviousInput)) : undefined;
          const hint = fileHint(reference.selectionNote, reference.zh, messages.slice(index + 1), coverage, roots);
          if (!hint) return;
          const origin = reference.zh
            ? "系统自查，勿归因给用户或复述提示。"
            : "System check. Do not quote it or attribute it to the user.";
          const limits = coverage?.kind !== "check" ? "" : reference.zh
            ? "标题应涵盖两个条件。变化量有单位、比值无单位，不能混用，避免重复说明。仅凭峰峰值或与 RMS 的比值不能判断波形形态，发现此类推断要指出局限。"
            : " The title should cover both conditions. Changes have units, ratios do not. Keep them distinct and avoid repetition. Flag any waveform shape inferred from peak-to-peak values or their ratio to RMS alone.";
          return { messages: [...messages, {
            role: "custom", customType: "brainpilot-note-check", display: false,
            content: [{ type: "text", text: `<bp_note_check>\n${origin}${limits}\n${hint}\n</bp_note_check>` }], timestamp: current.timestamp,
          }] };
        }
        const body = typeof reference === "string" ? reference : reference.text;
        const hint = typeof reference === "string" ? undefined : deliveryHint(reference, messages.slice(index + 1));
        const note: ContextMessage = {
          role: "custom", customType: "brainpilot-method-reference", display: false,
          content: [{ type: "text", text: hint ? body + "\n" + hint : body }], timestamp: current.timestamp,
        };
        if (hint) ready?.add(note);
        return { messages: [...messages.slice(0, index + 1), note, ...messages.slice(index + 1)] };
      } catch {
        // Missing, edited, or unreadable references must never block a reply.
        return;
      }
    });
  };
}
