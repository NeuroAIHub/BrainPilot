import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { TaskRecord } from "@brainpilot/protocol";
import type { TraceNode } from "../contracts/backend";
import { ResearchAgentSummary } from "../components/session/ResearchAgentSummary";
import { AgentDetail } from "../components/session/AgentNetwork";
import { translate, type TranslateVars } from "../i18n/translate";

const session = vi.hoisted(() => ({ tasks: [] as TaskRecord[] }));
vi.mock("../contexts/SessionContext", () => ({ useSessions: () => session }));
const locale = vi.hoisted(() => ({ current: "zh-CN" as "zh-CN" | "en-US" }));
vi.mock("../i18n/useT", () => ({
  useT: () => (key: string, vars?: TranslateVars) => translate(locale.current, key, vars),
}));

const review: TaskRecord = {
  id: "review", seq: 1, assigned_to: "auditor", created_by: "principal",
  content: "Check references", status: "replied", outcome: "final", created_at: 1000,
  reply: "Verdict: REVISE\nReport: docs/audits/study-r4.md\nScope: draft only",
};

function detail(task: TaskRecord) {
  return renderToStaticMarkup(
    <AgentDetail
      agent={{ name: task.assigned_to, status: "idle", alive: true, task: task.content }}
      task={task}
      isLive
      filter={{ hideMessages: false, hideTools: false, hideHooks: true }}
      now={2000}
      onFilterChange={vi.fn()}
      sent={[]}
      received={[]}
      activity={null}
      messageFilters={[]}
      onSetMessageFilterEnabled={vi.fn()}
      hiddenErrorsCount={0}
    />,
  );
}

const first: TaskRecord = {
  ...review, id: "first", seq: 1, content: "Inspect draft one",
  reply: "Verdict: REVISE\nReport: docs/audits/study-r1.md",
};
const latest: TaskRecord = {
  ...review, id: "latest", seq: 2, content: "Inspect draft two",
  reply: "Verdict: PASS\nReport: docs/audits/study-r2.md",
};

function selected(paths: string[], tasks = [latest, first], agent = "auditor") {
  session.tasks = tasks;
  const node: TraceNode = {
    id: "selected", agent, title: "Inspect draft one", type: "task", status: "completed",
    parents: [], parentIds: [], childIds: [], toolCalls: [],
    artifacts: paths.map(path => ({ path, type: "report" })),
  };
  return renderToStaticMarkup(<ResearchAgentSummary name="auditor" nodes={[node]} selectedNode={node} />);
}

describe.each(["zh-CN", "en-US"] as const)("Research assistant detail (%s)", (lang) => {
  it("localizes a final audit and keeps the original reply once in a closed disclosure", () => {
    locale.current = lang;
    const html = detail(review);
    const label = translate(lang, "chat.taskResult.review.revise");
    expect(html).toContain(translate(lang, "chat.taskResult.review.withReport", { verdict: label, n: 4 }));
    expect(html.match(/Verdict: REVISE/g)).toHaveLength(1);
    expect(html).toMatch(/<details><summary[^>]*>[^<]*R4<\/summary>\s*<div[^>]*>Verdict: REVISE/);
    expect(html).toContain("Scope: draft only");
  });

  it("summarizes only the newest non-cancelled assignment to the selected assistant", () => {
    locale.current = lang;
    session.tasks = [
      { ...review, seq: 2, id: "newest", content: "Verify dataset citations" },
      { ...review, seq: 4, id: "out", assigned_to: "writer", created_by: "auditor", content: "Delegated writing" },
      { ...review, seq: 3, id: "cancelled", status: "cancelled", content: "Cancelled work" },
      review,
    ];
    const html = renderToStaticMarkup(<ResearchAgentSummary name="auditor" nodes={[{
      id: "review-step", agent: "auditor", title: "Inspect", type: "task", status: "completed",
      parents: [], parentIds: [], childIds: [], artifacts: [], toolCalls: [],
    }]} />);
    expect(html).toContain("Verify dataset citations");
    expect(html).not.toMatch(/Delegated writing|Cancelled work|Check references|Verdict: REVISE/);
    expect(html).toContain(translate(lang, "chat.taskResult.review.revise"));
    expect(html).toContain("R4");
  });

  it("retains the assignment and outcome beside the no-matching-step notice", () => {
    locale.current = lang;
    session.tasks = [review];
    const html = renderToStaticMarkup(<ResearchAgentSummary name="auditor" nodes={[]} />);
    expect(html).toContain(lang === "zh-CN" ? "当前图中无对应步骤" : "No matching step in view");
    expect(html).toContain("Check references");
    expect(html).toContain(translate(lang, "chat.taskResult.review.revise"));
    expect(html).toContain("R4");
  });

  it.each(["docs/audits/study-r1.md", "/workspace/docs/audits/study-r1.md"])(
    "pairs the selected first draft with its unique report %s", (path) => {
      locale.current = lang;
      const html = selected([path]);
      expect(html).toContain("Inspect draft one");
      expect(html).toContain(translate(lang, "chat.taskResult.review.revise"));
      expect(html).toContain("R1");
      expect(html).not.toContain(translate(lang, "research.team.latestTask"));
      expect(html).not.toMatch(/Inspect draft two|R2/);
      const second = selected(["docs/audits/study-r2.md"]);
      expect(second).toContain(translate(lang, "chat.taskResult.review.pass"));
      expect(second).toContain("R2");
      expect(second).not.toContain("R1");
    },
  );

  it("labels the latest assignment on ordinary steps without an auditor report", () => {
    locale.current = lang;
    const path = "docs/audits/study-r1.md";
    for (const html of [
      selected([]), selected(["copy/study-r1.md"]), selected(["tmp/" + path]),
      selected([path], [first, latest], "writer"),
    ]) {
      expect(html).toContain(translate(lang, "research.team.latestTask"));
      expect(html).toContain("Inspect draft two");
      expect(html).not.toContain("R1");
    }
  });

  it("withholds all verdicts when the selected report has no single authoritative match", () => {
    locale.current = lang;
    const path = "docs/audits/study-r1.md";
    for (const html of [
      selected(["docs/audits/other-r1.md"]),
      selected(["/workspace/docs/audits/study-r9.md"]),
      selected(["docs/audits/archive/study-r1.md"]),
      selected([path, "docs/audits/study-r2.md"]),
      selected([path, "docs/audits/not-in-ledger.md"]),
      selected([path], [first, { ...first, id: "duplicate" }, latest]),
      selected([path], [{ ...first, partial: true }, latest]),
      selected([path], [{ ...first, assigned_to: "writer" }, latest]),
    ]) {
      expect(html).not.toContain(translate(lang, "research.team.latestTask"));
      expect(html).not.toContain(translate(lang, "chat.taskResult.review.revise"));
      expect(html).not.toContain(translate(lang, "chat.taskResult.review.pass"));
      expect(html).not.toMatch(/Inspect draft (one|two)|R1|R2|Verdict:/);
    }
    expect(selected([path, "/workspace/" + path])).toContain("R1");
  });

  it("does not promote another assistant's words or a partial review into a verdict", () => {
    locale.current = lang;
    const label = translate(lang, "chat.taskResult.review.revise");
    expect(detail({ ...review, assigned_to: "writer" })).not.toContain(label);
    expect(detail({ ...review, partial: true })).not.toContain(label);
  });
});
