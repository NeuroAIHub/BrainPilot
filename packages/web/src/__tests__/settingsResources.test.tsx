import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { McpServerEntry, ProviderProfile } from "../contracts/backend";
import type { SettingsResource } from "../components/settings/settingsResources";

// No jsdom in this package, so the dialog is rendered with react-dom/server
// (same convention as mcpByokCard.test.tsx). Effects don't run under SSR, which
// is exactly what we want here: the resource hook is stubbed so each load state
// can be asserted directly. Keys are echoed verbatim by the i18n stub.
vi.mock("../i18n/useT", () => ({ useT: () => (k: string) => k }));
vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", username: "u1", createdAt: "1970-01-01" }, isAuthReady: true }),
}));
vi.mock("../contexts/PreferencesContext", () => ({
  usePreferences: () => ({
    theme: "system",
    language: "zh-CN",
    security: { confirmDangerousActions: true },
    notifications: { agentDone: true },
    setTheme: () => {},
    setLanguage: () => {},
    setSecurity: () => {},
    setNotifications: () => {},
  }),
}));
vi.mock("../components/settings/KnowledgeBasePanel", () => ({ KnowledgeBasePanel: () => null }));
vi.mock("../components/settings/BuiltinToolsSection", () => ({ BuiltinToolsSection: () => null }));
// Pin the deployment capabilities the nav derives from (tabs are computed at
// module load), so these assertions don't depend on the ambient build flags.
vi.mock("../config", () => ({
  runtimeConfig: {
    useMockBackend: false,
    localMode: false,
    knowledgeBaseSettingsEnabled: true,
    pluginsSettingsEnabled: true,
    homeUrl: "/",
  },
}));

const resources = vi.hoisted(() => ({
  current: null as unknown,
}));
vi.mock("../components/settings/useSettingsResources", () => ({
  useSettingsResources: () => resources.current,
}));

import { SettingsDialog, type SettingsTab } from "../components/settings/SettingsDialog";

const idle = <T,>(): SettingsResource<T[]> => ({ status: "idle", data: null, error: null });
const loading = <T,>(): SettingsResource<T[]> => ({ status: "loading", data: null, error: null });
const ready = <T,>(data: T[]): SettingsResource<T[]> => ({ status: "ready", data, error: null });
const failed = <T,>(error: string, data: T[] | null = null): SettingsResource<T[]> => ({
  status: "error",
  data,
  error,
});

const profile = (id: string, overrides: Partial<ProviderProfile> = {}): ProviderProfile => ({
  id,
  name: id,
  baseUrl: "https://api.anthropic.com",
  api: "anthropic-messages",
  adapter: "auto",
  isShared: false,
  models: ["m"],
  reasoningModels: [],
  icon: "circle",
  iconColor: "#111111",
  notes: "",
  isActive: false,
  apiKeyMasked: "sk-1••••2345",
  createdAt: 0,
  updatedAt: 0,
  healthStatus: "unknown",
  modelHealth: [],
  ...overrides,
});

function render(
  state: {
    providers?: SettingsResource<ProviderProfile[]>;
    mcpServers?: SettingsResource<McpServerEntry[]>;
    installedPlugins?: SettingsResource<unknown[]>;
  },
  initialTab: SettingsTab = "providers",
) {
  resources.current = {
    providers: state.providers ?? ready<ProviderProfile>([]),
    mcpServers: state.mcpServers ?? ready<McpServerEntry>([]),
    installedPlugins: state.installedPlugins ?? ready<unknown>([]),
    mcpByok: null,
    reloadProviders: async () => {},
    reloadMcpServers: async () => {},
    reloadPlugins: async () => {},
    refreshMcpByok: async () => {},
    updateProviders: () => {},
    updateMcpServers: () => {},
  };
  return renderToStaticMarkup(
    <SettingsDialog isOpen onClose={() => {}} initialTab={initialTab} />,
  );
}

