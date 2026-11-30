import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProviderProfile } from "../contracts/backend";
import type { SettingsResource } from "../components/settings/settingsResources";
import { shouldConfirmProviderRemoval } from "../components/settings/providerSettingsView";
import { resolveEscapeLayer } from "../components/settings/settingsModalStack";

vi.mock("../i18n/useT", () => ({ useT: () => (k: string) => k }));
vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", username: "u1", createdAt: "1970-01-01" }, isAuthReady: true }),
}));
vi.mock("../contexts/PreferencesContext", () => ({
  usePreferences: () => ({
    theme: "system", language: "zh-CN", security: { confirmDangerousActions: true },
    notifications: { agentDone: true }, setTheme: () => {}, setLanguage: () => {},
    setSecurity: () => {}, setNotifications: () => {},
  }),
}));
vi.mock("../components/settings/KnowledgeBasePanel", () => ({ KnowledgeBasePanel: () => null }));
vi.mock("../components/settings/BuiltinToolsSection", () => ({ BuiltinToolsSection: () => null }));
vi.mock("../config", () => ({
  runtimeConfig: { useMockBackend: false, localMode: false, knowledgeBaseSettingsEnabled: true, pluginsSettingsEnabled: true, homeUrl: "/" },
}));
const resources = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../components/settings/useSettingsResources", () => ({
  useSettingsResources: () => resources.current,
}));
import { SettingsDialog } from "../components/settings/SettingsDialog";

const ready = <T,>(data: T[]): SettingsResource<T[]> => ({ status: "ready", data, error: null });
const profile = (id: string, overrides: Partial<ProviderProfile> = {}): ProviderProfile => ({
  id, name: id, baseUrl: "https://api.anthropic.com", api: "anthropic-messages", adapter: "auto",
  isShared: false, models: ["m"], reasoningModels: [], icon: "circle", iconColor: "#111111",
  notes: "", isActive: false, apiKeyMasked: "sk-1••••2345", createdAt: 0, updatedAt: 0,
  healthStatus: "unknown", modelHealth: [], ...overrides,
});

function render(providers: ProviderProfile[]) {
  resources.current = {
    providers: ready(providers), mcpServers: ready([]), installedPlugins: ready([]), mcpByok: null,
    reloadProviders: async () => {}, reloadMcpServers: async () => {}, reloadPlugins: async () => {},
    refreshMcpByok: async () => {}, updateProviders: () => {}, updateMcpServers: () => {},
  };
  return renderToStaticMarkup(<SettingsDialog isOpen onClose={() => {}} initialTab="providers" />);
}

describe("UX3 — removing the only default model service", () => {
  it("keeps the remove button enabled for the only active provider", () => {
    const html = render([profile("only", { isActive: true })]);
    const remove = [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)]
      .map((match) => match[0])
      .find((button) => button.includes("settings.providers.remove")) ?? "";
    expect(remove).toContain("settings.providers.remove");
    expect(remove).not.toContain("disabled");
  });

  it("keeps the active row's remove button disabled when another provider exists", () => {
    const html = render([profile("active", { isActive: true }), profile("other")]);
    const buttons = [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)]
      .map((match) => match[0])
      .filter((button) => button.includes("settings.providers.remove"));
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain("disabled");
    expect(buttons[1]).not.toContain("disabled");
  });

  it("asks for confirmation exactly when the last removable provider would be cleared", () => {
    const only = profile("only", { isActive: true });
    expect(shouldConfirmProviderRemoval([only], only)).toBe(true);
    expect(shouldConfirmProviderRemoval([only, profile("other")], only)).toBe(false);
    const shared = profile("shared", { isShared: true });
    expect(shouldConfirmProviderRemoval([shared], shared)).toBe(false);
  });

  it("treats the removal confirmation as the topmost Escape layer", () => {
    expect(resolveEscapeLayer({
      isSettingsOpen: true,
      isProviderFormOpen: false,
      isMcpFormOpen: false,
      isRemoveConfirmOpen: true,
    })).toBe("remove-confirm");
    expect(resolveEscapeLayer({
      isSettingsOpen: true,
      isProviderFormOpen: true,
      isMcpFormOpen: false,
      isRemoveConfirmOpen: false,
    })).toBe("provider");
  });
});
