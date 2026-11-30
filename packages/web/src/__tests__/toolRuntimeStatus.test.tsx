import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { McpServerEntry } from "../contracts/backend";
import { ResourceChip } from "../components/chat/ResourceChip";
import { SessionResourcesPanel } from "../components/chat/SessionResourcesPanel";
import {
  emptyResourceSelection,
  mcpResourceItems,
  selectionFromResources,
  toolFailureReason,
  type SessionResourceCatalog,
  type SessionResourceItem,
} from "../components/chat/sessionResources";
import { translate } from "../i18n/translate";

const t = (key: string, vars?: Record<string, string | number>) => translate("zh-CN", key, vars);
const SERVER: McpServerEntry = { name: "文献检索", type: "stdio", command: "npx literature-mcp" };

function catalog(tools: SessionResourceItem[]): SessionResourceCatalog {
  return {
    skills: [],
    knowledgeBases: [],
    datasets: [],
    tools,
    loading: false,
    errors: {},
  };
}

function renderPanel(tools: SessionResourceItem[], onOpenSettings?: (trigger?: HTMLElement) => void): string {
  return renderToStaticMarkup(
    <SessionResourcesPanel
      catalog={catalog(tools)}
      onClear={() => {}}
      onClose={() => {}}
      onOpenSettings={onOpenSettings}
      onQueryChange={() => {}}
      onTabChange={() => {}}
      onToggle={() => {}}
      query=""
      selection={emptyResourceSelection()}
      t={t}
      tab="tools"
    />,
  );
}

describe("external tool runtime projection", () => {
  it("leaves connected tools unchanged and selectable", () => {
    const items = mcpResourceItems([SERVER], {
      phase: "ready",
      servers: { [SERVER.name]: { state: "ready" } },
    });
    expect(items[0].disabled).toBeUndefined();
    expect(items[0].runtimeState).toBeUndefined();
    const html = renderPanel(items);
    expect(html).not.toContain(t("chat.resources.tool.failed"));
    expect(html).not.toContain(t("chat.resources.tool.connecting"));
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain(`resource-checkbox-tools-${SERVER.name}" type="checkbox" disabled`);
  });

  it("disables failed tools, shows the reason, and offers Settings", () => {
    const items = mcpResourceItems([SERVER], {
      phase: "ready",
      servers: {
        [SERVER.name]: { state: "failed", error: "connect ECONNREFUSED 127.0.0.1:9977" },
      },
    });
    const html = renderPanel(items, vi.fn());
    expect(html).toContain(t("chat.resources.tool.failed"));
    expect(html).toContain(t("chat.resources.tool.reason.refused"));
    expect(html).toContain(t("chat.resources.tool.openSettings"));
    expect(html).toContain("session-resource-row__status-dot");
    expect(html).toContain("disabled");
  });

  it("shows 连接中… and locks every row while the probe is pending", () => {
    const items = mcpResourceItems([SERVER], { phase: "loading" });
    expect(items[0].runtimeState).toBe("connecting");
    expect(items[0].disabled).toBe(true);
    const html = renderPanel(items);
    expect(html).toContain(t("chat.resources.tool.connecting"));
  });

  it("does not disable saved tools when the probe is unavailable", () => {
    const items = mcpResourceItems([SERVER], { phase: "unavailable" });
    expect(items[0].disabled).toBeUndefined();
    expect(renderPanel(items)).not.toContain(t("chat.resources.tool.failed"));
  });

  it("keeps 'all tools' inheritance when one configured tool fails", () => {
    const second: McpServerEntry = { name: "浏览器", type: "stdio", command: "npx browser-mcp" };
    const items = mcpResourceItems([SERVER, second], {
      phase: "ready",
      servers: { [SERVER.name]: { state: "failed", error: "ETIMEDOUT" } },
    });
    const selection = selectionFromResources(
      { toolIds: [SERVER.name, second.name] },
      catalog(items),
    );
    expect(selection.toolIds).toEqual([]);
  });
});

describe("failure reasons", () => {
  it.each([
    ["connect ECONNREFUSED 127.0.0.1:1", "chat.resources.tool.reason.refused"],
    ["request ETIMEDOUT", "chat.resources.tool.reason.timeout"],
    ["spawn npx ENOENT", "chat.resources.tool.reason.missing"],
    ["403 Forbidden", "chat.resources.tool.reason.auth"],
  ])("maps %s to %s", (error, key) => {
    expect(toolFailureReason(error, t)).toBe(t(key));
  });

  it("uses the first line, drops the stack, and caps at 60 characters", () => {
    const raw = `upstream exploded ${"y".repeat(80)}\n    at stack (file.ts:1:1)`;
    const reason = toolFailureReason(raw, t);
    expect(reason.startsWith("upstream exploded")).toBe(true);
    expect(reason).not.toContain("stack (file.ts");
    expect(reason.length).toBe(60);
  });

  it("names an empty error instead of showing nothing", () => {
    expect(toolFailureReason(undefined, t)).toBe(t("chat.resources.tool.reason.unknown"));
  });
});

describe("selected failed tool chip", () => {
  it("keeps the chip and attaches the failure dot with a hover label", () => {
    const html = renderToStaticMarkup(
      <ResourceChip
        chip={{
          key: `tools:${SERVER.name}`,
          id: SERVER.name,
          name: SERVER.name,
          tab: "tools",
          runtimeState: "failed",
          runtimeError: "connect ECONNREFUSED 127.0.0.1:9977",
        }}
        onRemove={() => {}}
        t={t}
      />,
    );
    const label = t("chat.resources.tool.failedWithReason", {
      reason: t("chat.resources.tool.reason.refused"),
    });
    expect(html).toContain(SERVER.name);
    expect(html).toContain(`aria-label="${label}"`);
    expect(html).toContain(`title="${label}"`);
    expect(html).toContain("composer__chip-status-dot");
  });

  it("adds no status dot to a healthy chip", () => {
    const html = renderToStaticMarkup(
      <ResourceChip
        chip={{ key: "tools:x", id: "x", name: "x", tab: "tools" }}
        onRemove={() => {}}
        t={t}
      />,
    );
    expect(html).not.toContain("composer__chip-status");
  });
});
