import { describe, expect, it } from "vitest";
import { parseResearchReview, TaskRecordSchema, type TaskRecord } from "../index.js";

const current: TaskRecord = {
  id: "task_000001", seq: 1, created_by: "principal", assigned_to: "auditor",
  content: "Review the synthetic evidence", status: "replied", outcome: "final", created_at: 1,
  reply: "Verdict: REVISE\nRisk: high\nReport: docs/audits/task_000001-r2.md\nOpen findings: A1",
};
const parse = (reply: string) => parseResearchReview({ ...current, reply });

describe("parseResearchReview", () => {
  it("accepts only the current Auditor handoff without changing the original task", () => {
    const task = Object.freeze({ ...current, partial: false, partial_reply: "Verdict: PASS\nReport: inline" });
    expect(parseResearchReview(task)).toEqual({
      verdict: "REVISE", reportPath: "docs/audits/task_000001-r2.md", revision: 2, inline: false,
    });
    expect(task.reply).toBe(current.reply);
  });

  it.each(["PASS", "REVISE", "BLOCK"])("supports plain inline %s replies with CRLF", (verdict) => {
    expect(parse(` \t\r\n  Verdict: \t${verdict}  \r\nRisk: medium\r\n Report: inline \r\n`)).toEqual({
      verdict, reportPath: null, revision: null, inline: true,
    });
  });

  it.each([
    ["audit", null], ["a-r3-copy", null], ["a-r0", null], ["a-r001", null],
    ["a-r9007199254740991", Number.MAX_SAFE_INTEGER], ["a-r9007199254740992", null],
  ] as const)("reads the report number only for a canonical positive safe integer (%s)", (stem, revision) => {
    const path = `docs/audits/${stem}.md`;
    expect(parse(`Verdict: PASS\nReport: ${path}`)).toEqual({
      verdict: "PASS", reportPath: path, revision, inline: false,
    });
  });

  it("leaves old wire records valid, without guessing an outcome from a reply or artifacts", () => {
    const old = TaskRecordSchema.parse({ ...current, outcome: undefined });
    expect(parseResearchReview(old)).toBeNull();
    expect(parseResearchReview({
      ...current, reply: undefined, partial_reply: current.reply, artifacts: ["docs/audits/r1.md"],
    })).toBeNull();
  });

  it.each([
    { assigned_to: "principal" }, { assigned_to: "Auditor" }, { assigned_to: "auditor-shadow" },
    { status: "pending" }, { status: "cancelled" }, { partial: true }, { outcome: "partial" },
    { outcome: "blocked" },
  ] as const)("rejects non-final or other-agent records (%#)", (patch) => {
    expect(parseResearchReview({ ...current, ...patch })).toBeNull();
  });

  it.each([
    "", "PASS", "Verdict: PASS", "Verdict: ALLOW\nReport: inline", "Verdict: pass\nReport: inline",
    "Review follows\nVerdict: PASS\nReport: inline", "**Verdict: PASS**\nReport: inline",
    "Verdict: PASS with edits\nReport: inline", "Verdict: PASS\nI saw Report: inline in the notes.",
    "Verdict: PASS\nReport: inline\nVerdict: BLOCK", "Verdict: PASS\nVerdict: PASS\nReport: inline",
    "Verdict: PASS\nReport: inline\n> verdict: REVISE", "Verdict: PASS\nReport: inline\nReport: inline",
    "Verdict: PASS\nReport: inline\n**Verdict**: BLOCK", "Verdict: PASS\nReport: inline\n`Report`: docs/audits/a.md",
    "Verdict: REVISE\nReport: inline\nReport: docs/audits/demo.md", "Verdict: PASS\n~~~\nReport: inline\n~~~",
    "Verdict: PASS\nReport: inline\nreport : docs/audits/a.md", "Verdict: PASS\nReport: ",
  ])("rejects prose, absent or contradictory fields (%#)", (reply) => {
    expect(parse(reply)).toBeNull();
  });

  it.each([
    "../report.md", "/docs/audits/demo.md", "docs/audits/../demo.md", "docs/audits/sub/demo.md",
    "docs/audits/%2e%2e%2fexample.md", "docs/audits/demo%20x.md", "docs/audits/a.md?q",
    "docs/audits/a.md#x", "docs\\audits\\demo.md", "docs/audits/a.md.exe", "docs/audits/a..md",
    "docs/audits/.x.md", "docs/audits/demo.MD", "docs/audits/a b.md", "docs/audits/a.md\0",
    "docs/audits/中文.md", "docs/audits/con.md", "docs/audits/LPT2.md", "docs/audits/" + "a".repeat(253) + ".md",
    "[report](docs/audits/a.md)", "https://example.invalid/a.md", "inline.md",
  ])("keeps unsafe or unrecognized report references out of the UI (%#)", (reference) => {
    expect(parse(`Verdict: PASS\nReport: ${reference}`)).toBeNull();
  });
});
