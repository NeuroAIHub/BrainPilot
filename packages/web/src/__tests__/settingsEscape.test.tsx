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
    const titleId = tab === "providers" ? "provider-form-title" : "mcp-form-title";
    const hostDialogs = () => root!.root.findAll(node =>
      typeof node.type === "string" && node.props["aria-modal"] === "true");
    expect(dialogs()).toHaveLength(1);
    expect(hostDialogs()).toHaveLength(1);
    expect(hostDialogs()[0]!.props["aria-labelledby"]).toBe(titleId);
    expect(root!.root.findByProps({ id: titleId }).type).toBe("h3");
    expect(root!.root.findAllByType("form").some(form =>
      form.props.className?.includes("provider-form--modal"))).toBe(true);
    expect(press("ArrowUp")).toBe(false);
    expect(dialogs()).toHaveLength(1);
    expect(hostDialogs()[0]!.props["aria-labelledby"]).toBe(titleId);
    expect(press("Escape")).toBe(true);
    expect(dialogs()).toHaveLength(1);
    expect(hostDialogs()[0]!.props["aria-labelledby"]).toBe("settings-dialog-title");
    expect(root!.root.findAllByProps({ id: titleId })).toHaveLength(0);
    expect(root!.root.findByProps({ className: "settings-overview" }).props.hidden).toBe(false);
    expect(root!.root.findAllByType("button").find(b => b.children.includes(addLabel))).toBeDefined();
    expect(close).not.toHaveBeenCalled();
    expect(press("Escape")).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
    act(() => { root!.unmount(); });
    root = undefined;
    expect(press("Escape")).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
