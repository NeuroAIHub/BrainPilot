import { Crosshair, Maximize2, Minus, Plus, RotateCcw, Route, Map as MapIcon, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import type { TracePosition } from "./tracePosition";
import "./traceViewport.css";

function canTraceParent(
  parent: TraceNode["parents"][number],
  parentNode: TraceNode | undefined,
  childNode: TraceNode
): boolean {
  if (!parentNode) return false;
  if (parentNode.revoked || childNode.revoked) return false;
  const edgeType = parent.edgeType || "";
  const relation = parent.relation || "";

  const dependency = ["depends_on","necessitated_by","used"].includes(relation);
  if (edgeType === "active" || edgeType === "confirmed") return !relation || dependency;
  return (!edgeType || edgeType === "main_flow" || edgeType === "branch") && dependency;
}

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
    fitAll?: string;
    focusSelected?: string;
    minimap?: string;
    closeMinimap?: string;
    showMinimap?: string;
  };
  /** Proposed candidates are visible by default but distinguishable from official edges. */
  showProposedDependencies?: boolean;
  /** Initial viewport position to restore from bookmark. */
  initialPosition?: TracePosition;
  /** Callback to save viewport changes. */
  onViewportChange?: (position: TracePosition) => void;
  /** Whether the view is currently filtering nodes. */
  filtering?: boolean;
  /** Increment this to focus on the selected node (from agent click). */
  focusRequest?: number;
  /** Agent name to highlight other nodes from the same agent. */
  highlightedAgent?: string;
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
  initialPosition,
  onViewportChange,
  filtering,
  focusRequest,
  highlightedAgent,
}: TraceGraphViewProps) {
  const [nodeOffsets, setNodeOffsets] = useState<Map<string, { dx: number; dy: number }>>(new Map());
  const [fitRetry, setFitRetry] = useState(0);
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [minimapUpdateTrigger, setMinimapUpdateTrigger] = useState(0);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapToggleRef = useRef<HTMLButtonElement | null>(null);
  const minimapCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const layoutRef = useRef<ReturnType<typeof buildTraceLayout> | null>(null);
  const hasAutoFittedRef = useRef(false);
  const previousFilteringRef = useRef<boolean | undefined>(filtering);
  const saveRafRef = useRef<number | null>(null);
  const restoredRef = useRef(false);
  const previousFocusRequestRef = useRef<number | undefined>(focusRequest);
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
  const pendingAnchoredZoomRef = useRef<{
    newZoom: number;
    anchorNodeId: string;
    anchorOffsetX: number;
    anchorOffsetY: number;
  } | null>(null);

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

  // Save viewport position
  const saveViewport = () => {
    if (!compact || !onViewportChange || !viewportRef.current || !selectedNodeId || filtering) return;
    const vp = viewportRef.current;
    if (vp.clientWidth === 0 || vp.clientHeight === 0) return;

    if (saveRafRef.current !== null) {
      cancelAnimationFrame(saveRafRef.current);
    }

    saveRafRef.current = requestAnimationFrame(() => {
      saveRafRef.current = null;
      if (!viewportRef.current || !selectedNodeId) return;
      const viewport = viewportRef.current;
      if (viewport.clientWidth === 0 || viewport.clientHeight === 0) return;
      onViewportChange({
        selectedNodeId,
        direction,
        zoom,
        scrollLeft: viewport.scrollLeft,
        scrollTop: viewport.scrollTop,
      });
    });
  };

  // Clean up RAF on unmount
  useEffect(() => {
    return () => {
      if (saveRafRef.current !== null) {
        cancelAnimationFrame(saveRafRef.current);
      }
    };
  }, []);

  // Apply anchored zoom adjustment after zoom change
  useLayoutEffect(() => {
    if (!compact || !pendingAnchoredZoomRef.current || !viewportRef.current || !layoutRef.current) {
      return;
    }
    const pending = pendingAnchoredZoomRef.current;

    // Check if anchor is still valid (node still selected and zoom matches)
    if (pending.anchorNodeId !== selectedNodeId || pending.newZoom !== zoom) {
      pendingAnchoredZoomRef.current = null;
      return;
    }

    const positioned = layoutRef.current.byId.get(pending.anchorNodeId);
    if (!positioned) {
      pendingAnchoredZoomRef.current = null;
      return;
    }
    const vp = viewportRef.current;
    const nodeCenterX = positioned.x + layoutRef.current.nodeWidth / 2;
    const nodeCenterY = positioned.y + layoutRef.current.nodeHeight / 2;
    const newScrollLeft = nodeCenterX * pending.newZoom - pending.anchorOffsetX;
    const newScrollTop = nodeCenterY * pending.newZoom - pending.anchorOffsetY;
    vp.scrollTo({
      left: Math.max(0, newScrollLeft),
      top: Math.max(0, newScrollTop),
      behavior: "instant",
    });
    pendingAnchoredZoomRef.current = null;
    saveViewport();
  }, [zoom, compact, selectedNodeId]);



  // Save on zoom or direction change
  useEffect(() => {
    saveViewport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, direction]);

  // Save on selection change
  useEffect(() => {
    saveViewport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNodeId]);

  // Focus on selected node when focusRequest increments (agent click)
  useEffect(() => {
    if (
      !compact ||
      focusRequest === undefined ||
      focusRequest === previousFocusRequestRef.current ||
      !selectedNodeId ||
      !viewportRef.current ||
      !layoutRef.current
    ) {
      previousFocusRequestRef.current = focusRequest;
      return;
    }
    previousFocusRequestRef.current = focusRequest;

    const positioned = layoutRef.current.byId.get(selectedNodeId);
    if (!positioned) return;

    const vp = viewportRef.current;
    const l = layoutRef.current;

    // Check if node is already visible and readable in viewport
    const nodeLeft = positioned.x * zoom;
    const nodeRight = (positioned.x + l.nodeWidth) * zoom;
    const nodeTop = positioned.y * zoom;
    const nodeBottom = (positioned.y + l.nodeHeight) * zoom;
    const viewLeft = vp.scrollLeft;
    const viewRight = vp.scrollLeft + vp.clientWidth;
    const viewTop = vp.scrollTop;
    const viewBottom = vp.scrollTop + vp.clientHeight;

    const margin = 40;
    const isVisible =
      nodeLeft >= viewLeft + margin &&
      nodeRight <= viewRight - margin &&
      nodeTop >= viewTop + margin &&
      nodeBottom <= viewBottom - margin;

    // If zoom is too small for readability, restore readable zoom
    const readableZoom = zoom < 0.85 ? Math.max(1, Math.min(1.2, zoom * 1.5)) : zoom;
    const needsZoomAdjust = zoom < 0.85;

    if (isVisible && !needsZoomAdjust) {
      // Node already visible and readable, don't move viewport
      return;
    }

    if (needsZoomAdjust) {
      onZoomChange(readableZoom);
    }

    const rafId = requestAnimationFrame(() => {
      if (!viewportRef.current || !layoutRef.current) return;
      const viewport = viewportRef.current;
      const layout = layoutRef.current;
      const effectiveZoom = needsZoomAdjust ? readableZoom : zoom;
      const pos = layout.byId.get(selectedNodeId);
      if (!pos) return;

      const centerX = (pos.x + layout.nodeWidth / 2) * effectiveZoom - viewport.clientWidth / 2;
      const centerY = (pos.y + layout.nodeHeight / 2) * effectiveZoom - viewport.clientHeight / 2;
      viewport.scrollTo({ left: Math.max(0, centerX), top: Math.max(0, centerY), behavior: "smooth" });
    });

    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest, selectedNodeId, compact]);

  // Draw minimap
  useEffect(() => {
    if (!compact || !minimapOpen || !minimapCanvasRef.current || !layoutRef.current || !viewportRef.current) return;
    const canvas = minimapCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const layout = layoutRef.current;
    const viewport = viewportRef.current;
    const dpr = window.devicePixelRatio || 1;
    const displayWidth = canvas.clientWidth;
    const displayHeight = canvas.clientHeight;
    canvas.width = displayWidth * dpr;
    canvas.height = displayHeight * dpr;
    ctx.scale(dpr, dpr);

    if (layout.positioned.length === 0) return;

    const xs = layout.positioned.map(p => p.x);
    const ys = layout.positioned.map(p => p.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs.map((x, i) => x + layout.nodeWidth));
    const maxY = Math.max(...ys.map((y, i) => y + layout.nodeHeight));
    const contentWidth = maxX - minX;
    const contentHeight = maxY - minY;
    const scale = Math.min(displayWidth / contentWidth, displayHeight / contentHeight) * 0.9;

    ctx.clearRect(0, 0, displayWidth, displayHeight);
    ctx.fillStyle = getComputedStyle(canvas).getPropertyValue('--color-surface-raised') || '#f5f5f5';
    ctx.fillRect(0, 0, displayWidth, displayHeight);

    const offsetX = (displayWidth - contentWidth * scale) / 2;
    const offsetY = (displayHeight - contentHeight * scale) / 2;

    layout.positioned.forEach(({ node, x, y }) => {
      const nodeX = (x - minX) * scale + offsetX;
      const nodeY = (y - minY) * scale + offsetY;
      const nodeW = layout.nodeWidth * scale;
      const nodeH = layout.nodeHeight * scale;

      if (node.id === selectedNodeId) {
        ctx.fillStyle = getComputedStyle(canvas).getPropertyValue('--color-accent') || '#3b82f6';
      } else {
        ctx.fillStyle = getComputedStyle(canvas).getPropertyValue('--color-border') || '#d4d4d8';
      }
      ctx.fillRect(nodeX, nodeY, nodeW, nodeH);
    });

    const viewLeft = viewport.scrollLeft / zoom;
    const viewTop = viewport.scrollTop / zoom;
    const viewWidth = viewport.clientWidth / zoom;
    const viewHeight = viewport.clientHeight / zoom;
    const viewX = (viewLeft - minX) * scale + offsetX;
    const viewY = (viewTop - minY) * scale + offsetY;
    const viewW = viewWidth * scale;
    const viewH = viewHeight * scale;

    ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue('--color-accent') || '#3b82f6';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(viewX, viewY, viewW, viewH);
  }, [compact, minimapOpen, adjustedLayout, zoom, selectedNodeId, minimapUpdateTrigger]);

  const handleMinimapClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!layoutRef.current || !viewportRef.current || !minimapCanvasRef.current) return;
    const canvas = minimapCanvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    const layout = layoutRef.current;
    const viewport = viewportRef.current;
    if (layout.positioned.length === 0) return;

    const xs = layout.positioned.map(p => p.x);
    const ys = layout.positioned.map(p => p.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs.map((x) => x + layout.nodeWidth));
    const maxY = Math.max(...ys.map((y) => y + layout.nodeHeight));
    const contentWidth = maxX - minX;
    const contentHeight = maxY - minY;
    const scale = Math.min(canvas.clientWidth / contentWidth, canvas.clientHeight / contentHeight) * 0.9;
    const offsetX = (canvas.clientWidth - contentWidth * scale) / 2;
    const offsetY = (canvas.clientHeight - contentHeight * scale) / 2;

    const graphX = (clickX - offsetX) / scale + minX;
    const graphY = (clickY - offsetY) / scale + minY;

    const targetScrollX = graphX * zoom - viewport.clientWidth / 2;
    const targetScrollY = graphY * zoom - viewport.clientHeight / 2;

    viewport.scrollTo({
      left: Math.max(0, targetScrollX),
      top: Math.max(0, targetScrollY),
      behavior: 'smooth'
    });
  };

  const upstreamNodes = useMemo(() => {
    if (!compact || !selectedNodeId) {
      return new Set<string>();
    }
    const upstream = new Set<string>();
    const visited = new Set<string>();
    const queue = [selectedNodeId];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);
      const node = adjustedLayout.byId.get(current)?.node;
      if (!node) continue;

      for (const parent of node.parents) {
        const parentNode = adjustedLayout.byId.get(parent.id)?.node;
        if (!canTraceParent(parent, parentNode, node)) continue;
        upstream.add(parent.id);
        queue.push(parent.id);
      }
    }
    upstream.add(selectedNodeId);
    return upstream;
  }, [selectedNodeId, adjustedLayout, compact]);

  const setAnchoredZoom = (newZoom: number) => {
    if (newZoom === zoom) return;
    if (!compact || !selectedNodeId || !viewportRef.current || !layoutRef.current) {
      onZoomChange(newZoom);
      return;
    }
    const positioned = layoutRef.current.byId.get(selectedNodeId);
    if (!positioned) {
      onZoomChange(newZoom);
      return;
    }
    const vp = viewportRef.current;
    const nodeLeft = positioned.x * zoom;
    const nodeRight = (positioned.x + layoutRef.current.nodeWidth) * zoom;
    const nodeTop = positioned.y * zoom;
    const nodeBottom = (positioned.y + layoutRef.current.nodeHeight) * zoom;
    const viewLeft = vp.scrollLeft;
    const viewRight = vp.scrollLeft + vp.clientWidth;
    const viewTop = vp.scrollTop;
    const viewBottom = vp.scrollTop + vp.clientHeight;
    const isVisible =
      nodeLeft >= viewLeft &&
      nodeRight <= viewRight &&
      nodeTop >= viewTop &&
      nodeBottom <= viewBottom;
    if (isVisible) {
      const nodeCenterX = positioned.x + layoutRef.current.nodeWidth / 2;
      const nodeCenterY = positioned.y + layoutRef.current.nodeHeight / 2;
      pendingAnchoredZoomRef.current = {
        newZoom,
        anchorNodeId: selectedNodeId,
        anchorOffsetX: nodeCenterX * zoom - vp.scrollLeft,
        anchorOffsetY: nodeCenterY * zoom - vp.scrollTop,
      };
    }
    onZoomChange(newZoom);
  };

  const zoomIn = () => {
    setAnchoredZoom(Math.min(2, Number((zoom + 0.1).toFixed(2))));
  };
  const zoomOut = () => {
    setAnchoredZoom(Math.max(0.05, Number((zoom - 0.1).toFixed(2))));
  };
  const resetZoom = () => {
    setAnchoredZoom(1);
  };

  const fitAll = () => {
    if (!viewportRef.current || !layoutRef.current || layoutRef.current.positioned.length === 0) return;
    const l = layoutRef.current;
    const viewport = viewportRef.current;
    const viewportWidth = viewport.clientWidth;
    const viewportHeight = viewport.clientHeight;
    if (viewportWidth <= 0 || viewportHeight <= 0) return;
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
    const fitZoom = Math.min(viewportWidth / contentWidth, viewportHeight / contentHeight, 1.5);
    const nextZoom = compact
      ? Math.max(0.05, Math.floor(fitZoom * 100) / 100)
      : Math.max(0.7, Math.floor(fitZoom * 100) / 100);
    onZoomChange(nextZoom);
    requestAnimationFrame(() => {
      if (!viewportRef.current) return;
      const vp = viewportRef.current;
      const centerScrollLeft = ((minX + maxX) / 2) * nextZoom - viewportWidth / 2;
      const centerScrollTop = ((minY + maxY) / 2) * nextZoom - viewportHeight / 2;
      vp.scrollTo({ left: Math.max(0, centerScrollLeft), top: Math.max(0, centerScrollTop), behavior: "smooth" });
    });
  };

  const focusSelected = () => {
    if (!selectedNodeId || !viewportRef.current || !layoutRef.current) return;
    const positioned = layoutRef.current.byId.get(selectedNodeId);
    if (!positioned) return;
    const readableZoom = zoom < 0.85 ? Math.max(1, Math.min(1.2, zoom * 1.5)) : Math.max(1, zoom);
    if (readableZoom !== zoom) {
      onZoomChange(readableZoom);
    }
    requestAnimationFrame(() => {
      if (!viewportRef.current || !layoutRef.current) return;
      const vp = viewportRef.current;
      const l = layoutRef.current;
      const centerX = (positioned.x + l.nodeWidth / 2) * readableZoom - vp.clientWidth / 2;
      const centerY = (positioned.y + l.nodeHeight / 2) * readableZoom - vp.clientHeight / 2;
      vp.scrollTo({ left: Math.max(0, centerX), top: Math.max(0, centerY), behavior: "smooth" });
    });
  };

  // Re-fit + recenter on fitToken change (host signals an advance).
  useEffect(() => {
    // Detect filtering state change
    const wasFiltering = previousFilteringRef.current;
    previousFilteringRef.current = filtering;
    const justExitedFiltering = wasFiltering === true && filtering === false;

    // Exit filtering: if selected, focus it instead of fitting
    if (justExitedFiltering && selectedNodeId) {
      focusSelected();
      return;
    }

    if (fitToken === undefined || !viewportRef.current) {
      return;
    }
    const l = layoutRef.current;
    if (!l || l.positioned.length === 0) {
      return;
    }
    const viewport = viewportRef.current;
    const viewportWidth = viewport.clientWidth;
    const viewportHeight = viewport.clientHeight;

    // In compact mode, if viewport has zero size, wait for it to become visible
    if (compact && (viewportWidth === 0 || viewportHeight === 0)) {
      const observer = new ResizeObserver(() => {
        const vp = viewportRef.current;
        if (vp && vp.clientWidth > 0 && vp.clientHeight > 0) {
          observer.disconnect();
          setFitRetry((prev) => prev + 1);
        }
      });
      observer.observe(viewport);
      return () => observer.disconnect();
    }

    // Restore initial position on first real layout in compact mode
    if (
      compact &&
      !restoredRef.current &&
      !hasAutoFittedRef.current &&
      initialPosition &&
      selectedNodeId === initialPosition.selectedNodeId &&
      viewportWidth > 0 &&
      viewportHeight > 0
    ) {
      restoredRef.current = true;
      hasAutoFittedRef.current = true;
      viewport.scrollTo({
        left: initialPosition.scrollLeft,
        top: initialPosition.scrollTop,
        behavior: "instant",
      });
      return;
    }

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
    const fitZoom = Math.min(viewportWidth / contentWidth, viewportHeight / contentHeight, 1.5);
    const nextZoom = Math.max(0.05, Number(fitZoom.toFixed(2)));

    // First load in compact: use fit zoom when >= 0.85, otherwise 0.85–1 for readability.
    if (compact && !hasAutoFittedRef.current && selectedNodeId) {
      hasAutoFittedRef.current = true;
      const readableZoom = fitZoom >= 0.85
        ? Math.min(1.0, Math.floor(fitZoom * 100) / 100)
        : Math.min(1.0, Math.max(0.85, fitZoom));
      onZoomChange(readableZoom);
      requestAnimationFrame(() => {
        if (!viewportRef.current || !layoutRef.current) return;
        const vp = viewportRef.current;
        const l = layoutRef.current;

        if (fitZoom < 0.85) {
          const positioned = l.byId.get(selectedNodeId);
          if (positioned) {
            const centerX = (positioned.x + l.nodeWidth / 2) * readableZoom - vp.clientWidth / 2;
            const centerY = (positioned.y + l.nodeHeight / 2) * readableZoom - vp.clientHeight / 2;
            vp.scrollTo({ left: Math.max(0, centerX), top: Math.max(0, centerY), behavior: "smooth" });
            return;
          }
        }

        const centerScrollLeft = ((minX + maxX) / 2) * readableZoom - viewportWidth / 2;
        const centerScrollTop = ((minY + maxY) / 2) * readableZoom - viewportHeight / 2;
        vp.scrollTo({ left: Math.max(0, centerScrollLeft), top: Math.max(0, centerScrollTop), behavior: "smooth" });
      });
      return;
    }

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
  }, [fitToken, filtering, fitRetry]);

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

  // Minimap keyboard navigation and focus management
  useEffect(() => {
    if (!compact || !minimapOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMinimapOpen(false);
        minimapToggleRef.current?.focus();
        return;
      }

      if (!viewportRef.current) return;
      const viewport = viewportRef.current;
      const step = 50;

      switch (e.key) {
        case "ArrowUp":
          e.preventDefault();
          viewport.scrollBy({ top: -step, behavior: "smooth" });
          setMinimapUpdateTrigger(prev => prev + 1);
          break;
        case "ArrowDown":
          e.preventDefault();
          viewport.scrollBy({ top: step, behavior: "smooth" });
          setMinimapUpdateTrigger(prev => prev + 1);
          break;
        case "ArrowLeft":
          e.preventDefault();
          viewport.scrollBy({ left: -step, behavior: "smooth" });
          setMinimapUpdateTrigger(prev => prev + 1);
          break;
        case "ArrowRight":
          e.preventDefault();
          viewport.scrollBy({ left: step, behavior: "smooth" });
          setMinimapUpdateTrigger(prev => prev + 1);
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    minimapCloseButtonRef.current?.focus();

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [compact, minimapOpen]);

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
        {compact && (
          <>
            <button
              aria-label={zoomLabels?.fitAll}
              onClick={fitAll}
              title={zoomLabels?.fitAll}
              type="button"
            >
              <Maximize2 size={12} />
            </button>
            <button
              aria-label={zoomLabels?.focusSelected}
              disabled={!selectedNodeId}
              onClick={focusSelected}
              title={zoomLabels?.focusSelected}
              type="button"
            >
              <Crosshair size={12} />
            </button>
          </>
        )}
      </div>
      <div
        ref={viewportRef}
        className="trace-map__viewport"
        onScroll={() => {
          saveViewport();
          if (compact && minimapOpen) {
            setMinimapUpdateTrigger(prev => prev + 1);
          }
        }}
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
          const newZoom = Math.max(0.05, Math.min(2, Number((zoom + step).toFixed(2))));
          setAnchoredZoom(newZoom);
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
              const parentNode = parent.node;
              const childNode = child.node;
              const isValidEdge = canTraceParent(parentRef, parentNode, childNode);
              const isUpstream = compact && isValidEdge && upstreamNodes.has(parentRef.id) && upstreamNodes.has(node.id);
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
              const labelText = showLabel && relation ? (formatRelation?.(relation) ?? relationLabels[relation] ?? relation) : "";
              const labelWidth = labelText ? Math.max(48, labelText.length * 5.5 + 10) : 0;
              const midX = (startX + endX) / 2;
              const midY = (startY + endY) / 2;
              return (
                <g className={`trace-edge trace-edge--${edgeKind} trace-edge--${parentRef.relation || "necessitated_by"} ${isUpstream ? "is-upstream" : ""}`} key={`${parentRef.id}-${node.id}-${parentRef.edgeType || ""}`}>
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
            const iconSpace = compact ? 8 : 35;
            const availableWidth = adjustedLayout.nodeWidth - (compact ? 19 : 28) - iconSpace;
            const titleUnits = Math.floor(availableWidth / (titleSize * 0.56));
            const kindAndEpisode = episodeTitle ? `${kindLabel} · ${episodeTitle}` : kindLabel;
            const isUpstream = compact && upstreamNodes.has(node.id) && selectedNodeId && selectedNodeId !== node.id;
            const isHighlighted = compact && highlightedAgent && node.agent === highlightedAgent && selectedNodeId !== node.id;
            return (
              <g
                className={`trace-map-node trace-map-node--${kind} trace-map-node--${normalizeStatus(node.status)} ${node.revoked ? "is-revoked" : ""} ${selectedNodeId === node.id ? "is-selected" : ""} ${draggingNodeRef.current?.nodeId === node.id ? "is-dragging" : ""} ${isUpstream ? "is-upstream" : ""} ${isHighlighted ? "is-highlighted" : ""}`}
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
                {!compact && <NodeIcon className="trace-map-node__icon" x={adjustedLayout.nodeWidth - 20} y={overview ? 23 : 12} size={14} aria-hidden="true" />}
                <text className="trace-map-node__title"
                  x={compact ? 19 : 28} y={overview && !showAgent ? 35 : compact ? 23 : 26}
                  style={compact ? { fontSize: titleSize } : undefined}
                >
                  {(() => {
                    const title = overview ? overviewTitle : nodeTitle;
                    const maxUnits = compact ? titleUnits - 1 : 22;

                    if (compact) {
                      // 精确估算标题宽度
                      let estimatedWidth = 0;
                      for (const char of title) {
                        const code = char.charCodeAt(0);
                        if (char === '·' || char === '•') {
                          estimatedWidth += titleSize * 0.35;
                        } else if (code > 127) {
                          estimatedWidth += titleSize;
                        } else if (char === ' ') {
                          estimatedWidth += titleSize * 0.29;
                        } else if (char >= '0' && char <= '9') {
                          estimatedWidth += titleSize * 0.64;
                        } else {
                          estimatedWidth += titleSize * 0.6;
                        }
                      }
                      if (estimatedWidth <= availableWidth - 1) {
                        return title;
                      }

                      const match = title.match(/^(.+)\s+(\d{1,4})$/);
                      if (match) {
                        const [, prefix, suffix] = match;
                        let units = 0;
                        for (const char of title) {
                          units += char.charCodeAt(0) > 127 ? 2 : 1;
                        }
                        if (units > maxUnits) {
                          const suffixUnits = 1 + 1 + suffix.length;
                          const prefixMaxUnits = maxUnits - suffixUnits;
                          if (prefixMaxUnits > 0) {
                            const truncatedPrefix = truncateNodeTitle(prefix, prefixMaxUnits);
                            return truncatedPrefix.replace(/…$/, '') + '… ' + suffix;
                          }
                        }
                      }
                    }
                    return truncateNodeTitle(title, maxUnits);
                  })()}
                </text>
                {(!overview || showAgent) && (
                  <text className="trace-map-node__meta" x={compact ? 19 : 28} y={overview ? 44 : compact ? 39 : 44}
                    style={compact ? { fontSize: Math.max(11, titleSize - 1) } : undefined}
                  >
                    {node.revoked ? (revokedLabel ?? kindLabel) : compact ? truncateNodeTitle(secondary, titleUnits - 1) : agentLabel}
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
      {compact && (
        minimapOpen ? (
          <div className="trace-minimap" role="dialog" aria-label={zoomLabels?.minimap ?? "Navigation"}>
            <div className="trace-minimap__header">
              <span>{zoomLabels?.minimap ?? "Navigation"}</span>
              <button
                ref={minimapCloseButtonRef}
                className="trace-minimap__close"
                onClick={() => {
                  setMinimapOpen(false);
                  minimapToggleRef.current?.focus();
                }}
                aria-label={zoomLabels?.closeMinimap ?? "Close navigation map (Escape)"}
                type="button"
              >
                <X size={14} />
              </button>
            </div>
            <canvas
              ref={minimapCanvasRef}
              className="trace-minimap__canvas"
              onClick={handleMinimapClick}
              aria-label={zoomLabels?.minimap ?? "Navigation map (use arrow keys to pan)"}
              role="img"
            />
          </div>
        ) : (
          <button
            ref={minimapToggleRef}
            className="trace-minimap__toggle"
            onClick={() => setMinimapOpen(true)}
            aria-label={zoomLabels?.showMinimap ?? "Show navigation map"}
            type="button"
          >
            <MapIcon size={14} />
            <span>{zoomLabels?.minimap ?? "Navigation"}</span>
          </button>
        )
      )}
    </>
  );
}
