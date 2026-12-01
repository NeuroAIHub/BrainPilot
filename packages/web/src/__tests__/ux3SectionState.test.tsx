import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsSectionState } from "../components/settings/SettingsSectionState";

describe("UX3 — one settings section loading/failure structure", () => {
  const renderState = (status: "loading" | "error") => renderToStaticMarkup(
    <SettingsSectionState
      status={status}
      message={status === "loading" ? "settings.loading" : "settings.providers.loadFailed"}
      detail={status === "error" ? "404 Not Found" : null}
      retryLabel="settings.section.retry"
      onRetry={() => {}}
    />,
  );

  it("renders loading and failure with the same line + retry structure", () => {
    for (const status of ["loading", "error"] as const) {
      const html = renderState(status);
      const root = html.match(/^<div class="settings-section-state[^"]*"[^>]*>/)?.[0] ?? "";
      expect(root).not.toBe("");
      expect((html.match(/<button/g) ?? [])).toHaveLength(1);
      expect((html.match(/settings\.section\.retry/g) ?? [])).toHaveLength(1);
      expect((html.match(/<span/g) ?? [])).toHaveLength(1);
    }
  });

  it("keeps the retry visible while loading but not actionable", () => {
    const loading = renderState("loading");
    expect(loading).toContain('aria-disabled="true"');
    expect(loading).toContain('aria-busy="true"');
  });

  it("folds the transport detail on failure instead of making it the visible line", () => {
    const error = renderState("error");
    expect(error).toContain("settings-section-state__technical");
    expect(error).toContain("<code>404 Not Found</code>");
    expect(error).toContain("settings.providers.loadFailed");
    expect(error).not.toContain("<span>404 Not Found</span>");
  });
});

import { vi } from "vitest";
vi.mock("../i18n/useT", () => ({ useT: () => (k: string) => k }));
vi.mock("../utils/api", () => ({
  api: { toolToggles: { get: async () => ({}), update: async () => ({}) } },
}));
import { BuiltinToolsSection } from "../components/settings/BuiltinToolsSection";

describe("UX3 — built-in tools use the shared section state", () => {
  it("renders the loading sentence plus the same Retry control", () => {
    const html = renderToStaticMarkup(<BuiltinToolsSection />);
    expect(html).toContain("settings.builtinTools.loading");
    expect(html).toContain("settings.section.retry");
    expect(html).toContain("settings-section-state");
  });
});
