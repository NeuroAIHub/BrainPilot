import { useState } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import type { TraceNode } from "../contracts/backend";
import { TraceGraphView } from "../components/session/TraceGraphView";
import { buildTraceLayout } from "../components/session/traceLayout";

const nodes: TraceNode[] = Array.from({ length: 25 }, (_, i) => ({
  id: String(i), title: "Step " + i, status: "completed", type: "task",
  agent: i === 23 ? "auditor" : "principal",
  parents: i ? [{ id: String(i - 1) }] : [],
  parentIds: i ? [String(i - 1)] : [], childIds: i < 24 ? [String(i + 1)] : [],
  artifacts: [], toolCalls: [],
}));

let tree: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  vi.unstubAllGlobals();
});

it.each(["LR", "TB"] as const)("keeps the selected late step visible on zoom in a long %s graph", (direction) => {
  vi.stubGlobal("window", new EventTarget());
  const layout = buildTraceLayout(nodes, direction, true);
  const step = layout.byId.get("23")!;
  let renderedZoom = 0.85;
  const viewport = {
    clientWidth: 320, clientHeight: 176,
    scrollLeft: Math.max(0, (step.x + layout.nodeWidth / 2) * 0.85 - 160),
    scrollTop: Math.max(0, (step.y + layout.nodeHeight / 2) * 0.85 - 88),
    scrollTo({ left, top }: { left: number; top: number }) {
      // A browser clamps scrolling on the axis where the entire SVG fits.
      this.scrollLeft = Math.max(0, Math.min(left, layout.width * renderedZoom - this.clientWidth));
      this.scrollTop = Math.max(0, Math.min(top, layout.height * renderedZoom - this.clientHeight));
    },
  };
  function Graph() {
    const [zoom, setZoom] = useState(0.85);
    renderedZoom = zoom;
    return <TraceGraphView compact nodes={nodes} selectedNodeId="23" onSelectNode={vi.fn()}
      direction={direction} zoom={zoom} onZoomChange={setZoom}
      zoomLabels={{ zoomIn: "plus", zoomOut: "minus", reset: "reset" }} />;
  }
  act(() => {
    tree = create(<Graph />, {
      createNodeMock: (node) => node.props.className === "trace-map__viewport" ? viewport : null,
    });
  });
  const assertVisible = (zoom: number) => {
    expect(tree!.root.findByType(TraceGraphView).props.zoom).toBe(zoom);
    expect(step.x * zoom - viewport.scrollLeft).toBeGreaterThanOrEqual(0);
    expect(step.y * zoom - viewport.scrollTop).toBeGreaterThanOrEqual(0);
    expect((step.x + layout.nodeWidth) * zoom - viewport.scrollLeft).toBeLessThanOrEqual(viewport.clientWidth);
    expect((step.y + layout.nodeHeight) * zoom - viewport.scrollTop).toBeLessThanOrEqual(viewport.clientHeight);
  };
  const click = (name: string) => act(() => tree!.root.findByProps({ "aria-label": name }).props.onClick());
  assertVisible(0.85);
  click("plus");
  assertVisible(0.95);
  click("minus");
  assertVisible(0.85);
  click("reset");
  assertVisible(1);
  act(() => tree!.root.findByProps({ className: "trace-map__viewport" }).props.onWheel({
    ctrlKey: true, deltaY: -1, preventDefault: vi.fn(),
  }));
  assertVisible(1.1);
});
