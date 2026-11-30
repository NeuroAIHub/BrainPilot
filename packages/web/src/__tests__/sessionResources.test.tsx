import { describe, expect, it } from "vitest";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { Session } from "../contracts/backend";
import { SessionResourcesPanel } from "../components/chat/SessionResourcesPanel";
import {
  clearResources,
  emptyResourceSelection,
  resourcesForRequest,
  resourcesForUpdate,
  selectionFromResources,
  selectionFromSession,
  selectedResourceChips,
  toggleResource,
  visibleResourceChips,
  type SessionResourceCatalog,
  type SessionResourceSelection,
} from "../components/chat/sessionResources";

const t = (key: string, vars?: Record<string, string | number>) =>
  vars ? `${key}:${Object.values(vars).join(",")}` : key;

const catalog: SessionResourceCatalog = {
  skills: [
    { id: "cat/a", name: "Alpha", description: "alpha skill", source: "builtin" },
    { id: "cat/b", name: "Beta", description: "beta skill", source: "builtin" },
    { id: "99_Marketplace_x/installed", name: "Installed", description: "from marketplace", source: "installed" },
  ],
  knowledgeBases: [{ id: "local", name: "本地知识库", description: "local", source: "builtin" }],
  datasets: [{
    id: "ds1",
    name: "Dataset one",
    description: "not selectable yet",
    source: "builtin",
    disabled: true,
    disabledReason: "暂不支持按对话选择",
  }],
  tools: [{ id: "browser", name: "browser", description: "playwright", source: "installed" }],
  loading: false,
  errors: {},
};

function selectedA(): SessionResourceSelection {
  return { ...emptyResourceSelection(), skillIds: ["cat/a"] };
}

function findButton(renderer: ReactTestRenderer, label: string) {
  return renderer.root.findAllByType("button").find((button) => button.props.children === label);
}

