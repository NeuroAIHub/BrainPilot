import { Minus, Plus, RotateCcw, Route } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { TraceNode } from "../../contracts/backend";
import { getTraceNodeIcon } from "../../utils/traceIcons";
import {
  TraceLayoutDirection,
  buildTraceLayout,
  getNodeKind,
  normalizeStatus,
  relationLabels,
  truncateNodeTitle,
} from "./traceLayout";

interface TraceGraphViewProps {
  /** Nodes already filtered / sliced / edge-pruned by the host. */
  nodes: TraceNode[];
  /** Desktop Process uses a denser layout. Demo replay retains its own geometry. */
  compact?: boolean;
  direction: TraceLayoutDirection;
  selectedNodeId: string | null;
  onSelectNode: (id: string) => void;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  /**
   * Bumping this re-fits and recenters the viewport on the current content.
   * The host bumps it when the graph advances (e.g. playback auto-advance) so
   * newly revealed nodes scroll into view; manual scrubbing leaves it alone.
   */
  fitToken?: number | string;
  /** Shown when there are no nodes to display. */
  emptyLabel?: string;
  /** Optional primary action for the empty state (e.g. start a conversation). */
  emptyAction?: ReactNode;
  formatKind?: (kind: string) => string;
  formatNodeTitle?: (node: TraceNode) => string;
  /** Raw title for the hover tooltip (tool ids stay available to power users). */
  rawNodeTitle?: (node: TraceNode) => string;
  formatAgent?: (agent: string) => string;
  formatRelation?: (relation: string) => string;
  revokedLabel?: string;
  /** Display labels for internal Episode IDs carried by V2 nodes. */
  episodeTitles?: ReadonlyMap<string, string>;
  zoomLabels?: {
    controls?: string;
    zoomIn?: string;
    zoomOut?: string;
    reset?: string;
  };
  /** Proposed candidates are visible by default but distinguishable from official edges. */
  showProposedDependencies?: boolean;
}
/**
 * Presentational reasoning-trace graph: the SVG DAG, zoom controls, viewport
 * pan/drag, wheel-zoom, and per-node drag offsets. Owns only view-local state
 * (node offsets, drag). Extracted from TracePanel so the live trace view and
 * the demo replay render the same graph.
 */
