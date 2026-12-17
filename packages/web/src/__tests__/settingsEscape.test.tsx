import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsDialog } from "../components/settings/SettingsDialog";

vi.mock("../i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: null, isAuthReady: true }) }));
vi.mock("../contexts/PreferencesContext", () => ({
  usePreferences: () => ({
    language: "zh-CN", theme: "system",
    security: { confirmDangerousActions: true }, notifications: { agentDone: true },
  }),
}));
vi.mock("../utils/api", () => ({ api: { getVersion: async () => ({ version: "fixture" }) } }));
vi.mock("../components/settings/useSettingsResources", () => ({
  useSettingsResources: () => {
    const empty = { status: "ready", data: [], error: null };
    return { providers: empty, mcpServers: empty, installedPlugins: empty, mcpByok: null };
  },
}));

let root: ReactTestRenderer | undefined;
const close = vi.fn();

function press(key: string) {
  const event = Object.assign(new Event("keydown", { cancelable: true }), { key });
  act(() => { document.dispatchEvent(event); });
  return event.defaultPrevented;
}

beforeEach(() => {
  close.mockClear();
  // Node 24 does not remove capture listeners with the boolean shorthand.
  // Preserve browser capture matching when exercising the actual cleanup.
  const doc = new EventTarget();
  const remove = doc.removeEventListener.bind(doc);
  doc.removeEventListener = (type, listener, options) =>
    remove(type, listener, typeof options === "boolean" ? { capture: options } : options);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("window", Object.assign(new EventTarget(), {
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
  }));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
});

describe("settings Escape handling", () => {
  it.each([
    ["providers", "settings.providers.add"],
    ["mcp", "settings.mcp.addServer"],
  ] as const)("closes only the topmost %s form, then settings", async (tab, addLabel) => {
    await act(async () => { root = create(<SettingsDialog isOpen onClose={close} initialTab={tab} />); });
    const dialogs = () => root!.root.findAllByProps({ role: "dialog" });
    const add = root!.root.findAllByType("button").find(b => b.children.includes(addLabel));
    expect(add).toBeDefined();
    expect(dialogs()).toHaveLength(1);
    act(() => { add!.props.onClick(); });
    expect(dialogs()).toHaveLength(2);
    expect(press("ArrowUp")).toBe(false);
    expect(dialogs()).toHaveLength(2);
    expect(press("Escape")).toBe(true);
    expect(dialogs()).toHaveLength(1);
    expect(close).not.toHaveBeenCalled();
    expect(press("Escape")).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
    act(() => { root!.unmount(); });
    root = undefined;
    expect(press("Escape")).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
