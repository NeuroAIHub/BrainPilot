/**
 * Feedback case 07 — every blocked/failed step must carry a reason; when the
 * event has none the card must say so instead of leaving only an icon.
 *
 * The `AgentNetwork` subagent row has the same complaint: a raw English status
 * (`blocked`) with the reason hidden in a hover `title`.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../packages/web/src/i18n/useT", async () => {
  const { translate } = await import("../../packages/web/src/i18n/translate");
  return {
    useT: () => (key: string, vars?: Record<string, string | number>) => translate("zh-CN", key, vars),
  };
});

vi.mock("../../packages/web/src/contexts/SessionContext", () => ({
  useSessions: () => ({
    currentSession: { id: "s1" },
    subagents: [
      {
        id: "sub-1",
        parentAgent: "principal",
        rootRunId: null,
        profile: "researcher",
        label: "文献助手",
        task: "整理相关论文",
        status: "blocked",
        error: "缺少必需的输入文件。",
      },
      {
        id: "sub-2",
        parentAgent: "principal",
        rootRunId: null,
        profile: "analyst",
        label: "数据助手",
        task: "",
        status: "blocked",
      },
    ],
    interruptSubagent: async () => {},
    startDraftSession: () => {},
    setCurrentView: () => {},
  }),
}));

import { SystemMessageBubble } from "../../packages/web/src/components/chat/SystemMessageBubble";
import { AgentNetwork } from "../../packages/web/src/components/session/AgentNetwork";
import type { SystemMessageView } from "../../packages/web/src/contracts/backend";
import { translate } from "../../packages/web/src/i18n/translate";

const t = (key: string) => translate("zh-CN", key);

function view(overrides: Partial<SystemMessageView>): SystemMessageView {
  return {
    level: "error",
    message: "",
    recoverable: true,
    code: "STEP_BLOCKED",
    ...overrides,
  };
}

function text(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}

describe("feedback-case-07 blocked step reason", () => {
  it("shows the recorded reason on a failed step", () => {
    const html = renderToStaticMarkup(
      <SystemMessageBubble view={view({ message: "工作区被占用，这一步先停下了。" })} />,
    );
    expect(text(html)).toContain("工作区被占用，这一步先停下了。");
  });

  it.each(["warning", "error", "fatal"] as const)(
    "shows 没有记录原因 on a %s card when the failure event carries no reason",
    (level) => {
      const html = renderToStaticMarkup(<SystemMessageBubble view={view({ level, message: "" })} />);
      expect(text(html)).toContain("没有记录原因");
      expect(text(html)).toContain(t(`chat.system.${level}`));
    },
  );

  it("shows 没有记录原因 when the reason is only whitespace", () => {
    const html = renderToStaticMarkup(<SystemMessageBubble view={view({ message: "   \n " })} />);
    expect(text(html)).toContain("没有记录原因");
  });

  it("labels a blocked subagent in Chinese and shows its reason inline", () => {
    const html = renderToStaticMarkup(
      <AgentNetwork
        agents={[
          { name: "principal", status: "idle", task: "Ready", alive: true },
          { name: "researcher", status: "idle", task: "Reading", alive: true },
        ]}
        messages={[]}
        agentFilters={{}}
        onSetAgentFilter={() => {}}
        messageFilters={[]}
        onSetMessageFilterEnabled={() => {}}
        hiddenErrorsCount={0}
      />,
    );
    const body = text(html);
    expect(body).toContain("受阻");
    expect(body).toContain("缺少必需的输入文件。");
    expect(body).toContain("没有记录原因");
    expect(body).not.toMatch(/\bblocked\b/);
    // The reason is visible in the row, not only in a hover title.
    expect(html).not.toContain('title="缺少必需的输入文件。"');
  });
});
