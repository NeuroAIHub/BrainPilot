import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { matchesResearchDelivery } from "./delivery-intent.js";

const delivery = "02_Cross-Domain_Foundation/research-delivery";
const plotting = "02_Cross-Domain_Foundation/cogsci-visualization";
const reviewed = [
  [delivery, "SKILL.md", "9b46fa0814408838f4af286c206bfc05fe24f2015b6d1a1ebbb002f59ad433e1"],
  [delivery, "scripts/deliver.py", "8162e423243a9b49655ab01cffd3613e83f1acfc0105a6137dabb7b203344612"],
  [delivery, "references/sources.md", "489d394aa65adc036bde92029fd787017dd795893ebaedbcddc9fb282c6a469c"],
  [delivery, "examples/synthetic-theta.csv", "6f3e3fcb2e856ca13018e8d3f13a03cb35e0a3e1c26845956d77f70562efccfd"],
  [plotting, "SKILL.md", "da48c0584004bbd8e78174ab05e8ca1cbc3acbcd969457f66460068808abd302"],
  [plotting, "scripts/plot_individuals.py", "e04649fd862067fc3fd1c7442538018732bab9afe94efb717ca02605300eff09"],
] as const;

// A routing hint is narrower than a skill lookup. Require the whole bundle
// of deliverables and never treat transport labels or quoted tasks as orders.
function pairedRequest(text: string): boolean {
  // A requested workflow takes precedence, even when its name is in backticks.
  const request = text.normalize("NFKC").toLowerCase();
  if (/\b(?:r|rscript|ggplot2?|matlab|julia|prism|stata|spss|seaborn)\b/.test(request)
    || /(?:沿用|我(?:们)?的|已有|现有|原来|自带|指定).{0,12}(?:流程|脚本|代码|方法)|\b(?:my|our|existing|provided|original|custom)\b.{0,24}\b(?:scripts?|pipeline|workflow|code|method)\b/.test(request)
    || /(?:禁用|别用|不要|不用|不使用).{0,12}(?:内置|自带|python|matplotlib)|\b(?:skip|avoid|without|not|never)\b.{0,20}\b(?:built.in|workflow|python|matplotlib)\b/.test(request)) return false;
  const q = request
    .replace(/“[^”]*”|「[^」]*」|"[^"]*"|`[^`]*`/gu, "");
  if (!q || q.length > 1200 || /本机计算】|翻译|改写|润色|复核|审查|审核|审计|如何|举例|只改|仅改|只用|仅用|只使用|仅使用|指定方法|\b(?:translate|rewrite|proofread|review|audit|example|how to|only use|use only|instead of|rather than)\b/.test(q)) return false;
  if (/(?:不要|不用|无需|不必|禁止|勿|别|不需要|不许|不使用|不调用|不查).{0,18}(?:工具|技能|检索|方法|脚本|报告|代码|画图|配对图|markdown|skill|research.delivery)|\b(?:no|not|never|don['’]t|without|skip|avoid)\b.{0,40}\b(?:tools?|skills?|scripts?|reports?|code|plots?|figures?|markdown|research.delivery)\b/.test(q)) return false;
  return matchesResearchDelivery(q) && /配对|基线.{0,12}随访|\bpaired\b|baseline.{0,20}follow[ -]?up/.test(q)
    && /图|画出|\b(?:plots?|figures?|charts?|plotting)\b/.test(q)
    && /脚本|代码|\b(?:scripts?|code)\b/.test(q) && /重跑|复跑|复现|复算|重新运行|\b(?:rerun|rerunnable|reproducible|runnable|regenerate)\b/.test(q)
    && /markdown|报告|简报|一页.{0,6}结果|\b(?:reports?|briefs?)\b/.test(q);
}

export const deliveryScripts = [reviewed[1], reviewed[5]].map(([id, file, sha256]) => ({
  relativePath: id + "/" + file, name: file.slice("scripts/".length), sha256,
}));

export const deliveryInScope = (allowed?: ReadonlySet<string>) =>
  !allowed || (allowed.has(delivery) && allowed.has(plotting));

async function verifiedFile(root: string, skill: string, path: string, digest: string) {
  let dir = root;
  const parts = (skill + "/" + path).split("/");
  if (!(await lstat(dir)).isDirectory()) return false;
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part);
    if (!(await lstat(dir)).isDirectory()) return false;
  }
  const file = join(dir, parts.at(-1)!);
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 64 * 1024) return false;
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const current = await handle.stat();
    if (current.dev !== stat.dev || current.ino !== stat.ino || current.nlink !== 1) return false;
    const bytes = await handle.readFile();
    const actual = createHash("sha256").update(bytes).digest("hex");
    // Some upgrades retain the original v0.2.3 guide. Script hashes never vary.
    const oldGuide = skill === plotting && path === "SKILL.md" &&
      actual === "695a448af7a0e90a206a2d30656bc77974d0dbf7b20a189c33da9bf3143eb05a";
    return actual === digest || oldGuide ? bytes : false;
  } finally { await handle.close(); }
}

export async function reviewedDeliveryScripts(root: string): Promise<Buffer[] | undefined> {
  const scripts: Buffer[] = [];
  for (const [id, file, digest] of reviewed) {
    const bytes = await verifiedFile(root, id, file, digest);
    if (!bytes) return;
    if (file.startsWith("scripts/")) scripts.push(bytes);
  }
  return scripts;
}

