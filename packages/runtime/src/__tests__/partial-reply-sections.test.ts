import { describe, expect, it } from "vitest";
import { buildPartialReply, extractReplyArtifacts } from "../step-budget.js";
import type { TaskRecord } from "../task-ledger.js";

const task = (over: Partial<TaskRecord> = {}): TaskRecord => ({
  id: "task_000001",
  seq: 1,
  created_by: "principal",
  assigned_to: "librarian",
  content: "find papers",
  status: "pending",
  created_at: 1,
  max_steps: 6,
  steps_used: 5,
  ...over,
});

describe("buildPartialReply uses the shared three-section parser", () => {
  it("keeps a real 【】 three-section handoff instead of replacing it", () => {
    const authored = [
      "【已完成】",
      "找到 3 篇候选，写入 docs/reports/x.md。",
      "",
      "【还差什么】",
      "引用 DOI 尚未核验。",
      "",
      "【建议下一步】",
      "在同一专家上续做核验。",
    ].join("\n");
    expect(buildPartialReply(authored, task())).toBe(authored);
  });

  it("keeps a bold/heading English handoff", () => {
    const authored = "## Done\n3 papers found.\n\n## Still missing\nDOI check.\n\n## Suggested next step\nResume.";
    expect(buildPartialReply(authored, task())).toBe(authored);
  });

  it("still wraps unstructured last text with labelled sections", () => {
    const reply = buildPartialReply("已找到 5 篇候选。", task());
    expect(reply).toContain("已完成：");
    expect(reply).toContain("已找到 5 篇候选。");
    expect(reply).toContain("还差什么：");
    expect(reply).toContain("建议下一步：");
  });
});

describe("extractReplyArtifacts boundaries", () => {
  it("extracts a path after CJK punctuation", () => {
    expect(extractReplyArtifacts("报告：docs/reports/x.md。")).toEqual(["docs/reports/x.md"]);
  });

  it("does not start inside a URL or an existing path", () => {
    expect(extractReplyArtifacts("https://example.com/docs/reports/x.md")).toEqual([]);
  });
});
