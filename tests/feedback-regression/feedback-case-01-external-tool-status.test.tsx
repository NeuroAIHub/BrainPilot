/**
 * Feedback case 01 — a configured external tool must expose its runtime state
 * in the conversation's tool/resource entry.
 *
 * Current behavior: the conversation tools tab is built only from the saved
 * configuration (`GET /mcp-servers`); the runtime state (`GET /mcp/status`,
 * ready/failed + error) is fetched only by Settings. A broken server therefore
 * looks selectable and gives no reason.
 *
 * Expected behavior: a connected server is visible and usable; a failed server
 * shows "连不上" plus its reason in the same tools entry and cannot be
 * selected. The runtime half is recorded as an expected failure (`it.fails`).
 */
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { SessionResourcesPanel } from "../../packages/web/src/components/chat/SessionResourcesPanel";
import {
  selectionFromResources,
  type SessionResourceCatalog,
  type SessionResourceSelection,
} from "../../packages/web/src/components/chat/sessionResources";
import {
  useSessionResourcesCatalog,
  type SessionResourceCatalogApi,
} from "../../packages/web/src/components/chat/useSessionResourcesCatalog";
import { translate } from "../../packages/web/src/i18n/translate";

const t = (key: string, vars?: Record<string, string | number>) => translate("zh-CN", key, vars);

const SERVER = { name: "文献检索", type: "stdio" as const, command: "npx literature-mcp" };

function apiWithStatus(status: unknown): SessionResourceCatalogApi {
  return {
    skills: { list: async () => [] },
    datasets: { catalog: async () => [] },
    mcpServers: {
      list: async () => [SERVER],
      // Desired source of truth; the current catalog hook does not read it.
      status: async () => status,
    },
  } as unknown as SessionResourceCatalogApi;
}

function Probe({ api }: { api: SessionResourceCatalogApi }) {
  const catalog = useSessionResourcesCatalog(api);
  const selection: SessionResourceSelection = selectionFromResources(undefined, catalog);
  const panelCatalog: SessionResourceCatalog = catalog;
  return (
    <SessionResourcesPanel
      catalog={panelCatalog}
      onClear={() => {}}
      onClose={() => {}}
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

async function render(api: SessionResourceCatalogApi): Promise<ReactTestRenderer> {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<Probe api={api} />);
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

describe("feedback-case-01 external tool state in the conversation entry", () => {
  it("lists a connected external tool as visible and selectable", async () => {
    const renderer = await render(apiWithStatus({
      state: "ready",
      servers: [{ name: SERVER.name, state: "ready" }],
    }));
    expect(visibleText(renderer)).toContain(SERVER.name);
    expect(checkbox(renderer).props.disabled).toBe(false);
  });

  it.fails("shows 连不上 and the reason for a failed external tool in the same entry", async () => {
    const renderer = await render(apiWithStatus({
      state: "failed",
      servers: [{ name: SERVER.name, state: "failed", error: "ECONNREFUSED 127.0.0.1:9977" }],
    }));
    const text = visibleText(renderer);

    // Current behavior: the saved server is listed as usable, with no state
    // and no error. Expected behavior: the failed server says it cannot
    // connect, shows why, and cannot be selected.
    expect(text).toContain("连不上");
    expect(text).toContain("ECONNREFUSED 127.0.0.1:9977");
    expect(checkbox(renderer).props.disabled).toBe(true);
  });
});
