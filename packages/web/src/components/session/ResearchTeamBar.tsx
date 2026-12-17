import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { GitFork, ChevronLeft, ChevronRight } from "lucide-react";
import { TraceNode } from "../../contracts/backend";
import { useSessions } from "../../contexts/SessionContext";
import { useT } from "../../i18n/useT";
import { buildEdges, getAgentIcon } from "./agentNetworkShared";
import { workspaceAgentName } from "../chat/agentName";
import "./teamBar.css";

interface ResearchTeamBarProps {
  nodes: TraceNode[];
  selectedNode: TraceNode | null;
  onFocusNode: (id: string) => void;
  onInspect: (name: string) => void;
  /** Agent externally inspected from the side panel; wins while still a participant. */
  inspected?: string | null;
}

const SYSTEM_AGENTS = new Set(["host", "trace"]);

export function ResearchTeamBar({
  nodes,
  selectedNode,
  onFocusNode,
  onInspect,
  inspected = null,
}: ResearchTeamBarProps) {
  const t = useT();
  const { messages = [], agents = [], tasks = [] } = useSessions();
  const barRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const edges = useMemo(() => buildEdges(messages), [messages]);

  // Participants: dispatch edges, live agents, task assignees, node owners.
  // Only node.agent counts as ownership — never node.metadata.to.
  const participants = useMemo(() => {
    const names: string[] = [];
    const seen = new Set<string>();
    const add = (name: string | undefined | null) => {
      const trimmed = (name ?? "").trim();
      if (!trimmed || SYSTEM_AGENTS.has(trimmed) || seen.has(trimmed)) return;
      seen.add(trimmed);
      names.push(trimmed);
    };
    edges.forEach(edge => {
      add(edge.from);
      add(edge.to);
    });
    agents.forEach(agent => add(agent?.name));
    tasks.forEach(task => add(task?.assigned_to));
    nodes.forEach(node => add(node?.agent));
    names.sort((a, b) => (a === "principal" ? -1 : b === "principal" ? 1 : 0));
    return names;
  }, [edges, agents, tasks, nodes]);

  const nodesByAgent = useMemo(() => {
    const map = new Map<string, TraceNode[]>();
    nodes.forEach(node => {
      if (!node.agent) return;
      const list = map.get(node.agent) ?? [];
      list.push(node);
      map.set(node.agent, list);
    });
    return map;
  }, [nodes]);

  // Single selection source: external inspection wins, otherwise the owner of
  // the currently selected node. No local mirror state.
  const selectedAgent = useMemo(() => {
    if (inspected && participants.includes(inspected)) return inspected;
    const owner = selectedNode?.agent;
    return owner && participants.includes(owner) ? owner : null;
  }, [inspected, selectedNode, participants]);

  // Check scroll boundaries
  const updateScrollButtons = () => {
    const bar = barRef.current;
    if (!bar) return;
    const hasOverflow = bar.scrollWidth > bar.clientWidth;
    if (!hasOverflow) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(bar.scrollLeft > 1);
    setCanScrollRight(bar.scrollLeft < bar.scrollWidth - bar.clientWidth - 1);
  };

  const hasOverflow = canScrollLeft || canScrollRight;

  // Keep the selected agent visible inside the horizontal bar only — never
  // scroll the page. Use layout effect for synchronous correction after selection/count changes.
  useLayoutEffect(() => {
    if (!selectedAgent) return;
    const bar = barRef.current;
    const button = buttonRefs.current.get(selectedAgent);
    if (!bar || !button) return;
    const barRect = bar.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    const relativeLeft = buttonRect.left - barRect.left + bar.scrollLeft;
    const relativeRight = relativeLeft + buttonRect.width;
    if (relativeLeft < bar.scrollLeft) {
      bar.scrollLeft = relativeLeft;
    } else if (relativeRight > bar.scrollLeft + bar.clientWidth) {
      bar.scrollLeft = relativeRight - bar.clientWidth;
    }
  }, [selectedAgent, participants, hasOverflow, selectedNode?.id]);

  // Monitor overflow state
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    updateScrollButtons();
    const handleScroll = () => updateScrollButtons();
    bar.addEventListener("scroll", handleScroll, { passive: true });
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(updateScrollButtons);
      observer.observe(bar);
    }
    return () => {
      bar.removeEventListener("scroll", handleScroll);
      observer?.disconnect();
    };
  }, [participants]);

  const scroll = (direction: "left" | "right") => {
    const bar = barRef.current;
    if (!bar) return;
    const distance = bar.clientWidth * 0.8;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    bar.scrollBy({ left: direction === "left" ? -distance : distance, behavior: reducedMotion ? "auto" : "smooth" });
  };

  const handleKeyDown = (e: React.KeyboardEvent, agent: string) => {
    const currentIndex = participants.indexOf(agent);
    if (currentIndex < 0) return;
    let targetIndex = -1;
    if (e.key === "ArrowLeft") {
      targetIndex = currentIndex > 0 ? currentIndex - 1 : currentIndex;
    } else if (e.key === "ArrowRight") {
      targetIndex = currentIndex < participants.length - 1 ? currentIndex + 1 : currentIndex;
    } else if (e.key === "Home") {
      targetIndex = 0;
    } else if (e.key === "End") {
      targetIndex = participants.length - 1;
    }
    if (targetIndex >= 0 && targetIndex !== currentIndex) {
      e.preventDefault();
      buttonRefs.current.get(participants[targetIndex])?.focus();
    }
  };

  const handleAgentClick = (agent: string) => {
    const agentNodes = nodesByAgent.get(agent) ?? [];
    if (agentNodes.length === 0) {
      onInspect(agent);
      return;
    }
    const currentIndex = selectedNode?.agent === agent
      ? agentNodes.findIndex(node => node.id === selectedNode.id)
      : -1;
    const nextIndex = currentIndex >= 0 ? (currentIndex + 1) % agentNodes.length : 0;
    onFocusNode(agentNodes[nextIndex].id);
  };

  if (participants.length === 0) return null;

  // Fork separator only when a real dispatch edge links principal to a peer.
  const principalDelegated = participants.includes("principal") &&
    edges.some(edge =>
      (edge.from === "principal" && participants.includes(edge.to)) ||
      (edge.to === "principal" && participants.includes(edge.from)));

  return (
    <div className="research-team-bar">
      <button
        className="icon-button research-team-scroll"
        onClick={() => scroll("left")}
        aria-label={t("research.team.previous")}
        type="button"
        disabled={!canScrollLeft}
        style={hasOverflow ? undefined : { display: "none" }}
      >
        <ChevronLeft size={16} />
      </button>
      <div className="research-team-agents" role="group" aria-label={t("research.team.toolbar")} ref={barRef}>
        {participants.map(agent => {
          const Icon = getAgentIcon(agent);
          const agentNodes = nodesByAgent.get(agent) ?? [];
          const isSelected = selectedAgent === agent;
          const selectedIndex = selectedNode?.agent === agent
            ? agentNodes.findIndex(node => node.id === selectedNode.id)
            : -1;

          return (
            <Fragment key={agent}>
              <button
                ref={el => {
                  if (el) buttonRefs.current.set(agent, el);
                  else buttonRefs.current.delete(agent);
                }}
                className={`research-team-agent${isSelected ? " selected" : ""}`}
                onClick={() => handleAgentClick(agent)}
                onKeyDown={(e) => handleKeyDown(e, agent)}
                title={workspaceAgentName(agent, t)}
                aria-pressed={isSelected}
                type="button"
              >
                <Icon className="research-team-agent-icon" size={16} />
                <span className="research-team-agent-name">
                  {workspaceAgentName(agent, t)}
                </span>
                {isSelected && selectedIndex >= 0 && agentNodes.length > 1 && (
                  <span className="research-team-agent-count" aria-label={t("research.team.stepCount", { current: selectedIndex + 1, total: agentNodes.length })}>
                    {selectedIndex + 1}/{agentNodes.length}
                  </span>
                )}
              </button>
              {agent === "principal" && principalDelegated && (
                <GitFork className="research-team-fork" size={14} aria-hidden="true" />
              )}
            </Fragment>
          );
        })}
      </div>
      <button
        className="icon-button research-team-scroll"
        onClick={() => scroll("right")}
        aria-label={t("research.team.next")}
        type="button"
        disabled={!canScrollRight}
        style={hasOverflow ? undefined : { display: "none" }}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

export { ResearchAgentSummary } from "./ResearchAgentSummary";
