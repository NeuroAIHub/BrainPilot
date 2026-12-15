import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeProviderProfile, type ProviderProfile } from "../contracts/backend";
import {
  resolveComposerSelection,
  useComposerProviders,
  type ComposerSelection,
  type UseComposerProvidersResult,
} from "../components/chat/useComposerProviders";

const pro = "deepseek-v4-pro";
const flash = "deepseek-flash";
const empty: ComposerSelection = { activeProvider: null, selectedModel: "", source: "none" };

function shared(overrides: Partial<ProviderProfile> = {}) {
  return normalizeProviderProfile({
    id: "shared", name: "Shared", models: [pro, flash], isActive: true, isShared: true,
    draftModel: flash, ...overrides,
  });
}

type Selection = Parameters<typeof resolveComposerSelection>[0];
function pick(profile: ProviderProfile, overrides: Partial<Selection> = {}) {
  return resolveComposerSelection({ profiles: [profile], current: empty, isDraft: true, ...overrides });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("shared provider draft model", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("respects the draft suggestion without changing the provider's model order", () => {
    const profile = shared();
    expect(pick(profile).selectedModel).toBe(flash);
    expect(pick(profile, { preferredModel: "retired" }).selectedModel).toBe(flash);
    expect(profile.models).toEqual([pro, flash]);
  });

  it("does not use a private, unknown, unavailable or absent suggestion", () => {
    for (const profile of [
      shared({ isShared: false }),
      shared({ draftModel: "not-listed" }),
      shared({ modelHealth: [{ model: flash, status: "unavailable" }] }),
      shared({ draftModel: undefined }),
    ]) expect(pick(profile).selectedModel).toBe(pro);
  });

  it("keeps manual picks ahead of settings and valid preferences ahead of the suggestion", () => {
    const profile = shared();
    expect(pick(profile, { preferredModel: pro })).toMatchObject({ selectedModel: pro, source: "preference" });
    const current: ComposerSelection = { activeProvider: profile, selectedModel: pro, source: "manual" };
    expect(pick(profile, { current, preferredModel: flash })).toMatchObject({ selectedModel: pro, source: "manual" });
  });

  it("never applies the draft hint to old sessions, including provider-only sessions", () => {
    const profile = shared();
    for (const sessionProviderId of [undefined, profile.id]) {
      const history = { isDraft: false, sessionProviderId };
      expect(pick(profile, history).selectedModel).toBe(pro);
      for (const sessionModelId of [pro, flash, "retired"]) {
        expect(pick(profile, { ...history, sessionModelId }).selectedModel).toBe(sessionModelId);
      }
    }
  });

  it("keeps shared history on the disk default despite a stale pick or failing health", () => {
    for (const sessionProviderId of [undefined, "shared"]) {
      const profile = shared({ modelHealth: [{ model: pro, status: "unavailable" }] });
      const current: ComposerSelection = { activeProvider: profile, selectedModel: flash, source: "auto" };
      const input = { isDraft: false, sessionProviderId, current, preferredModel: flash };
      expect(pick(profile, input).selectedModel).toBe(pro);
      expect(pick(profile, { ...input, sessionModelId: flash }).selectedModel).toBe(flash);
      expect(pick({ ...profile, isShared: false }, input).selectedModel).toBe(flash);
    }
  });

  for (const order of ["settings-first", "list-first"]) {
    it.each(["", pro])(`${order} with preferred model "%s"`, async (model) => {
      vi.stubGlobal("window", {
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
        setInterval: vi.fn(), clearInterval: vi.fn(),
      });
      const list = deferred<ProviderProfile[]>();
      const settings = deferred<{ model: string }>();
      const profile = shared();
      const api = {
        providers: { list: () => list.promise, health: async () => [] },
        settings: { get: () => settings.promise },
      };
      let result!: UseComposerProvidersResult;
      function Probe() {
        result = useComposerProviders({ api, isDraft: true, sessionKey: "draft", fallbackError: "offline" });
        return null;
      }
      let tree!: ReactTestRenderer;
      act(() => { tree = create(createElement(Probe)); });
      try {
        if (order === "settings-first") {
          await act(async () => settings.resolve({ model }));
          await act(async () => list.resolve([profile]));
        } else {
          await act(async () => list.resolve([profile]));
          expect(result.selectedModel).toBe(flash);
          await act(async () => settings.resolve({ model }));
        }
        expect(result.selectedModel).toBe(model || flash);
        expect(result.activeProvider?.models).toEqual([pro, flash]);
      } finally {
        act(() => tree.unmount());
      }
    });
  }
});
