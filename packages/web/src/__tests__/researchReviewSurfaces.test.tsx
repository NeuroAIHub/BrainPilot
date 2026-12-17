import { describe, expect, it, vi, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { TaskRecord } from "@brainpilot/protocol";
import type { AuditReport } from "../contracts/backend";
import { TaskResultCard } from "../components/chat/TaskResultCard";
import { AuditReportsPanel } from "../components/session/AuditReportsPanel";
import { ReviewNotice, resolveReviewNotice } from "../components/files/ReviewNotice";
import { translate, type TranslateVars } from "../i18n/translate";

const locale = vi.hoisted(() => ({ current: "zh-CN" as "zh-CN" | "en-US" }));
const audits = vi.hoisted(() => vi.fn<(sessionId: string) => Promise<AuditReport[]>>());
vi.mock("../utils/api", () => ({ api: { sessions: { getAuditReports: audits } } }));
vi.mock("../i18n/useT", () => ({
  useT: () => (key: string, vars?: TranslateVars) => translate(locale.current, key, vars),
}));
const t = (key: string, vars?: TranslateVars) => translate(locale.current, key, vars);
const path = "docs/audits/study-r2.md";
const receipt = (verdict: string, ref = path, seq = 2): TaskRecord => ({
  id: "task_" + seq, seq, assigned_to: "auditor", created_by: "principal",
  content: "Check references", status: "replied", outcome: "final", partial: false,
  created_at: 1000, completed_at: 1000 + seq,
  reply: `Verdict: ${verdict}\nRisk: medium\nReport: ${ref}\nScope: draft only`,
});
const markup = (task: TaskRecord) => renderToStaticMarkup(<TaskResultCard task={task} showFinal />);
const summary = (html: string) => html.match(/<summary[^>]*>(.*?)<\/summary>/s)?.[1] ?? "";

describe.each(["zh-CN", "en-US"] as const)("review handoff (%s)", (lang) => {
  it.each(["PASS", "REVISE", "BLOCK"])("shows %s and a report number without replacing the original reply", verdict => {
    locale.current = lang;
    const task = receipt(verdict);
    const html = markup(task);
    const verdictLabel = t("chat.taskResult.review." + verdict.toLowerCase());
    expect(summary(html)).toContain(verdictLabel);
    expect(summary(html)).toContain("R2");
    expect(html).toContain(t("chat.taskResult.review.verifyNote"));
    expect(html).toContain(task.reply);
    expect(html).not.toMatch(/<details[^>]*\sopen|<button|<a\s/);
    expect(summary(html)).not.toContain("Scope: draft only");
  });

  it("supports an inline reply without manufacturing a report number", () => {
    locale.current = lang;
    const html = markup(receipt("BLOCK", "inline"));
    expect(summary(html)).toContain(t("chat.taskResult.review.block"));
    expect(summary(html)).not.toMatch(/R\d+/);
    expect(html).toContain("Report: inline");
  });

  it("never infers a current verdict from the report text or file name", () => {
    locale.current = lang;
    const html = renderToStaticMarkup(
      <ReviewNotice relativePath={path} tasks={[receipt("REVISE")]} text="Verdict: PASS" />,
    );
    expect(html).toContain('role="note"');
    expect(html).toContain(t("files.review.reportRevision", { n: 2 }));
    expect(html).toContain(t("files.review.verifySource").replace(/'/g, "&#x27;"));
    for (const key of ["pass", "revise", "block"]) {
      expect(html).not.toContain(t("chat.taskResult.review." + key));
    }
  });
});

describe("workspace preview ownership", () => {
  it.each(["# Plan\n\nVersion: V3", "**Revision** 4", "版本：V2", "# 草稿", "Status: Draft"])(
    "marks a versioned or draft opening without a review ledger (%s)", text => {
      expect(resolveReviewNotice("docs/plan.md", undefined, text)).toEqual({ kind: "notCompared" });
    },
  );
  it("treats reports separately from unreviewed documents in the same conversation", () => {
    const tasks = [receipt("PASS")];
    expect(resolveReviewNotice(path, tasks, "")).toEqual({ kind: "report", matched: true, revision: 2 });
    expect(resolveReviewNotice("docs/plan.md", tasks, "Protocol")).toEqual({ kind: "notCompared" });
    expect(resolveReviewNotice("docs/plan.md", [], "Verdict: PASS")).toBeNull();
    expect(resolveReviewNotice("docs/plan.md", [], "A".repeat(700) + "\nVersion 2")).toBeNull();
    for (const name of ["notes.md", "/data/docs/study-r2.md", "docs/audits/r2.csv"]) {
      expect(resolveReviewNotice(name, tasks, "Version 3")).toBeNull();
    }
  });
  it("withholds report numbers for ambiguous, unbound and edited files", () => {
    const task = receipt("PASS");
    for (const tasks of [[], [receipt("PASS", "inline")], [task, receipt("REVISE", path, 3)]]) {
      expect(resolveReviewNotice(path, tasks, "PASS")).toEqual({ kind: "report", matched: false, revision: null });
    }
    expect(resolveReviewNotice(path, [task], "PASS", true)).toEqual({ kind: "report", matched: false, revision: null });
  });
  it("ignores non-auditor handoffs and malformed or conflicting report lines", () => {
    const task = receipt("PASS");
    const invalid = [
      { ...task, assigned_to: "analyst" },
      { ...task, partial: true },
      { ...task, reply: "This says PASS in prose" },
      { ...task, reply: task.reply + "\n**Verdict**: BLOCK" },
      receipt("PASS", "docs/audits/../notes.md"),
      receipt("PASS", "https://example.invalid/a.md"),
    ];
    for (const row of invalid) {
      expect(summary(markup(row))).not.toContain(t("chat.taskResult.review.pass"));
      expect(resolveReviewNotice(path, [row], "PASS")?.kind).toBe("report");
      expect(resolveReviewNotice(path, [row], "PASS")).toMatchObject({ matched: false, revision: null });
    }
  });
});

const older: AuditReport = {
  id: "legacy", summary: "Review A", risk: "medium", report: "Scope A only",
  createdAt: "2026-12-15T11:00:00Z", kind: "deliverable",
};
let panel: ReactTestRenderer | undefined;
const open = vi.fn();
const section = (sid: string, tasks: TaskRecord[] = [], revision = 1) =>
  <AuditReportsPanel key={sid} sessionId={sid} tasks={tasks} revision={revision} onSelectArtifact={open} t={t} />;
const mount = async (sid: string, tasks?: TaskRecord[]) => {
  await act(async () => { panel = create(section(sid, tasks)); });
};
afterEach(() => {
  act(() => panel?.unmount());
  panel = undefined;
  audits.mockReset();
  open.mockReset();
});

describe("session-wide review panel", () => {
  it("retains the task ledger on API failure and opens a valid file only on request", async () => {
    audits.mockRejectedValueOnce(new Error("offline"));
    await mount("study", [receipt("PASS", "inline", 1), receipt("REVISE")]);
    const root = panel!.root;
    expect(root.findAllByType("article")).toHaveLength(2);
    expect(root.findAllByType("pre").map(n => n.children[0])).toEqual([
      receipt("REVISE").reply, receipt("PASS", "inline", 1).reply,
    ]);
    expect(open).not.toHaveBeenCalled();
    const buttons = root.findAllByType("button");
    expect(buttons).toHaveLength(1);
    act(() => buttons[0].props.onClick());
    expect(open).toHaveBeenCalledExactlyOnceWith("/workspace/" + path);
  });
  it("retains the existing API records alongside a handoff", async () => {
    audits.mockResolvedValueOnce([older]);
    await mount("mixed", [receipt("BLOCK", "inline")]);
    expect(panel!.root.findAllByType("article")).toHaveLength(2);
    expect(panel!.root.findAllByType("button")).toHaveLength(0);
    expect(panel!.root.findAllByType("pre").map(n => n.children[0])).toContain("Scope A only");
    const rows = panel!.root.findAllByType("article");
    const task = rows.find(row => row.findByType("pre").children[0] !== "Scope A only")!;
    const legacy = rows.find(row => row.findByType("pre").children[0] === "Scope A only")!;
    expect(task.findByType("summary").children).toContain(t("trace.audit.viewReply"));
    expect(legacy.findByType("summary").children).toContain(t("trace.audit.viewFull"));
    expect(t("trace.audit.viewReply")).not.toBe(t("trace.audit.viewFull"));
  });
  it("drops a resolved API report immediately when the same panel changes owner", async () => {
    let finish!: (rows: AuditReport[]) => void;
    audits.mockResolvedValueOnce([older]).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await act(async () => { panel = create(<AuditReportsPanel sessionId="a" t={t} />); });
    expect(panel!.root.findByType("pre").children).toEqual(["Scope A only"]);
    await act(async () => { panel!.update(<AuditReportsPanel sessionId="b" t={t} />); });
    expect(panel!.root.findAllByType("article")).toHaveLength(0);
    await act(async () => { finish([{ ...older, id: "other", report: "Scope B only" }]); });
    expect(panel!.root.findByType("pre").children).toEqual(["Scope B only"]);
  });
  it("ignores a delayed answer from the previous session after a shell remount", async () => {
    let done!: (rows: AuditReport[]) => void;
    audits.mockImplementationOnce(() => new Promise(resolve => { done = resolve; })).mockResolvedValueOnce([]);
    await mount("a", [receipt("PASS")]);
    await act(async () => { panel!.update(section("b")); });
    await act(async () => { done([older]); });
    expect(audits.mock.calls.map(call => call[0])).toEqual(["a", "b"]);
    expect(panel!.root.findAllByType("article")).toHaveLength(0);
  });
});
