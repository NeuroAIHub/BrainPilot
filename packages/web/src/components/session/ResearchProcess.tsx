import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n/useT";
import { AgentsPanel, TracePanel } from "./AgentTraceViews";
import { type TraceBookmarks, type TraceBookmark } from "./tracePosition";
import "./researchProcess.css";
import "./researchClean.css";

interface ResearchProcessProps {
  currentView: "chat" | "agents" | "trace";
  onViewChange: (view: "agents" | "trace") => void;
  hiddenErrorsUnread: boolean;
  traceUnread: boolean;
  isActive: boolean;
  onSelectArtifact?: (path: string) => void;
  traceBookmarks?: TraceBookmarks;
  sessionId?: string;
}

/**
 * 研究过程：单页主轨迹画布。agents/trace 内部路由渲染同一个 TracePanel，
 * 不切换、不 remount；旧的完整助手分析改为固定定位的浮层，不挤压主图。
 * 懒加载：chat 未访问过时不 mount，访问过后切回 chat 保留状态但完全隐藏。
 */
export function ResearchProcess({
  isActive,
  onSelectArtifact,
  traceBookmarks,
  sessionId,
}: ResearchProcessProps) {
  const t = useT();
  const [visited, setVisited] = useState(false);
  const [bookmark, setBookmark] = useState<TraceBookmark | undefined>(undefined);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!isActive) return;
    setBookmark(traceBookmarks?.get(sessionId));
    setVisited(true);
  }, [isActive, traceBookmarks, sessionId]);

  // 切换对话时清除旧浮层
  useEffect(() => {
    const details = detailsRef.current;
    if (details && details.open) {
      details.open = false;
    }
  }, [sessionId]);

  // 检测外部交互自动收起浮层
  const handleOutsideInteraction = (e: React.SyntheticEvent) => {
    const details = detailsRef.current;
    if (!details || !details.open) return;

    const target = e.target as Node;
    if (!details.contains(target)) {
      details.open = false;
    }
  };

  // 处理 details 内未被子元素拦下的 Escape
  const handleDetailsKeyDown = (e: React.KeyboardEvent<HTMLDetailsElement>) => {
    if (e.key === "Escape") {
      const details = detailsRef.current;
      if (details && details.open) {
        e.preventDefault();
        e.stopPropagation();
        details.open = false;
        if (summaryRef.current) {
          summaryRef.current.focus();
        }
      }
    }
  };

  if (!visited) {
    return null;
  }

  return (
    <div
      className={`research-process ${!isActive ? "research-process--inactive" : ""}`}
      aria-hidden={!isActive}
    >
      <div className="research-process__content">
        <div
          className="research-process__view is-visible"
          onClickCapture={handleOutsideInteraction}
          onPointerDownCapture={handleOutsideInteraction}
          onFocusCapture={handleOutsideInteraction}
          onKeyDownCapture={handleOutsideInteraction}
        >
          <TracePanel
            onSelectArtifact={onSelectArtifact}
            isActive={isActive}
            bookmark={bookmark}
          />
          <details
            className="research-process__agents"
            ref={detailsRef}
            onKeyDown={handleDetailsKeyDown}
          >
            <summary ref={summaryRef as React.RefObject<HTMLElement>}>{t("research.team.more")}</summary>
            <AgentsPanel />
          </details>
        </div>
      </div>
    </div>
  );
}