describe("session resource selection", () => {
  it("opens with four tabs and the selected count", () => {
    const renderer = create(
      <SessionResourcesPanel
        catalog={catalog}
        onClear={() => {}}
        onClose={() => {}}
        onQueryChange={() => {}}
        onTabChange={() => {}}
        onToggle={() => {}}
        query=""
        selection={selectedA()}
        t={t}
        tab="skills"
      />,
    );
    const tree = renderer.root;
    expect(tree.findByProps({ "data-testid": "session-resources-panel" })).toBeDefined();
    expect(tree.findAll((node) => node.props.role === "tab")).toHaveLength(4);
    expect(tree.findAllByType("input").some((input) => input.props.type === "search")).toBe(true);
    expect(tree.findAll((node) => typeof node.props.children === "string" && node.props.children.startsWith("chat.resources.selectedCount:")))
      .toHaveLength(1);
    expect(tree.findAll((node) => node.props.children === "chat.resources.hint")).toHaveLength(1);
  });

  it("checks and clears rows through the panel callbacks", () => {
    const toggles: unknown[] = [];
    const clears: number[] = [];
    const renderer = create(
      <SessionResourcesPanel
        catalog={catalog}
        onClear={() => clears.push(1)}
        onClose={() => {}}
        onQueryChange={() => {}}
        onTabChange={() => {}}
        onToggle={(...args: unknown[]) => toggles.push(args)}
        query=""
        selection={selectedA()}
        t={t}
        tab="skills"
      />,
    );
    const box = renderer.root.findByProps({ "data-testid": "resource-checkbox-skills-cat/b" });
    act(() => box.props.onChange({ target: { checked: true } }));
    expect(toggles).toEqual([["skills", "cat/b", true]]);
    act(() => findButton(renderer, "chat.resources.clear")!.props.onClick());
    expect(clears).toHaveLength(1);
  });

  it("renders dataset rows disabled and never toggles them", () => {
    const toggles: unknown[] = [];
    const renderer = create(
      <SessionResourcesPanel
        catalog={catalog}
        onClear={() => {}}
        onClose={() => {}}
        onQueryChange={() => {}}
        onTabChange={() => {}}
        onToggle={(...args: unknown[]) => toggles.push(args)}
        query=""
        selection={emptyResourceSelection()}
        t={t}
        tab="datasets"
      />,
    );
    const box = renderer.root.findByProps({ "data-testid": "resource-checkbox-datasets-ds1" });
    expect(box.props.disabled).toBe(true);
    expect(toggleResource(emptyResourceSelection(), "datasets", "ds1", true)).toEqual(emptyResourceSelection());
    expect(toggles).toHaveLength(0);
  });

  it("restores each conversation's own selection", () => {
    const a: Session = {
      id: "a", title: "A", createdAt: "", updatedAt: "",
      resources: { skillIds: ["cat/a"], knowledgeBaseIds: ["local"], datasetIds: [], toolIds: ["browser"] },
    };
    const b: Session = {
      id: "b", title: "B", createdAt: "", updatedAt: "",
      resources: { skillIds: ["cat/b"], knowledgeBaseIds: [], datasetIds: [], toolIds: [] },
    };
    expect(selectionFromSession(a, catalog).skillIds).toEqual(["cat/a"]);
    expect(selectionFromSession(b, catalog).skillIds).toEqual(["cat/b"]);
    expect(selectionFromSession(b, catalog).knowledgeBaseIds).toEqual([]);
    // A legacy session with no stored scope means "everything available":
    // nothing is checked and the composer shows no chips.
    const inherited = selectionFromSession({ ...b, resources: undefined }, catalog);
    expect(inherited.skillIds).toEqual([]);
    expect(inherited.knowledgeBaseIds).toEqual([]);
    expect(inherited.toolIds).toEqual([]);
    expect(selectedResourceChips(inherited, catalog)).toEqual([]);
  });

  it("clears the four scoped kinds but leaves built-in switches alone", () => {
    const cleared = clearResources({
      skillIds: ["cat/a"],
      knowledgeBaseIds: ["local"],
      datasetIds: [],
      toolIds: ["browser"],
      builtinToolIds: ["skill_search"],
    });
    expect(cleared).toEqual({
      skillIds: [],
      knowledgeBaseIds: [],
      datasetIds: [],
      toolIds: [],
      builtinToolIds: ["skill_search"],
    });
    // Clearing means "back to everything available", never "send empty arrays".
    expect(resourcesForUpdate(cleared)).toEqual({ builtinToolIds: ["skill_search"] });
  });

  it("treats a stored scope equal to every available item as 'all available'", () => {
    const allSkills = ["cat/a", "cat/b", "99_Marketplace_x/installed"];
    const full = selectionFromResources(
      { skillIds: allSkills, knowledgeBaseIds: ["local"], toolIds: ["browser"] },
      catalog,
    );
    expect(full.skillIds).toEqual([]);
    expect(full.knowledgeBaseIds).toEqual([]);
    expect(full.toolIds).toEqual([]);
    expect(selectedResourceChips(full, catalog)).toEqual([]);

    const partial = selectionFromResources(
      { skillIds: ["cat/b"], knowledgeBaseIds: [], toolIds: [] },
      catalog,
    );
    expect(partial.skillIds).toEqual(["cat/b"]);
    expect(selectedResourceChips(partial, catalog).map((chip) => chip.id)).toEqual(["cat/b"]);
  });

  it("keeps omitted and empty stored kinds at 'all available'", () => {
    const omitted = selectionFromResources({ skillIds: ["cat/a"] }, catalog);
    expect(omitted.knowledgeBaseIds).toEqual([]);
    expect(omitted.toolIds).toEqual([]);
    expect(selectedResourceChips(omitted, catalog).map((chip) => chip.id)).toEqual(["cat/a"]);

    const explicitlyEmpty = selectionFromResources(
      { skillIds: [], knowledgeBaseIds: [], toolIds: [] },
      catalog,
    );
    expect(explicitlyEmpty).toEqual(emptyResourceSelection());
    expect(selectedResourceChips(explicitlyEmpty, catalog)).toEqual([]);
  });

  it("omits empty kinds from the request and never sends an empty array", () => {
    const onlySkills: SessionResourceSelection = {
      ...emptyResourceSelection(),
      skillIds: ["cat/a"],
    };
    expect(resourcesForRequest(onlySkills, true)).toEqual({ skillIds: ["cat/a"] });
    const body = resourcesForRequest(onlySkills, true)!;
    expect("knowledgeBaseIds" in body).toBe(false);
    expect("toolIds" in body).toBe(false);
    expect("datasetIds" in body).toBe(false);

    expect(resourcesForRequest(emptyResourceSelection(), true)).toBeUndefined();
    expect(resourcesForRequest(onlySkills, false)).toBeUndefined();
  });

  it("sends the persisted replacement as an empty object when everything is cleared", () => {
    expect(resourcesForUpdate(emptyResourceSelection())).toEqual({});
    expect(resourcesForUpdate({
      ...emptyResourceSelection(),
      toolIds: ["browser"],
    })).toEqual({ toolIds: ["browser"] });
  });

  it("caps the composer chips at six with a +N toggle", () => {
    const chips = Array.from({ length: 8 }, (_, index) => ({
      key: `skills:s${index}`,
      id: `s${index}`,
      name: `Skill ${index}`,
      tab: "skills" as const,
    }));
    const collapsed = visibleResourceChips(chips, false);
    expect(collapsed.visible).toHaveLength(6);
    expect(collapsed.hidden).toBe(2);
    expect(visibleResourceChips(chips, true).visible).toHaveLength(8);
    expect(visibleResourceChips(chips, true).hidden).toBe(0);
    expect(visibleResourceChips(chips.slice(0, 6), false).hidden).toBe(0);
  });
});
