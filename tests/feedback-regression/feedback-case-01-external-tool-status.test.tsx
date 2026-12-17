/**
 * Feedback case 01 — a configured external tool must expose its runtime state
 * in the conversation's tool/resource entry.
 *
 * The catalog reads the saved configuration and, while the popover is open,
 * probes the runtime `GET /mcp/status` view. A connected server stays usable;
 * a failed one shows 连接失败 + a short reason and cannot be selected; an
 * unavailable probe never disables the saved tools.
 */
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionResourcesPanel } from "../../packages/web/src/components/chat/SessionResourcesPanel";
import {
  mcpResourceItems,
  selectedResourceChips,
  selectionFromResources,
  toolFailureReason,
  type SessionResourceCatalog,
  type SessionResourceSelection,
} from "../../packages/web/src/components/chat/sessionResources";
import {
  useSessionResourcesCatalog,
  type SessionResourceCatalogApi,
} from "../../packages/web/src/components/chat/useSessionResourcesCatalog";
import { translate } from "../../packages/web/src/i18n/translate";
import type { McpRuntimeStatus } from "../../packages/web/src/utils/api";

const t = (key: string, vars?: Record<string, string | number>) => translate("zh-CN", key, vars);

const SERVER = { name: "文献检索", type: "stdio" as const, command: "npx literature-mcp" };

function apiWithStatus(status: () => Promise<McpRuntimeStatus>): SessionResourceCatalogApi {
  return {
    skills: { list: async () => [] },
    datasets: { catalog: async () => [] },
    mcpServers: { list: async () => [SERVER] },
    mcpRuntime: { status },
  } as unknown as SessionResourceCatalogApi;
}

function statusFailed(error: string): McpRuntimeStatus {
  return { state: "failed", servers: [{ name: SERVER.name, state: "failed", error }] };
}

function statusReady(): McpRuntimeStatus {
  return { state: "ready", servers: [{ name: SERVER.name, state: "ready" }] };
}

function Probe({
  api,
  active = true,
  onOpenSettings,
}: {
  api: SessionResourceCatalogApi;
  active?: boolean;
  onOpenSettings?: (trigger?: HTMLElement) => void;
}) {
  const catalog = useSessionResourcesCatalog(api, active);
  const selection: SessionResourceSelection = selectionFromResources(undefined, catalog);
  const panelCatalog: SessionResourceCatalog = catalog;
  return (
    <SessionResourcesPanel
      catalog={panelCatalog}
      onClear={() => {}}
      onClose={() => {}}
      onOpenSettings={onOpenSettings}
      onQueryChange={() => {}}
      onTabChange={() => {}}
      onToggle={() => {}}
      query=""
      selection={selection}
      t={t}
      tab="tools"
    />
  );
}

async function render(
  api: SessionResourceCatalogApi,
  onOpenSettings?: (trigger?: HTMLElement) => void,
): Promise<ReactTestRenderer> {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<Probe api={api} onOpenSettings={onOpenSettings} />);
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return renderer;
}

function visibleText(renderer: ReactTestRenderer): string {
  return JSON.stringify(renderer.toJSON());
}

function checkbox(renderer: ReactTestRenderer) {
  return renderer.root.findByProps({ "data-testid": `resource-checkbox-tools-${SERVER.name}` });
}

function renderedText(node: ReactTestInstance | string): string {
  return typeof node === "string" ? node : node.children.map(renderedText).join("");
}