export function TraceGraphView({
  nodes,
  compact = false,
  direction,
  selectedNodeId,
  onSelectNode,
  zoom,
  onZoomChange,
  fitToken,
  emptyLabel,
  emptyAction,
  formatKind,
  formatNodeTitle,
  rawNodeTitle,
  formatAgent,
  formatRelation,
  revokedLabel,
  episodeTitles,
  zoomLabels,
  showProposedDependencies = true,
}: TraceGraphViewProps) {
  const [nodeOffsets, setNodeOffsets] = useState<Map<string, { dx: number; dy: number }>>(new Map());
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const layoutRef = useRef<ReturnType<typeof buildTraceLayout> | null>(null);
  const draggingNodeRef = useRef<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    startDx: number;
    startDy: number;
  } | null>(null);
  const dragRef = useRef<{
    isDragging: boolean;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
    hasPanned: boolean;
  }>({ isDragging: false, startX: 0, startY: 0, scrollLeft: 0, scrollTop: 0, hasPanned: false });

  const layout = useMemo(() => buildTraceLayout(nodes, direction, compact), [direction, nodes, compact]);
  const adjustedLayout = useMemo(() => {
    if (nodeOffsets.size === 0) return layout;
    const adjustedPositioned = layout.positioned.map((p) => {
      const offset = nodeOffsets.get(p.node.id);
      if (!offset) return p;
      return { ...p, x: p.x + offset.dx, y: p.y + offset.dy };
    });
    const adjustedById = new Map(adjustedPositioned.map((p) => [p.node.id, p]));
    return { ...layout, positioned: adjustedPositioned, byId: adjustedById };
  }, [layout, nodeOffsets]);
  layoutRef.current = adjustedLayout;
  const zoomPercent = Math.round(zoom * 100);

  const zoomIn = () => onZoomChange(Math.min(2, Number((zoom + 0.1).toFixed(2))));
  const zoomOut = () => onZoomChange(Math.max(0.05, Number((zoom - 0.1).toFixed(2))));
  const resetZoom = () => onZoomChange(1);

  // Re-fit + recenter on fitToken change (host signals an advance).
  useEffect(() => {
    if (fitToken === undefined || !viewportRef.current) {
      return;
    }
    const l = layoutRef.current;
    if (!l || l.positioned.length === 0) {
      return;
    }
    const viewport = viewportRef.current;
    const padding = compact ? (direction === "LR" ? 22 : 14) : 80;
    const verticalPadding = compact ? 62 : padding;
    const xs = l.positioned.map((p) => p.x);
    const ys = l.positioned.map((p) => p.y);
    const minX = Math.min(...xs) - padding;
    const minY = Math.min(...ys) - verticalPadding;
    const maxX = Math.max(...xs.map((x) => x + l.nodeWidth)) + padding;
    const maxY = Math.max(...ys.map((y) => y + l.nodeHeight)) + verticalPadding;
    const contentWidth = maxX - minX;
    const contentHeight = maxY - minY;
    const viewportWidth = viewport.clientWidth;
    const viewportHeight = viewport.clientHeight;
    const fitZoom = Math.min(viewportWidth / contentWidth, viewportHeight / contentHeight, 1.5);
    const nextZoom = Math.max(0.05, Number(fitZoom.toFixed(2)));
    // Avoid micro-rescales on every reveal — only re-zoom on a meaningful change,
    // so the graph doesn't visibly "breathe" as nodes stream in.
    if (Math.abs(nextZoom - zoom) > 0.06) {
      onZoomChange(nextZoom);
    }
    const effectiveZoom = Math.abs(nextZoom - zoom) > 0.06 ? nextZoom : zoom;
    requestAnimationFrame(() => {
      if (!viewportRef.current) {
        return;
      }
      const vp = viewportRef.current;
      const centerScrollLeft = ((minX + maxX) / 2) * effectiveZoom - viewportWidth / 2;
      const centerScrollTop = ((minY + maxY) / 2) * effectiveZoom - viewportHeight / 2;
      vp.scrollTo({
        left: Math.max(0, centerScrollLeft),
        top: Math.max(0, centerScrollTop),
        behavior: "smooth",
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitToken]);

  // Per-node drag.
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!draggingNodeRef.current) return;
      const { nodeId, startClientX, startClientY, startDx, startDy } = draggingNodeRef.current;
      const dx = startDx + (e.clientX - startClientX) / zoom;
      const dy = startDy + (e.clientY - startClientY) / zoom;
      setNodeOffsets((prev) => {
        const next = new Map(prev);
        next.set(nodeId, { dx, dy });
        return next;
      });
    };
    const handleMouseUp = () => {
      draggingNodeRef.current = null;
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [zoom]);

  if (nodes.length === 0) {
    return (
      <div className="trace-empty">
        <Route size={32} aria-hidden="true" />
        {emptyLabel ? <p>{emptyLabel}</p> : null}
        {emptyAction}
      </div>
    );
  }

  return (
    <>
      <div className="trace-zoom-controls" role="group" aria-label={zoomLabels?.controls}>
        <button
          aria-label={zoomLabels?.zoomOut}
          disabled={zoom <= 0.05}
          onClick={zoomOut}
          title={zoomLabels?.zoomOut}
          type="button"
        >
          <Minus size={13} />
        </button>
        <span>{zoomPercent}%</span>
        <button
          aria-label={zoomLabels?.zoomIn}
          disabled={zoom >= 2}
          onClick={zoomIn}
          title={zoomLabels?.zoomIn}
          type="button"
        >
          <Plus size={13} />
        </button>
        <button
          aria-label={zoomLabels?.reset}
          disabled={zoom === 1}
          onClick={resetZoom}
          title={zoomLabels?.reset}
          type="button"
        >
          <RotateCcw size={11} />
        </button>
      </div>
      <div
        ref={viewportRef}
        className="trace-map__viewport"
        onMouseDown={(event) => {
          const viewport = event.currentTarget;
          dragRef.current = {
            isDragging: true,
            startX: event.clientX,
            startY: event.clientY,
            scrollLeft: viewport.scrollLeft,
            scrollTop: viewport.scrollTop,
            hasPanned: false,
          };
        }}
        onMouseMove={(event) => {
          if (!dragRef.current.isDragging) {
            return;
          }
          const dx = event.clientX - dragRef.current.startX;
          const dy = event.clientY - dragRef.current.startY;
          if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
            dragRef.current.hasPanned = true;
          }
          const viewport = event.currentTarget;
          viewport.scrollLeft = dragRef.current.scrollLeft - dx;
          viewport.scrollTop = dragRef.current.scrollTop - dy;
        }}
        onMouseUp={() => {
          dragRef.current.isDragging = false;
          // hasPanned guards the same mouseup's onClick (fires synchronously
          // right after this handler) from selecting a node when the user was
          // actually panning. Clear it on the next tick so the guard still
          // fires for this interaction, but doesn't linger and swallow node
          // clicks in the NEXT interaction — the node's own onMouseDown
          // stopPropagation() means viewport.onMouseDown never runs to reset
          // it, so without this the flag stays true forever after one pan.
          window.setTimeout(() => {
            dragRef.current.hasPanned = false;
          }, 0);
        }}
        onMouseLeave={() => {
          dragRef.current.isDragging = false;
          window.setTimeout(() => {
            dragRef.current.hasPanned = false;
          }, 0);
        }}
        onWheel={(event) => {
          if (!event.ctrlKey && !event.metaKey) return;
          event.preventDefault();
          if (event.deltaY === 0) return;
          const step = event.deltaY > 0 ? -0.1 : 0.1;
          onZoomChange(Math.max(0.05, Math.min(2, Number((zoom + step).toFixed(2)))));
        }}
      >
        <svg
          height={adjustedLayout.height * zoom}
          viewBox={`0 0 ${adjustedLayout.width} ${adjustedLayout.height}`}
          width={adjustedLayout.width * zoom}
          role="group"
        >
          <defs>
            <marker id="trace-arrow" markerHeight="8" markerWidth="8" orient="auto" refX="7" refY="4">
              <path d="M 0 0 L 8 4 L 0 8 z" />
            </marker>
          </defs>
          {adjustedLayout.positioned.flatMap(({ node }) =>
            node.parents
              .filter((parentRef) => {
                if (parentRef.edgeType === "proposed" || parentRef.edgeType === "candidate") return showProposedDependencies;
                return true;
              })
              .map((parentRef) => {
              const parent = adjustedLayout.byId.get(parentRef.id);
              const child = adjustedLayout.byId.get(node.id);
              if (!parent || !child) {
                return null;
              }
              const isHorizontal = direction === "LR";
              const startX = parent.x + (isHorizontal ? adjustedLayout.nodeWidth : adjustedLayout.nodeWidth / 2);
              const startY = parent.y + (isHorizontal ? adjustedLayout.nodeHeight / 2 : adjustedLayout.nodeHeight);
              const endX = child.x + (isHorizontal ? 0 : adjustedLayout.nodeWidth / 2);
              const endY = child.y + (isHorizontal ? adjustedLayout.nodeHeight / 2 : 0);
              const bend = compact ? 18 : isHorizontal ? 54 : 42;
              const path = isHorizontal
                ? `M ${startX} ${startY} C ${startX + bend} ${startY}, ${endX - bend} ${endY}, ${endX} ${endY}`
                : `M ${startX} ${startY} C ${startX} ${startY + bend}, ${endX} ${endY - bend}, ${endX} ${endY}`;
              const edgeKind = parentRef.edgeType || parentRef.relation || "necessitated_by";
              const relation = parentRef.relation;
              const showLabel = relation && !["parent", "necessitated_by", "depends_on"].includes(relation);
              const labelText = showLabel && relation
                ? (formatRelation?.(relation) ?? relationLabels[relation] ?? relation)
                : "";
              const labelWidth = labelText ? Math.max(48, labelText.length * 5.5 + 10) : 0;
              const midX = (startX + endX) / 2;
              const midY = (startY + endY) / 2;
              return (
                <g className={`trace-edge trace-edge--${edgeKind} trace-edge--${parentRef.relation || "necessitated_by"}`} key={`${parentRef.id}-${node.id}-${parentRef.edgeType || ""}`}>
                  <path d={path} />
                  {showLabel ? (
                    <g className="trace-edge-label">
                      <rect
                        x={midX - labelWidth / 2}
                        y={midY - 14}
                        width={labelWidth}
                        height={13}
                        rx={4}
                      />
                      <text x={midX} y={midY - 7}>{labelText}</text>
                    </g>
                  ) : null}
                </g>
              );
              }),
          )}
          {adjustedLayout.positioned.map(({ node, x, y }) => {
            const kind = getNodeKind(node);
            const NodeIcon = getTraceNodeIcon(node);
            const kindLabel = formatKind?.(kind) ?? kind;
            const nodeTitle = formatNodeTitle?.(node) ?? node.title;
            const rawNodeTitleText = rawNodeTitle?.(node) ?? nodeTitle;
            const agentLabel = node.agent ? (formatAgent?.(node.agent) ?? node.agent) : kindLabel;
            const episodeTitle = node.primaryEpisodeId
              ? episodeTitles?.get(node.primaryEpisodeId)
              : undefined;
            const overview = compact && zoom < 1.15;
            const target = overview && kind === "delegation" && typeof node.metadata?.to === "string"
              ? node.metadata.to : undefined;
            const showAgent = Boolean(node.revoked || (!target && node.agent && node.agent !== "host" && node.agent !== "principal"));
            const secondary = target ? formatAgent?.(target) ?? target : agentLabel;
            const overviewTitle = target ? secondary : kind === "session_start" ? kindLabel : nodeTitle;
            const titleSize = Math.max(13, Math.min(18, 12 / zoom));
            const titleUnits = Math.floor((adjustedLayout.nodeWidth - 40) / (titleSize * 0.56));
            const kindAndEpisode = episodeTitle ? `${kindLabel} · ${episodeTitle}` : kindLabel;
            return (
              <g
                className={`trace-map-node trace-map-node--${kind} trace-map-node--${normalizeStatus(node.status)} ${node.revoked ? "is-revoked" : ""} ${selectedNodeId === node.id ? "is-selected" : ""} ${draggingNodeRef.current?.nodeId === node.id ? "is-dragging" : ""}`}
                key={node.id}
                role="button"
                tabIndex={0}
                aria-label={episodeTitle ? `${nodeTitle} — ${episodeTitle}` : nodeTitle}
                aria-pressed={selectedNodeId === node.id}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelectNode(node.id);
                  }
                }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  const offset = nodeOffsets.get(node.id) || { dx: 0, dy: 0 };
                  draggingNodeRef.current = {
                    nodeId: node.id,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    startDx: offset.dx,
                    startDy: offset.dy,
                  };
                }}
                onClick={() => {
                  if (dragRef.current.hasPanned || draggingNodeRef.current) {
                    return;
                  }
                  onSelectNode(node.id);
                }}
                style={{ transform: `translate(${x}px, ${y}px)` }}
              >
                <title>{episodeTitle ? `${rawNodeTitleText} — ${episodeTitle}` : rawNodeTitleText}</title>
                <rect height={adjustedLayout.nodeHeight} rx="8" width={adjustedLayout.nodeWidth} />
                <circle className={`trace-node__dot--${normalizeStatus(node.status)}`} cx={compact ? 11 : 16} cy={overview ? 30 : 24} r="4" />
                <NodeIcon className="trace-map-node__icon" x={adjustedLayout.nodeWidth - 20} y={overview ? 23 : 12} size={14} aria-hidden="true" />
                <text className="trace-map-node__title"
                  x={compact ? 19 : 28} y={overview && !showAgent ? 35 : compact ? 23 : 26}
                  style={compact ? { fontSize: titleSize } : undefined}
                >
                  {truncateNodeTitle(overview ? overviewTitle : nodeTitle, compact ? titleUnits + 2 : 22)}
                </text>
                {(!overview || showAgent) && (
                  <text className="trace-map-node__meta" x={compact ? 19 : 28} y={overview ? 44 : compact ? 39 : 44}
                    style={compact ? { fontSize: Math.max(11, titleSize - 1) } : undefined}
                  >
                    {node.revoked ? (revokedLabel ?? kindLabel) : compact ? truncateNodeTitle(secondary, titleUnits + 2) : agentLabel}
                  </text>
                )}
                {!overview && kindAndEpisode !== nodeTitle && kindAndEpisode !== agentLabel && (
                  <text className="trace-map-node__kind" x={compact ? 19 : 28} y={compact ? 53 : 58}>
                    {truncateNodeTitle(kindAndEpisode, compact ? 18 : 26)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </>
  );
}
