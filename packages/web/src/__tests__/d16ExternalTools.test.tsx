import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { McpServerEntry } from "../contracts/backend";
import type { SettingsResource } from "../components/settings/settingsResources";
import settingsBundle from "../i18n/messages/settings";
import { translate } from "../i18n/translate";

// D16 — Settings → 工具 must speak "外部工具" / "External tools", not "MCP".
// The single unavoidable protocol name lives in the collapsed D17
// "技术细节" fold and is covered by d16TechDetails.test.tsx.

const locale = vi.hoisted(() => ({ current: "zh-CN" as "zh-CN" | "en-US" }));

vi.mock("../i18n/useT", async () => {
  const actual = await vi.importActual<typeof import("../i18n/translate")>("../i18n/translate");
  const t = (key: string, vars?: Record<string, string | number>) =>
    actual.translate(locale.current, key, vars);
  return { useT: () => t };
});

vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", username: "u1", createdAt: "1970-01-01" }, isAuthReady: true }),
}));
vi.mock("../contexts/PreferencesContext", () => ({
  usePreferences: () => ({
    theme: "system",
    language: locale.current,
    security: { confirmDangerousActions: true },
    notifications: { agentDone: true },
    setTheme: () => {},
    setLanguage: () => {},
    setSecurity: () => {},
    setNotifications: () => {},
  }),
}));
vi.mock("../components/settings/KnowledgeBasePanel", () => ({ KnowledgeBasePanel: () => null }));
// The builtin-tools section (and its D17 fold) is exercised separately.
vi.mock("../components/settings/BuiltinToolsSection", () => ({ BuiltinToolsSection: () => null }));
vi.mock("../config", () => ({
  runtimeConfig: {
    useMockBackend: false,
    localMode: false,
    knowledgeBaseSettingsEnabled: true,
    pluginsSettingsEnabled: true,
    homeUrl: "/",
  },
}));

const resources = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../components/settings/useSettingsResources", () => ({
  useSettingsResources: () => resources.current,
}));

import { SettingsDialog } from "../components/settings/SettingsDialog";

const ready = <T,>(data: T[]): SettingsResource<T[]> => ({ status: "ready", data, error: null });
const failed = (error: string): SettingsResource<McpServerEntry[]> => ({
  status: "error",
  data: null,
  error,
});

function render(mcpServers: SettingsResource<McpServerEntry[]>) {
  resources.current = {
    providers: ready([]),
    mcpServers,
    installedPlugins: ready([]),
    mcpByok: null,
    reloadProviders: async () => {},
    reloadMcpServers: async () => {},
    reloadPlugins: async () => {},
    refreshMcpByok: async () => {},
    updateProviders: () => {},
    updateMcpServers: () => {},
  };
  return renderToStaticMarkup(<SettingsDialog isOpen onClose={() => {}} initialTab="mcp" />);
}

/** Text a sighted user reads: tags (and therefore class names, ids, aria values) are dropped. */
function userFacingText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/gi, " ")
    .replace(/\s+/g, " ");
}

const isToolsSectionKey = (key: string): boolean =>
  key === "settings.tab.mcp" ||
  key.startsWith("settings.mcp.") ||
  key.startsWith("settings.mcpForm.");

beforeEach(() => {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe.each(["zh-CN", "en-US"] as const)("D16 — tools section copy (%s)", (loc) => {
  it("keeps every tools-section message free of the protocol acronym", () => {
    const offenders = Object.entries(settingsBundle[loc])
      .filter(([key, value]) => isToolsSectionKey(key) && /\bMCP\b|\bMCPs\b/i.test(value))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it("renders the empty tools panel without a user-facing MCP label", () => {
    locale.current = loc;
    const html = render(ready([]));
    const text = userFacingText(html);
    expect(text).not.toMatch(/\bMCP\b/i);
    expect(text).toContain(translate(loc, "settings.mcp.title"));
    expect(text).toContain(translate(loc, "settings.mcp.empty"));
    expect(text).toContain(translate(loc, "settings.mcp.addServer"));
  });

  it("renders a failed tools panel without a user-facing MCP label", () => {
    locale.current = loc;
    const html = render(failed("boom"));
    const text = userFacingText(html);
    expect(text).not.toMatch(/\bMCP\b/i);
    expect(text).toContain(translate(loc, "settings.mcp.title"));
  });
});
