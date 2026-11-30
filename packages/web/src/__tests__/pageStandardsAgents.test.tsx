import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { translate } from "../i18n/translate";
import { isUntitledSessionTitle, displaySessionTitle } from "../components/shell/sessionDisplay";
import type { AgentActivity } from "../components/session/agentAnalytics";
import type { MessageFilterRule } from "../contracts/backend";

// Round 13b — the Agents page must use the approved page standard: a human
// title, product naming instead of internal ids, compact activity text, and
// function names only inside a collapsed technical disclosure.

const locale = vi.hoisted(() => ({ current: "zh-CN" as "zh-CN" | "en-US" }));
const session = vi.hoisted(() => ({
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
    currentSession: null,
    subagents: [],
    interruptSubagent: async () => {},
    startDraftSession: session.startDraftSession,
    setCurrentView: session.setCurrentView,
  }),
}));

import { AgentDetail, AgentNetwork } from "../components/session/AgentNetwork";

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

const activity: AgentActivity = {
  name: "principal",
  assistantMessages: 1,
  reasoningMessages: 0,
  toolMessages: 1,
  systemMessages: 0,
  totalMessages: 2,
  totalChars: 20,
  estimatedTokens: 5,
  toolCalls: 1,
  toolCallsByName: { dispatch_task: 1 },
  topTools: [{ name: "dispatch_task", count: 1 }],
  sentMessages: 1,
  receivedMessages: 0,
  communicationPartners: ["librarian"],
};

const rules: MessageFilterRule[] = [
  {
    id: "hide-non-fatal-agent-errors",
    name: "Fold non-fatal agent errors",
    description: "Hide error/warning system messages unless they are fatal.",
    enabled: true,
    test: () => false,
  },
  {
    id: "spurious-dot",
    name: "Hide placeholder-dot messages",
    description: "Hide replies that contain only a dot.",
    enabled: false,
    test: () => false,
  },
];

function renderDetail(): string {
  return renderToStaticMarkup(
    <AgentDetail
      agent={{ name: "principal", status: "idle", task: "Ready", alive: true }}
      isLive
      filter={{ hideMessages: false, hideTools: false, hideHooks: true }}
      now={Date.now()}
      onFilterChange={() => {}}
      sent={[]}
      received={[]}
      activity={activity}
      messageFilters={rules}
      onSetMessageFilterEnabled={() => {}}
      hiddenErrorsCount={0}
    />,
  );
}

afterEach(() => {
  vi.clearAllMocks();
});

describe.each(["zh-CN", "en-US"] as const)("Agents page standard (%s)", (loc) => {
  it("never shows the internal principal id or English Agent demo title", () => {
    locale.current = loc;
    expect(displaySessionTitle("Agent demo", t)).toBe(translate(loc, "shell.untitledSession"));
    expect(isUntitledSessionTitle("Agent demo")).toBe(true);
    expect(displaySessionTitle("Hippocampal replay QC", t)).toBe("Hippocampal replay QC");

    const text = userFacingText(renderDetail());
    expect(text).toContain(translate(loc, "chat.agent.principal"));
    expect(text).not.toMatch(/\bprincipal\b/);
  });

  it("replaces the numeric message blocks with one compact activity line", () => {
    locale.current = loc;
    const text = userFacingText(renderDetail());
    expect(text).not.toContain(translate(loc, "network.detail.totalMessages"));
    expect(text).not.toContain(translate(loc, "network.detail.messageBreakdown"));
    expect(text).toContain(
      translate(loc, "network.detail.activityLine", {
        assistant: activity.assistantMessages,
        reasoning: activity.reasoningMessages,
        tool: activity.toolCalls,
      }),
    );
  });

  it("moves availability tools into one technical disclosure with readable names", () => {
    locale.current = loc;
    const html = renderDetail();
    const visible = textOutsideDetails(html);
    const details = detailsText(html);
    for (const raw of ["dispatch_task", "complete_task", "create_agent", "destroy_agent", "record_trace", "search_web"]) {
      expect(visible).not.toContain(raw);
    }
    expect(details).toContain(translate(loc, "network.tool.dispatch_task"));
    expect(html).toContain('title="dispatch_task"');
    expect(html).toContain(translate(loc, "network.detail.techDetails"));
  });

  it("folds per-agent and global filters into one 显示选项 disclosure", () => {
    locale.current = loc;
    const html = renderDetail();
    const visible = textOutsideDetails(html);
    expect(visible).not.toContain(translate(loc, "network.detail.displayFilters"));
    expect(visible).not.toContain(translate(loc, "network.detail.globalFilters"));
    expect(html).toContain(translate(loc, "network.detail.displayOptions"));
    expect((html.match(/<summary/g) ?? []).length).toBeGreaterThanOrEqual(1);
  });

  it("labels the network node with the product name instead of the role id", () => {
    locale.current = loc;
    const html = renderToStaticMarkup(
      <AgentNetwork
        agents={[
          { name: "principal", status: "idle", task: "Ready", alive: true },
          { name: "librarian", status: "idle", task: "Reading", alive: true },
        ]}
        messages={[]}
        agentFilters={{}}
        onSetAgentFilter={() => {}}
        messageFilters={[]}
        onSetMessageFilterEnabled={() => {}}
        hiddenErrorsCount={0}
      />,
    );
    const text = userFacingText(html);
    expect(text).toContain(translate(loc, "chat.agent.principal"));
    expect(text).not.toMatch(/\bprincipal\b/);
  });

  it("gives an empty canvas a one-sentence guide and a new conversation action", () => {
    locale.current = loc;
    const html = renderToStaticMarkup(
      <AgentNetwork
        agents={[]}
        messages={[]}
        agentFilters={{}}
        onSetAgentFilter={() => {}}
        messageFilters={[]}
        onSetMessageFilterEnabled={() => {}}
        hiddenErrorsCount={0}
      />,
    );
    const text = userFacingText(html);
    expect(text).toContain(translate(loc, "network.empty"));
    expect(text).toContain(translate(loc, "network.emptyAction"));
    expect(html).toContain("agent-network__empty-state");
  });
});
