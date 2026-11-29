import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProviderProfile } from "../contracts/backend";
import type { SettingsResource } from "../components/settings/settingsResources";
import { providerApiLabel } from "../components/settings/providerSettingsView";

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
  isShared: false, models: ["m1", "m2"], reasoningModels: [], icon: "circle", iconColor: "#111111",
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

describe("UX3 — provider summary density", () => {
  it("keeps only name, status, model count and the default pill in the summary", () => {
    const html = render([profile("Shared", { isShared: true, isActive: true, healthStatus: "healthy" })]);
    const summary = html.match(/<div class="provider-summary">([\s\S]*?)<\/div>/)?.[1] ?? "";
    expect(summary).toContain("settings.providers.health.healthy");
    expect(summary).toContain("settings.providers.modelCount");
    expect(summary).toContain("settings.providers.default");
    expect(summary).not.toContain("settings.providers.readOnly");
    expect(summary).not.toContain("sk-1");
    expect(summary).not.toContain("api.anthropic.com");
  });

  it("moves key, base URL, protocol and context window into Details", () => {
    const html = render([profile("Provider", { contextWindow: 1_000_000, isShared: true })]);
    const details = html.match(/<details[^>]*>([\s\S]*?)<\/details>/)?.[1] ?? "";
    expect(details).toContain("sk-1••••2345");
    expect(details).toContain("https://api.anthropic.com");
    expect(details).toContain("settings.providers.protocol");
    expect(details).toContain(providerApiLabel("anthropic-messages"));
    expect(details).toContain("settings.providers.contextWindow");
    expect(details).toContain("1M");
    expect(details).toContain("settings.providers.readOnly");
  });

  it("does not wrap the summary row", () => {
    const css = readFileSync(fileURLToPath(new URL("../styles/global.css", import.meta.url)), "utf8");
    const rule = css.match(/\.provider-summary\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("flex-wrap: nowrap");
  });

  it("labels protocol ids for people", () => {
    expect(providerApiLabel("anthropic-messages")).toBe("Anthropic Messages");
    expect(providerApiLabel("openai-responses")).toBe("OpenAI Responses");
    expect(providerApiLabel("azure-openai-responses")).toBe("Azure OpenAI Responses");
  });
});