function settingsButtons(renderer: ReactTestRenderer) {
  return renderer.root.findAllByType("button").filter(
    (button) => renderedText(button) === t("chat.resources.tool.openSettings"),
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe("feedback-case-01 external tool state in the conversation entry", () => {
  it("lists a connected external tool as visible and selectable, with no status text", async () => {
    const renderer = await render(apiWithStatus(async () => statusReady()), vi.fn());
    const text = visibleText(renderer);
    expect(text).toContain(SERVER.name);
    expect(text).not.toContain(t("chat.resources.tool.failed"));
    expect(text).not.toContain(t("chat.resources.tool.connecting"));
    expect(checkbox(renderer).props.disabled).toBe(false);
    expect(settingsButtons(renderer)).toHaveLength(0);
  });

  it("shows 连接失败 and 连接被拒绝 for a refused external tool, and cannot select it", async () => {
    const onOpenSettings = vi.fn();
    const renderer = await render(
      apiWithStatus(async () => statusFailed("Error: connect ECONNREFUSED 127.0.0.1:9977\n    at TCPConnectWrap.afterConnect")),
      onOpenSettings,
    );
    const text = visibleText(renderer);

    expect(text).toContain(t("chat.resources.tool.failed"));
    expect(text).toContain(t("chat.resources.tool.reason.refused"));
    expect(text).not.toContain("TCPConnectWrap");
    expect(checkbox(renderer).props.disabled).toBe(true);

    const buttons = settingsButtons(renderer);
    expect(buttons).toHaveLength(1);
    const button = buttons[0]!;
    expect(renderedText(button)).toBe(t("chat.resources.tool.openSettings"));
    expect(button.props.type).toBe("button");
    const icons = button.findAllByType("svg");
    expect(icons).toHaveLength(1);
    expect(icons[0]!.props["aria-hidden"]).toBe("true");
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn(), currentTarget: null };
    act(() => button.props.onClick(event));
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["ETIMEDOUT connecting to 127.0.0.1:9000", "chat.resources.tool.reason.timeout"],
    ["spawn npx ENOENT", "chat.resources.tool.reason.missing"],
    ["401 Unauthorized: invalid API key", "chat.resources.tool.reason.auth"],
  ])("maps %s to its short reason phrase", async (error, reasonKey) => {
    const renderer = await render(apiWithStatus(async () => statusFailed(error)));
    const text = visibleText(renderer);
    expect(text).toContain(t("chat.resources.tool.failed"));
    expect(text).toContain(t(reasonKey));
    expect(checkbox(renderer).props.disabled).toBe(true);
  });

  it("falls back to the first error line without a stack, capped at 60 characters", async () => {
    const longLine = `upstream exploded ${"x".repeat(80)}`;
    const renderer = await render(
      apiWithStatus(async () => statusFailed(`${longLine}\n    at inner (file.ts:1:1)`)),
    );
    const text = visibleText(renderer);
    const reason = toolFailureReason(`${longLine}\n    at inner (file.ts:1:1)`, t);

    expect(reason.startsWith("upstream exploded")).toBe(true);
    expect(reason.length).toBe(60);
    expect(reason.endsWith("…")).toBe(true);
    expect(text).toContain(reason);
    expect(text).not.toContain("inner (file.ts");
    expect(checkbox(renderer).props.disabled).toBe(true);
  });

  it("shows 连接中… and blocks selection while the status probe is pending", async () => {
    const renderer = await render(apiWithStatus(() => new Promise<McpRuntimeStatus>(() => {})));
    const text = visibleText(renderer);
    expect(text).toContain(t("chat.resources.tool.connecting"));
    expect(text).not.toContain(t("chat.resources.tool.failed"));
    expect(checkbox(renderer).props.disabled).toBe(true);
  });

  it("keeps saved tools selectable when the status endpoint fails", async () => {
    const renderer = await render(apiWithStatus(async () => {
      throw new Error("status down");
    }));
    const text = visibleText(renderer);
    expect(text).toContain(SERVER.name);
    expect(text).not.toContain(t("chat.resources.tool.failed"));
    expect(text).not.toContain(t("chat.resources.tool.connecting"));
    expect(checkbox(renderer).props.disabled).toBe(false);
  });

  it("keeps an already-selected failed tool in the chips with a failure reason", () => {
    const items = mcpResourceItems(
      [SERVER],
      {
        phase: "ready",
        servers: {
          [SERVER.name]: { state: "failed", error: "connect ECONNREFUSED 127.0.0.1:9977" },
        },
      },
    );
    const catalog: SessionResourceCatalog = {
      skills: [],
      knowledgeBases: [],
      datasets: [],
      tools: items,
      loading: false,
      errors: {},
    };
    const selection: SessionResourceSelection = {
      skillIds: [],
      knowledgeBaseIds: [],
      datasetIds: [],
      toolIds: [SERVER.name],
    };

    expect(items[0].disabled).toBe(true);
    expect(selectedResourceChips(selection, catalog)).toEqual([{
      key: `tools:${SERVER.name}`,
      id: SERVER.name,
      name: SERVER.name,
      tab: "tools",
      runtimeState: "failed",
      runtimeError: "connect ECONNREFUSED 127.0.0.1:9977",
    }]);
    expect(toolFailureReason(items[0].runtimeError, t)).toBe(t("chat.resources.tool.reason.refused"));
  });

  it("probes once on open, refreshes at most every ten seconds, and stops on close", async () => {
    vi.useFakeTimers();
    const status = vi.fn(async () => statusReady());
    const api = apiWithStatus(status);

    function Harness({ active }: { active: boolean }) {
      useSessionResourcesCatalog(api, active);
      return null;
    }
    const root = create(<Harness active={false} />);
    await act(async () => { await Promise.resolve(); });
    expect(status).toHaveBeenCalledTimes(0);

    await act(async () => {
      root.update(<Harness active />);
      await Promise.resolve();
    });
    expect(status).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(status).toHaveBeenCalledTimes(2);

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(status).toHaveBeenCalledTimes(3);

    await act(async () => {
      root.update(<Harness active={false} />);
      await Promise.resolve();
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(status).toHaveBeenCalledTimes(3);
    root.unmount();
  });
});