/** Returns only fixed, ephemeral guidance. No file text or user input is interpolated. */
export async function deliverySuggestion(root: string, input: string, allowed?: ReadonlySet<string>, saveTool = false, run?: { correction: boolean; synthetic: boolean }) {
  const request = input.replace(/^\[(?:Conversation attachments|本次对话附件)[^\]]*\]\s*/iu, "");
  if (!deliveryInScope(allowed) || (!run?.correction && !pairedRequest(request))) return;
  if (/(?:不要|不许|禁止|勿|不用|别|无需|不需要|不能).{0,20}(?:保存|落盘|写入|写文件|创建|生成文件)|只读|仅在对话|\b(?:read.only|inline only|(?:no|without|not|never|don['’]t).{0,20}(?:writ|sav|creat|files?))/iu.test(request)) return;
  try {
    if (!await reviewedDeliveryScripts(root)) return;
  } catch { return; }
  if (!deliveryInScope(allowed)) return;
  const read = 'skill_search(mode="browse", relative_path="' + delivery + '/SKILL.md")';
  if (saveTool) {
    const paths = deliveryScripts.map(s => s.relativePath).join("\n");
    if (run) {
      return /\p{Script=Han}/u.test(request)
        ? (run.correction ? "本轮更正要保留原始表和旧成果。核对原表后，仅用 write 将更正后的 CSV 另存到工作区根目录的新文件名。本轮重新检索并保存脚本。"
          : "本轮仅用用户指定的附件 .attachments/原文件名.csv，先用 read 核实列名和时间标签。")
          + `主助手委派前，先用 ${read} 阅读说明，再用 skill_search 的 browse 逐一读取并核对两份原文：\n${paths}\n`
          + "然后单独调用 save_delivery_scripts({})。保存成功且用户允许执行时，单独调用 run_delivery，传 csv 相对路径、id/group/time/value 列名、before/after 标签、lang 和不存在的单层 version 名。"
          + (run.synthetic ? "合成数据请传 synthetic=true。" : "未说明的单位不要推测。")
          + "不要用 shell、复制或重写脚本、预建目录。核对退出码、文件和数字后，依照分工提交该版重要结果独立复核。失败即停并说明。"
        : (run.correction ? "Preserve the original table and outputs. Use write only to save the corrected CSV under a fresh workspace basename. Read and save both scripts again. "
          : "Use read to check the single authorized CSV in .attachments/ and its visit labels. ")
          + `Before delegating, the principal should use ${read}, then browse and inspect both scripts via skill_search:\n${paths}\n`
          + "Call save_delivery_scripts({}) separately. After success and with permission to run, call run_delivery with csv, id/group/time/value columns, before/after labels, lang and a fresh version name. "
          + (run.synthetic ? "Use synthetic=true. " : "Do not guess units. ")
          + "Do not use shell commands, copy or rewrite scripts, or pre-create the output. Check the exit code, files and numbers before delegating independent review. Stop and explain any failure.";
    }
    return /\p{Script=Han}/u.test(request)
      ? `主助手在委派前先用 ${read} 阅读说明，再逐份用 skill_search(mode="browse", relative_path=对应路径) 读取并检查以下脚本全文：\n${paths}\n`
        + "用户授权且数据适用时，单独调用 save_delivery_scripts({}) 保存两份原件。不要用 write 重抄、cp、重定向或占位符。只用返回的工作区相对路径。失败就停止并说明。"
        + "保存不代表执行。按既有分工和复核要求交接路径与摘要，获准后另行运行并用交付副本重跑，核对图表和报告。改数另存，保留原件。"
      : `Before delegating, the principal should use ${read}, then read and inspect each full script with skill_search in browse mode at these relative paths:\n${paths}\n`
        + "If authorized and applicable, call save_delivery_scripts({}) separately to save both originals. Do not transcribe with write, use cp, redirects or placeholders. Use only the returned workspace paths. Stop and explain any failure. "
        + "Saving does not run code. Keep required delegation and review, pass on paths and hashes, then run separately if authorized. Rerun the delivered copies, verify figures and reports, and preserve old revisions.";
  }
  return /\p{Script=Han}/u.test(request)
    ? "建议先用 " + read + " 查阅研究交付方法。保留原有分工和复核要求，可把方法交给负责者。"
      + "skill_search 返回脚本文本和库内相对路径，不能把它当作工作区路径或 shell 文件名。不要猜路径、用 cp、删除旧文件、改权限或自行重写脚本。"
      + "仅在数据适用、用户已授权且工具可用时，逐份读取并检查两份脚本全文。确认目标不存在后，在工作区同一个全新子目录用 write 各一次，逐字保存原文（含换行）。"
      + `核对保存文件的 SHA-256：deliver.py ${reviewed[1][2]}，plot_individuals.py ${reviewed[5][2]}。`
      + "目标已存在、校验不符或任一步失败就停止并说明。核对通过后用交付副本重跑，检查图表和报告。数据改动时另存新版，保留原件。"
    : "Consider reading the research delivery guide with " + read + ". Keep required delegation and review. Share the method with the assigned expert when appropriate. "
      + "skill_search returns script text and library-relative paths, not workspace paths or shell filenames. Do not guess paths, use cp, delete files, change permissions or rewrite scripts. "
      + "Only if authorized by the user, applicable to the data and supported by available tools, retrieve and inspect both scripts in full. Check that the destination is absent. Use write once per script to save the exact text, including newlines, together in a new workspace subdirectory. "
      + `Verify saved SHA-256 values: deliver.py ${reviewed[1][2]}, plot_individuals.py ${reviewed[5][2]}. `
      + "Stop and explain if the destination exists, a digest differs or any step fails. Once verified, rerun the delivered copies and check the figure and report. Preserve prior outputs when data change.";
}
