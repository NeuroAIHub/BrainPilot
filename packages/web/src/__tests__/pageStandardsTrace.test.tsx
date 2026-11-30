import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { translate } from "../i18n/translate";
import type { TraceGraph, TraceNode } from "../contracts/backend";

// Round 13b — the Process page must read as one page ("过程"), start with a
// one-line explanation and a real empty-state action, and keep raw fields
// inside collapsed technical details.

const locale = vi.hoisted(() => ({ current: "zh-CN" as "zh-CN" | "en-US" }));
const sessionState = vi.hoisted(() => ({
  currentSession: null as { id: string; title: string } | null,
  currentTrace: null as TraceGraph | null,
  startDraftSession: vi.fn(),
  setCurrentView: vi.fn(),
}));

vi.mock("../i18n/useT", async () => {
  const actual = await vi.importActual<typeof import("../i18n/translate")>("../i18n/translate");
  const t = (key: string, vars?: Record<string, string | number>) =>
    actual.translate(locale.current, key, vars);
  return { useT: () => t };
});
vi.mock("../contexts/SessionContext", () => ({
  useSessions: () => ({
    currentSession: sessionState.currentSession,
    currentTrace: sessionState.currentTrace,
    refreshTrace: async () => {},
    workActive: { active: false },
    messages: [],
    startDraftSession: sessionState.startDraftSession,
    setCurrentView: sessionState.setCurrentView,
  }),
}));

import { TracePanel } from "../components/session/AgentTraceViews";
import { TraceGraphView } from "../components/session/TraceGraphView";
import { TraceNodeDetail } from "../components/session/TraceNodeDetail";

const t = (key: string, vars?: Record<string, string | number>) =>
  translate(locale.current, key, vars);

function userFacingText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function textOutsideDetails(html: string): string {
  return userFacingText(html.replace(/<details\b[\s\S]*?<\/details>/gi, " "));
}
function detailsText(html: string): string {
  return userFacingText((html.match(/<details\b[\s\S]*?<\/details>/gi) ?? []).join(" "));
}

const node: TraceNode = {
  id: "node-a",
  title: "Define preprocessing plan",
  type: "action",
  status: "completed",
  agent: "principal",
  summary: "Outlined a reproducible workflow.",
  parents: [],
  parentIds: [],
  childIds: [],
  artifacts: [{ path: "/data/pipeline.yaml", type: "code" }],
  toolCalls: ["dispatch_task"],
  createdAt: "2026-05-10T02:21:00.000Z",
  updatedAt: "2026-05-10T02:24:00.000Z",
};

const graph: TraceGraph = {
  sessionId: "session-1",
  revision: 1,
  nodes: [node],
  edges: [],
  dependencies: [],
  episodes: [],
  meta: { projectName: "Mock workflow", createdAt: "2026-05-10T02:20:00.000Z" },
} as unknown as TraceGraph;

function renderPanel(empty = false): string {
  sessionState.currentSession = empty ? null : { id: "session-1", title: "Mock workflow" };
  sessionState.currentTrace = empty ? null : graph;
  return renderToStaticMarkup(<TracePanel />);
}

afterEach(() => {
  vi.clearAllMocks();
});

describe.each(["zh-CN", "en-US"] as const)("Process page standard (%s)", (loc) => {
  it("uses one title, one explanation and no reasoning-trace eyebrow", () => {
    locale.current = loc;
    const html = renderPanel();
    const text = userFacingText(html);
    expect(html).toContain(`<h2 id="trace-panel-heading">${translate(loc, "trace.title")}</h2>`);
    expect(translate(loc, "trace.title")).toBe(loc === "zh-CN" ? "过程" : "Process");
    expect(text).toContain(translate(loc, "trace.desc"));
    expect(text).not.toContain(translate(loc, "trace.eyebrow"));
    expect(html).not.toContain("trace.eyebrow");
  });

  it("shows the single product name instead of the principal id", () => {
    locale.current = loc;
    const text = textOutsideDetails(
      renderToStaticMarkup(
        <TraceNodeDetail node={node} nodes={[node]} onSelectNode={() => {}} t={t} />,
      ),
    );
    expect(text).toContain(translate(loc, "chat.agent.principal"));
    expect(text).not.toMatch(/\bprincipal\b/);
  });

  it("gives the empty state one sentence and a new conversation action", () => {
    locale.current = loc;
    const html = renderPanel(true);
    const text = userFacingText(html);
    expect(text).toContain(translate(loc, "trace.emptyNoSession"));
    expect(text).toContain(translate(loc, "trace.emptyAction"));
    expect(html).toContain("trace-empty");
    expect(html).toContain("trace-empty__action");
  });

  it("keeps raw ids, statuses and function names inside technical details", () => {
    locale.current = loc;
    const html = renderToStaticMarkup(
      <TraceNodeDetail node={node} nodes={[node]} onSelectNode={() => {}} t={t} />,
    );
    const visible = textOutsideDetails(html);
    const details = detailsText(html);
    expect(visible).not.toContain("principal");
    expect(visible).not.toContain("dispatch_task");
    expect(visible).not.toContain("node-a");
    expect(visible).not.toContain("action");
    expect(details).toContain("principal");
    expect(details).toContain("dispatch_task");
    expect(details).toContain("node-a");
  });

  it("labels every graph icon control with title and aria-label", () => {
    locale.current = loc;
    const html = renderToStaticMarkup(
      <TraceGraphView
        nodes={[node]}
        direction="LR"
        selectedNodeId="node-a"
        onSelectNode={() => {}}
        zoom={1}
        onZoomChange={() => {}}
        zoomLabels={{
          controls: t("trace.aria.zoomControls"),
          zoomIn: t("trace.aria.zoomIn"),
          zoomOut: t("trace.aria.zoomOut"),
          reset: t("trace.aria.resetZoom"),
        }}
      />,
    );
    const buttons = html.match(/<button\b[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button).toContain("title=");
      expect(button).toContain("aria-label=");
    }
    const fitHtml = renderPanel();
    const fitButton = fitHtml.match(/<button[^>]*class="trace-fit-button"[^>]*>/)?.[0] ?? "";
    expect(fitButton).toContain('title="' + translate(loc, "trace.fitGraph") + '"');
    expect(fitButton).toContain('aria-label="' + translate(loc, "trace.fitGraph") + '"');
  });
});
