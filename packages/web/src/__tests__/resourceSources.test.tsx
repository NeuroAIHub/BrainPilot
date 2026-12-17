import { act, create } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { SessionResourcesPanel } from "../components/chat/SessionResourcesPanel";
import {
  EMPTY_RESOURCE_CATALOG,
  emptyResourceSelection,
  mcpResourceItems,
  resourcesForRequest,
  toggleResource,
  toolFailureReason,
  type SessionResourceItem,
} from "../components/chat/sessionResources";
import { translate } from "../i18n/translate";

const skill = (category: string, definitionHash?: string): SessionResourceItem => ({
  id: category + "/erp", name: "ERP pipeline", source: "builtin", category, version: "1.0",
  description: "Compare paired conditions", definitionHash,
});

function panel(skills: SessionResourceItem[], query = "") {
  const initial = toggleResource(emptyResourceSelection(), "skills", skills[0]!.id, true);
  const toggle = vi.fn();
  const view = create(
    <SessionResourcesPanel
      tab="skills"
      query={query}
      catalog={{ ...EMPTY_RESOURCE_CATALOG, skills }}
      selection={initial}
      onTabChange={vi.fn()}
      onQueryChange={vi.fn()}
      onToggle={toggle}
      onClear={vi.fn()}
      onClose={vi.fn()}
      t={(key, vars) => translate("en-US", key, vars)}
    />,
  );
  const checkboxes = view.root.findAllByType("input").filter(el => el.props.type === "checkbox");
  return { view, checkboxes, toggle, initial };
}

describe("skill identities and resource recovery", () => {
  it.each([
    ["same version with different hashes", "a", "b"],
    ["missing second hash", "a", undefined],
    ["missing hashes", undefined, undefined],
    ["empty hashes", "", ""],
  ])("keeps two sources separate for %s", (_reason, first, second) => {
    const { view, checkboxes } = panel([skill("Source A", first), skill("Source B", second)]);
    expect(view.root.findAllByType("details")).toHaveLength(0);
    expect(checkboxes.map(c => c.props["data-testid"])).toEqual([
      "resource-checkbox-skills-Source A/erp", "resource-checkbox-skills-Source B/erp",
    ]);
    expect(checkboxes.map(c => c.props.checked)).toEqual([true, false]);
    view.unmount();
  });

  it("expands equal built-in definitions while preserving independent IDs and payloads", () => {
    const a = skill("Source A", "equal");
    const b = skill("Source B", "equal");
    const { view, checkboxes, toggle, initial } = panel([a, b]);
    expect(view.root.findAllByType("details")).toHaveLength(1);
    expect(checkboxes.map(c => c.props.checked)).toEqual([true, false]);
    expect(toggle).not.toHaveBeenCalled();
    act(() => checkboxes[1]!.props.onChange({ target: { checked: true } }));
    expect(toggle).toHaveBeenCalledExactlyOnceWith("skills", b.id, true);
    expect(resourcesForRequest(initial, true)?.skillIds).toEqual([a.id]);
    expect(resourcesForRequest(toggleResource(initial, "skills", b.id, true), true)?.skillIds)
      .toEqual([a.id, b.id]);
    view.unmount();
  });

  it("keeps only the matching source's own checkbox after searching", () => {
    const a = skill("Source A", "first");
    const b = skill("Source B", "second");
    const { view, checkboxes, toggle } = panel([a, b], "Source B");
    expect(checkboxes).toHaveLength(1);
    expect(checkboxes[0]!.props["data-testid"]).toBe("resource-checkbox-skills-" + b.id);
    expect(checkboxes[0]!.props.checked).toBe(false);
    act(() => checkboxes[0]!.props.onChange({ target: { checked: true } }));
    expect(toggle).toHaveBeenCalledExactlyOnceWith("skills", b.id, true);
    view.unmount();
  });

  it("does not group installed and built-in sources with the same name and hash", () => {
    const { view } = panel([skill("A", "a"), { ...skill("B", "a"), source: "installed" }]);
    expect(view.root.findAllByType("details")).toHaveLength(0);
    view.unmount();
  });

  it("uses a localized generic connection message and re-enables a recovered server", () => {
    const servers = [{ name: "catalog", type: "http" as const }];
    const [failed] = mcpResourceItems(servers, {
      phase: "ready", servers: { catalog: { state: "failed", error: "fetch failed" } },
    });
    expect(failed?.disabled).toBe(true);
    for (const locale of ["zh-CN", "en-US"] as const) {
      const reason = toolFailureReason(failed?.runtimeError, (key, values) => translate(locale, key, values));
      expect(reason).toBe(translate(locale, "chat.resources.genericConnectionError"));
      expect(reason).not.toContain("fetch failed");
    }
    const [recovered] = mcpResourceItems(servers, { phase: "ready", servers: { catalog: { state: "ready" } } });
    expect(recovered?.disabled).not.toBe(true);
    expect(recovered?.id).toBe(failed?.id);
  });
});
