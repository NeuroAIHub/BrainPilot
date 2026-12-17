import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import settingsBundle from "../i18n/messages/settings";
import { translate } from "../i18n/translate";
import type { ProviderProfile } from "../contracts/backend";
import type { SettingsResource } from "../components/settings/settingsResources";
import type { UseSettingsResourcesResult } from "../components/settings/useSettingsResources";

// Round 13b — Settings must follow the approved Home/Chat page standard:
// one page title, one short description, one primary action, and technical
// identifiers only inside a collapsed "技术详情" disclosure.

const locale = vi.hoisted(() => ({ current: "zh-CN" as "zh-CN" | "en-US" }));
const resources = vi.hoisted(() => ({ current: null as unknown }));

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
vi.mock("../config", () => ({
  runtimeConfig: {
    useMockBackend: false,
    localMode: false,
    knowledgeBaseSettingsEnabled: true,
    pluginsSettingsEnabled: true,
    homeUrl: "/",
  },
}));
vi.mock("../components/settings/useSettingsResources", () => ({
  useSettingsResources: () => resources.current,
}));

import { SettingsDialog, type SettingsTab } from "../components/settings/SettingsDialog";

const ready = <T,>(data: T[]): SettingsResource<T[]> => ({ status: "ready", data, error: null });

function render(tab: SettingsTab, overrides: Partial<UseSettingsResourcesResult> = {}) {
  resources.current = {
    providers: ready([] as ProviderProfile[]),
    mcpServers: ready([]),
    installedPlugins: ready([]),
    mcpByok: null,
    reloadProviders: async () => {},
    reloadMcpServers: async () => {},
    reloadPlugins: async () => {},
    refreshMcpByok: async () => {},
    updateProviders: () => {},
    updateMcpServers: () => {},
    ...overrides,
  };
  return renderToStaticMarkup(<SettingsDialog isOpen onClose={() => {}} initialTab={tab} />);
}

function userFacingText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** What a sighted user reads while every disclosure is closed. */
function textOutsideDetails(html: string): string {
  return userFacingText(html.replace(/<details\b[\s\S]*?<\/details>/gi, " "));
}

function detailsText(html: string): string {
  return userFacingText((html.match(/<details\b[\s\S]*?<\/details>/gi) ?? []).join(" "));
}

const countOccurrences = (haystack: string, needle: string): number =>
  haystack.split(needle).length - 1;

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

describe.each(["zh-CN", "en-US"] as const)("Settings page standard (%s)", (loc) => {
  beforeEach(() => {
    locale.current = loc;
  });

  it("keeps one section title and one Add action when external tools are empty", () => {
    const html = render("mcp");
    expect((html.match(/<h3\b/g) ?? []).length).toBe(1);
    expect(
      countOccurrences(userFacingText(html), translate(loc, "settings.mcp.addServer")),
    ).toBe(1);
  });

  it("keeps publisher and version inside the plugin details disclosure", () => {
    const plugin = {
      manifest: { id: "demo.plugin", displayName: "Demo plugin", description: "demo" },
      publisher: "Acme Labs",
      verified: false,
      enabled: true,
      installedAt: "2026-01-01T00:00:00.000Z",
      activeVersion: "1.2.3",
      compatibility: { compatible: true, reasons: [] },
    };
    const html = render("plugins", { installedPlugins: ready([plugin as never]) });
    const visible = textOutsideDetails(html);
    expect(visible).toContain("Demo plugin");
    expect(visible).toContain(translate(loc, "marketplace.manage"));
    expect(visible).not.toContain("Acme Labs");
    expect(visible).not.toContain("1.2.3");
    const details = detailsText(html);
    expect(details).toContain("Acme Labs");
    expect(details).toContain("1.2.3");
  });

  it("gives Preferences a one-line description and a single-word title", () => {
    const html = render("preferences");
    const visible = userFacingText(html);
    expect(visible).toContain(translate(loc, "settings.prefs.desc"));
    expect(visible).not.toContain(translate(loc, "settings.prefs.title") + "设置");
    expect(translate(loc, "settings.prefs.title")).toBe(
      loc === "zh-CN" ? "偏好" : "Preferences",
    );
  });

  it("removes knowledge-base counters and engineering paths from first-screen copy", () => {
    const zh = settingsBundle["zh-CN"];
    const en = settingsBundle["en-US"];
    for (const dict of [zh, en]) {
      expect(dict["settings.kb.guide.fileCount"]).toBeUndefined();
    }
    expect(zh["settings.kb.title"]).toBe("知识库");
    expect(en["settings.kb.title"]).toBe("Knowledge Base");
    const guide = Object.entries(zh)
      .filter(([key]) => key.startsWith("settings.kb.guide."))
      .map(([, value]) => value)
      .join(" ");
    expect(guide).not.toMatch(/RAG|KnowledgeBase\/source\/pdf|当前共\s*\d+/);
    expect(zh["settings.kb.desc"]).not.toMatch(/RAG|KnowledgeBase\/source\/pdf/);
    expect(en["settings.kb.desc"]).not.toMatch(/RAG|KnowledgeBase\/source\/pdf/);
  });

  it("keeps the restart scope short and free of backend wording", () => {
    for (const dict of [settingsBundle["zh-CN"], settingsBundle["en-US"]]) {
      const hint = dict["settings.builtinTools.restartHint"] ?? "";
      expect(hint).not.toMatch(/后端|\bbackend\b/i);
    }
    expect(settingsBundle["zh-CN"]["settings.builtinTools.restartHint"]).toBe(
      "新对话生效，当前对话需重启应用",
    );
    expect(settingsBundle["en-US"]["settings.builtinTools.restartHint"]).toMatch(/new chats/i);
  });
});

describe.each(["zh-CN", "en-US"] as const)("Settings built-in tools (%s)", (loc) => {
  it("exposes three readable labels and prevents edits until settings load", () => {
    locale.current = loc;
    const html = render("mcp");
    const visible = textOutsideDetails(html);
    for (const name of ["skill_search", "get_domain_knowledge_local", "search_papers_local"]) {
      expect(visible).toContain(translate(loc, `settings.builtinTools.tool.${name}.title`));
      expect(visible).toContain(translate(loc, `settings.builtinTools.tool.${name}.desc`));
    }
    const checkboxes = html.match(/<input[^>]+type="checkbox"[^>]*>/g) ?? [];
    expect(checkboxes).toHaveLength(3);
    for (const input of checkboxes) expect(input).toContain("disabled");
    expect(userFacingText(html)).not.toMatch(/skill_search|get_domain_knowledge_local|KB_source\.json|search_papers_local|\bMCP\b/i);
  });
});
