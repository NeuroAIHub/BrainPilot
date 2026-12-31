import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { resolveBundledSkillsDir } from "../materialize-skills.js";
import { deliverySuggestion } from "../tools/delivery-activation.js";

const root = resolveBundledSkillsDir()!;
const folder = "02_Cross-Domain_Foundation";

it.each([
  ["请交付配对图、能重跑的脚本和中文 Markdown 报告。", ["库内相对路径", "不能把它当作工作区路径", "不要猜路径", "新子目录", "write 各一次", "逐字保存", "停止并说明", "分工和复核"]],
  ["Give me a paired plot, a runnable script and a Markdown report.", ["library-relative paths", "not workspace paths", "Do not guess paths", "new workspace subdirectory", "write once per script", "exact text", "Stop and explain", "delegation and review"]],
] as const)("keeps both verified script digests and safe handoff instructions for %s", async (text, phrases) => {
  const hint = await deliverySuggestion(root, text);
  for (const phrase of phrases) expect(hint).toContain(phrase);
  for (const [skill, file] of [["research-delivery", "deliver.py"], ["cogsci-visualization", "plot_individuals.py"]] as const) {
    const bytes = await readFile(join(root, folder, skill, "scripts", file));
    expect(hint).toContain(file + " " + createHash("sha256").update(bytes).digest("hex"));
  }
  expect(hint).not.toContain(text);
  expect(hint).not.toContain(root);
});
