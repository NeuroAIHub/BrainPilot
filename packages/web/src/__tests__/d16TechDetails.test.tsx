import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n/translate";

// D16 — the one necessary protocol name stays available to administrators, but
// only inside the existing D17 "技术细节" disclosure (no new fold).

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

type JsonNode = { type: string; props: Record<string, unknown>; children: Array<JsonNode | string> | null };

function collect(node: JsonNode | string | null, out: JsonNode[] = []): JsonNode[] {
  if (node === null || typeof node === "string") return out;
  out.push(node);
  node.children?.forEach((child) => collect(child, out));
  return out;
}

function textOf(node: JsonNode | string | null): string {
  if (node === null) return "";
  if (typeof node === "string") return node;
  return (node.children ?? []).map(textOf).join(" ");
}

/** Text outside every <details>, i.e. what is visible while the fold is closed. */
function textOutsideDetails(node: JsonNode | string | null): string {
  if (node === null || typeof node === "string") return node ?? "";
  if (node.type === "details") return " ";
  return (node.children ?? []).map(textOutsideDetails).join(" ");
}

async function renderSection(loc: "zh-CN" | "en-US"): Promise<JsonNode> {
  locale.current = loc;
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<BuiltinToolsSection />);
  });
  await act(async () => {});
  return tree.toJSON() as unknown as JsonNode;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe.each(["zh-CN", "en-US"] as const)("D16 — technical name (%s)", (loc) => {
  it("keeps the three built-in tool ids in one collapsed 技术详情 fold", async () => {
    const json = await renderSection(loc);
    const nodes = collect(json);
    const details = nodes.filter((node) => node.type === "details");
    expect(details).toHaveLength(1);

    const fold = details[0];
    // The disclosure is closed by default and is the only place raw ids live.
    expect(fold.props.open).toBeUndefined();
    expect(textOf(fold)).toContain(translate(loc, "settings.builtinTools.techDetails"));
    expect(textOf(fold)).toContain("skill_search");
    expect(textOf(fold)).toContain("get_domain_knowledge_local");
    expect(textOf(fold)).not.toMatch(/KB_source\.json|search_papers_local|\bMCP\b/i);
    expect(textOutsideDetails(json)).not.toMatch(/skill_search|get_domain_knowledge_local|\bMCP\b/i);
  });
});
