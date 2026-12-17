import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n/translate";

// D16 — researcher-facing labels and real toggle behavior in both languages.

const locale = vi.hoisted(() => ({ current: "zh-CN" as "zh-CN" | "en-US" }));
const toggles = vi.hoisted(() => ({
  get: vi.fn(async () => ({})),
  update: vi.fn(async (next: Record<string, boolean>) => next),
}));

vi.mock("../i18n/useT", async () => {
  const actual = await vi.importActual<typeof import("../i18n/translate")>("../i18n/translate");
  // Keep one stable `t` identity, like the real useCallback-based hook; a fresh
  // function per render would retrigger BuiltinToolsSection's load effect.
  const t = (key: string, vars?: Record<string, string | number>) =>
    actual.translate(locale.current, key, vars);
  return { useT: () => t };
});
vi.mock("../utils/api", () => ({ api: { toolToggles: toggles } }));

import { BuiltinToolsSection } from "../components/settings/BuiltinToolsSection";

const ids = ["skill_search", "get_domain_knowledge_local", "search_papers_local"] as const;
const internal = /skill_search|get_domain_knowledge_local|search_papers_local|KB_source\.json|\bMCP\b/i;
let tree: ReactTestRenderer | undefined;

async function renderSection(loc: "zh-CN" | "en-US") {
  locale.current = loc;
  await act(async () => { tree = create(<BuiltinToolsSection />); });
  return tree!.root;
}

afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  vi.clearAllMocks();
});

describe.each(["zh-CN", "en-US"] as const)("built-in tools (%s)", (loc) => {
  it("labels all three functions, shows their current state and hides protocol names", async () => {
    toggles.get.mockResolvedValueOnce({ get_domain_knowledge_local: false });
    const root = await renderSection(loc);
    const boxes = root.findAllByType("input");
    expect(boxes).toHaveLength(ids.length);
    expect(new Set(boxes.map(box => box.props.id)).size).toBe(ids.length);
    for (const id of ids) {
      const title = translate(loc, `settings.builtinTools.tool.${id}.title`);
      const description = translate(loc, `settings.builtinTools.tool.${id}.desc`);
      const box = boxes.find(input => input.props.title === title)!;
      expect(box.props.type).toBe("checkbox");
      expect(box.props.checked).toBe(id !== "get_domain_knowledge_local");
      expect(box.props.disabled).toBe(false);
      const labels = root.findAllByType("label").filter(label => label.props.htmlFor === box.props.id);
      expect(labels.some(label => label.findAllByType("strong").some(x => x.children.includes(title)))).toBe(true);
      expect(root.findAllByType("span").some(x => x.children.includes(description))).toBe(true);
    }
    for (const node of root.findAll(node => typeof node.type === "string")) {
      expect(node.children.filter(x => typeof x === "string").join(" ")).not.toMatch(internal);
      expect([node.props.title, node.props["aria-label"]].join(" ")).not.toMatch(internal);
    }
    expect(toggles.update).not.toHaveBeenCalled();
  });

  it("disables changes before load and does not save on failure", async () => {
    toggles.get.mockRejectedValueOnce(new Error("Offline"));
    const root = await renderSection(loc);
    const boxes = root.findAllByType("input");
    expect(boxes).toHaveLength(3);
    expect(boxes.every(input => input.props.disabled)).toBe(true);
    expect(toggles.update).not.toHaveBeenCalled();
  });

  it("writes only the selected flag and restores it with a folded diagnostic on failure", async () => {
    const root = await renderSection(loc);
    toggles.update.mockRejectedValueOnce(new Error("Offline"));
    const title = translate(loc, "settings.builtinTools.tool.skill_search.title");
    const checkbox = () => root.findAllByType("input").find(input => input.props.title === title)!;
    expect(checkbox().props.checked).toBe(true);
    await act(async () => { checkbox().props.onChange({ target: { checked: false } }); });
    expect(toggles.update).toHaveBeenCalledTimes(1);
    expect(toggles.update).toHaveBeenCalledWith({ skill_search: false });
    expect(checkbox().props.checked).toBe(true);
    const alert = root.findByProps({ role: "alert" });
    const details = alert.findByType("details");
    expect(details.props.open).toBeFalsy();
    expect(details.findByType("code").children.join("")).toContain("Offline");
  });
});
