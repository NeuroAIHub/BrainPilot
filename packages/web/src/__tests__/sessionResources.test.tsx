import { describe, expect, it } from "vitest";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { Session } from "../contracts/backend";
import { SessionResourcesPanel } from "../components/chat/SessionResourcesPanel";
import {
  clearResources,
  emptyResourceSelection,
  selectionFromSession,
  toggleResource,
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
    // A legacy session with no stored scope inherits the available set.
    expect(selectionFromSession({ ...b, resources: undefined }, catalog).skillIds)
      .toEqual(["cat/a", "cat/b", "99_Marketplace_x/installed"]);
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
  });
});