beforeEach(() => {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("SettingsDialog — section load states (#556 follow-up)", () => {
  it("never claims 'no providers' while the request is in flight", () => {
    const html = render({ providers: loading<ProviderProfile>() });
    expect(html).not.toContain("settings.providers.empty");
    expect(html).toContain("settings.loading");
  });

  it("never claims 'no providers' on a fresh open before the request starts", () => {
    const html = render({ providers: idle<ProviderProfile>() });
    expect(html).not.toContain("settings.providers.empty");
  });

  it("shows friendly copy plus a retry on failure — not the raw 404, not an empty state", () => {
    const html = render({ providers: failed<ProviderProfile>("404 Not Found") });
    expect(html).toContain("settings.providers.loadFailed");
    expect(html).toContain("settings.section.retry");
    expect(html).not.toContain("settings.providers.empty");
    // The transport detail lives inside the collapsed technical disclosure.
    expect(html).toContain("settings-section-state__technical");
    expect(html).toContain("<code>404 Not Found</code>");
  });

  it("shows the empty state only for a confirmed empty success", () => {
    const html = render({ providers: ready<ProviderProfile>([]) });
    expect(html).toContain("settings.providers.empty");
    expect(html).not.toContain("settings.providers.loadFailed");
  });

  it("offers exactly one add action in the confirmed empty state", () => {
    const html = render({ providers: ready<ProviderProfile>([]) });
    expect((html.match(/settings\.providers\.add/g) ?? [])).toHaveLength(1);
  });

  it("keeps cached providers on screen next to a refresh error", () => {
    const html = render({ providers: failed("boom", [profile("kept")]) });
    expect(html).toContain("kept");
    expect(html).toContain("settings.providers.loadFailed");
    expect(html).not.toContain("settings.providers.empty");
  });

  it("does not leak a provider load error onto other tabs", () => {
    const state = { providers: failed<ProviderProfile>("404 Not Found") };
    const preferences = render(state, "preferences");
    expect(preferences).not.toContain("settings.providers.loadFailed");
    expect(preferences).toContain("settings.prefs.title");

    const account = render(state, "account");
    expect(account).not.toContain("settings.providers.loadFailed");
  });

  it("keeps an MCP failure out of the providers tab and vice versa", () => {
    const providersTab = render(
      { providers: ready([profile("p1")]), mcpServers: failed<McpServerEntry>("mcp down") },
      "providers",
    );
    expect(providersTab).toContain("p1");
    expect(providersTab).not.toContain("settings.mcp.loadFailed");

    const mcpTab = render(
      { providers: ready([profile("p1")]), mcpServers: failed<McpServerEntry>("mcp down") },
      "mcp",
    );
    expect(mcpTab).toContain("settings.mcp.loadFailed");
    expect(mcpTab).not.toContain("settings.mcp.empty");
  });

  it("renders the plugin section's own failure without an empty state", () => {
    const html = render({ installedPlugins: failed<unknown>("404 Not Found") }, "plugins");
    expect(html).toContain("settings.plugins.loadFailed");
    expect(html).not.toContain("settings.plugins.empty");
  });
});

describe("SettingsDialog — shared provider affordances", () => {
  it("offers no Edit/Remove for a shared profile with an arbitrary id", () => {
    // Cloud preset ids look like "preset-1"; only isShared is authoritative.
    const html = render({ providers: ready([profile("preset-1", { isShared: true })]) });
    expect(html).toContain("settings.providers.shared");
    expect(html).not.toContain("settings.providers.edit");
    expect(html).not.toContain("settings.providers.remove");
    // Use and Test remain available — the backend allows both.
    expect(html).toContain("settings.providers.test");
    expect(html).toContain("settings.providers.use");
  });

  it("keeps full actions for a private profile whose id merely looks shared", () => {
    const html = render({ providers: ready([profile("shared_legacy", { isShared: false })]) });
    expect(html).toContain("settings.providers.private");
    expect(html).toContain("settings.providers.edit");
    expect(html).toContain("settings.providers.remove");
  });
});


describe("Provider information density", () => {
  it("keeps three provider summaries and actions outside closed connection/model details", () => {
    const profiles = [12, 7, 3].map((count, index) => profile(`Provider-${index}`, {
      models: Array.from({ length: count }, (_, model) => `model-${index}-${model}`),
      isActive: index === 0,
    }));
    const html = render({ providers: ready(profiles) });
    const sections = [...html.matchAll(/<details[^>]*>[\s\S]*?<\/details>/g)].map(([section]) => section);
    expect(sections).toHaveLength(3);
    expect(sections.every((section) => !/^<details[^>]*\sopen/.test(section))).toBe(true);
    const primary = html.replace(/<details[^>]*>[\s\S]*?<\/details>/g, "");
    for (const provider of profiles) {
      expect(primary).toContain(provider.name);
      for (const model of provider.models) {
        expect(primary).not.toContain(model);
        expect(html.split(`>${model}<`).length - 1).toBe(1);
      }
    }
    expect(primary).toContain("settings.providers.default");
    expect(primary).toContain("settings.providers.use");
    expect(primary).toContain("settings.providers.health.unknown");
    expect(primary).not.toContain("settings.providers.empty");
    expect(primary).not.toContain("sk-1");
    expect(html).toContain("sk-1");
  });
  it("shows the active default once and omits the disabled default action", () => {
    const html = render({ providers: ready([profile("only", { isActive: true })]) });
    const primary = html.replace(/<details[^>]*>[\s\S]*?<\/details>/g, "");
    expect(primary).toContain("provider-active-pill");
    expect((primary.match(/settings\.providers\.default/g) ?? [])).toHaveLength(1);
    expect(primary).not.toContain("settings.providers.use");
  });

  it("keeps health in the summary and moves read-only access into details", () => {
    const html = render({ providers: ready([profile("Shared", { isShared: true, healthStatus: "healthy" })]) });
    const primary = html.replace(/<details[^>]*>[\s\S]*?<\/details>/g, "");
    expect(primary).toContain("settings.providers.health.healthy");
    expect(primary).not.toContain("settings.providers.readOnly");
    expect(primary).toContain("settings.providers.test");
    expect(primary).not.toContain("settings.providers.edit");
    expect(primary).not.toContain("settings.providers.remove");
    expect(html).toContain("settings.providers.readOnly");
  });

  // R2: a second dot after the provider name read as unexplained chrome. The
  // health dot now precedes the status text it colors, and the visible text is
  // the only thing that names the state.
  it("places the health dot with the status text, not after the provider name", () => {
    const html = render({ providers: ready([profile("Provider", { healthStatus: "degraded" })]) });
    const nameRow = html.match(/<strong>([\s\S]*?)<\/strong>/)?.[1] ?? "";
    expect(nameRow).toContain("provider-color-dot");
    expect(nameRow).toContain("Provider");
    expect(nameRow).not.toContain("provider-health-dot");

    const summary = html.match(/<div class="provider-summary">([\s\S]*?)<\/div>/)?.[1] ?? "";
    expect(summary).toContain("provider-health-dot provider-health-dot--degraded");
    expect(summary).toContain("settings.providers.health.degraded");
    expect(summary.indexOf("provider-health-dot")).toBeLessThan(
      summary.indexOf("settings.providers.health.degraded"),
    );
    expect(summary).toContain('aria-hidden="true"');
  });
});
