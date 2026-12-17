import type { TaskRecord } from "@brainpilot/protocol";
import { computeResponseLatencies, formatDuration, summarizeLatencies } from "./agentAnalytics";
import { Activity, AlertCircle, CheckCircle, Clock, Inbox, Timer, Users, MessageSquare, ChartNoAxesColumn } from "lucide-react";
import { AgentStatus, ChatMessage } from "../../contracts/backend";
import { useT } from "../../i18n/useT";
import { AgentEdge, relativeTime } from "./agentNetworkShared";
import { workspaceAgentName } from "../chat/agentName";
import { getTaskPreview, isChineseUI } from "./taskPreview";

interface GlobalOverviewProps {
  agents: AgentStatus[];
  tasks?: TaskRecord[];
  onOpenChat?: () => void;
  edges: AgentEdge[];
  messages: ChatMessage[];
  totalNodes: number;
  liveCount: number;
  now: number;
}

export function GlobalOverview({
  agents,
  tasks = [],
  onOpenChat,
  edges,
  messages,
  totalNodes,
  liveCount,
  now,
}: GlobalOverviewProps) {
  const t = useT();

  const totalMessages = edges.reduce((sum, edge) => sum + edge.messages.length, 0);
  const dormantCount = Math.max(0, totalNodes - liveCount);
  const lastActivityIso = edges.reduce((time, edge) => edge.lastTimestamp > time ? edge.lastTimestamp : time, "");
  const latencyStats = summarizeLatencies(computeResponseLatencies(messages));
  const replies = tasks.filter((task) => task.status === "replied" && (task.reply || task.partial_reply))
    .sort((a, b) => (b.completed_at ?? b.created_at) - (a.completed_at ?? a.created_at)).slice(0, 3);
  const runningCount = agents.filter(
    (a) => a.status === "running" || a.status === "in_progress",
  ).length;

  const waiting = messages.some((message) => message.kind === "ask_user" && message.askUser
    && (message.askUser.status ?? (message.askUser.answer === undefined ? "pending" : "answered")) === "pending");
  const failedCount = agents.filter((agent) => agent.status === "error" || agent.status === "failed").length;
  const hasActivity = edges.length > 0 || messages.length > 0;

  const summary = waiting
    ? t("overview.waitingSummary")
    : failedCount > 0
      ? t("overview.attentionSummary", { count: failedCount })
      : runningCount > 0
        ? t("overview.activeSummary", { count: runningCount })
        : t(hasActivity ? "overview.finishedSummary" : "overview.idleSummary");

  const isChinese = isChineseUI(t("overview.title"));

  // Find agents with meaningful tasks to show what's actually happening
  const activeAgents = agents
    .filter((a) => {
      if (a.status !== "running" && a.status !== "in_progress") return false;
      const task = (a.task ?? "").trim();
      if (!task) return false;
      const idle = task.toLowerCase();
      return !(idle === "ready" || idle === "idle" || idle.includes("waiting for instructions") || idle.includes("空闲") || idle.includes("等待指令"));
    })
    .slice(0, 3);

  const StatusIcon = waiting ? Clock : failedCount > 0 ? AlertCircle : runningCount > 0 ? Activity : hasActivity ? CheckCircle : Activity;

  return (
    <div className="agent-network__overview">
      <header className="agent-network__overview-head">
        <span className={`agent-network__overview-icon ${failedCount > 0 ? "agent-network__overview-icon--error" : ""}`}>
          <StatusIcon size={18} strokeWidth={1.75} />
        </span>
        <h3>{t("overview.title")}</h3>
      </header>

      {(waiting || failedCount > 0 || runningCount > 0 || replies.length === 0) && (
        <p className="overview-primary" role={failedCount > 0 ? "alert" : "status"}>{summary}</p>
      )}

      {activeAgents.length > 0 && (
        <div className="agent-network__overview-tasks">
          <ul>
            {activeAgents.map((agent) => {
              const preview = getTaskPreview(agent.task ?? "", agent.name, isChinese, false);
              return (
                <li key={agent.name}>
                  <strong>{workspaceAgentName(agent.name, t)}</strong>
                  <span>{preview.summary}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {replies.length > 0 && (
        <section className="agent-network__overview-tasks">
          <h4>{t("overview.deliverables")}</h4>
          <ul>
            {replies.map((task) => {
              const deliverable = task.reply || task.partial_reply || "";
              const preview = getTaskPreview(deliverable, task.assigned_to, isChinese, true);
              return (
                <li key={task.id}>
                  <strong>{workspaceAgentName(task.assigned_to, t)}</strong>
                  {preview.needsExpansion ? (
                    <details>
                      <summary>{preview.summary}</summary>
                      <div className="agent-network__overview-full">{preview.full}</div>
                    </details>
                  ) : (
                    <span>{preview.summary}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {onOpenChat && (
        <button className="agent-network__chat-link" type="button" onClick={onOpenChat}>
          <MessageSquare size={14} aria-hidden="true" />{t("network.detail.openChat")}
        </button>
      )}
      <details>
        <summary className="agent-network__disclosure" title={t("overview.details")} aria-label={t("overview.details")}>
          <ChartNoAxesColumn size={15} aria-hidden="true" />
        </summary>
        <dl className="agent-network__overview-stats">
          <div>
            <dt>
              <Users size={13} /> {t("overview.agents")}
            </dt>
            <dd>
              {t("overview.liveDormant", { live: liveCount, dormant: dormantCount })}
              <span className="agent-network__overview-sub">{t("overview.total", { total: totalNodes })}</span>
            </dd>
          </div>
          <div>
            <dt>
              <Activity size={13} /> {t("overview.runningNow")}
            </dt>
            <dd>{runningCount}</dd>
          </div>
          <div>
            <dt>
              <Inbox size={13} /> {t("overview.messages")}
            </dt>
            <dd>
              {totalMessages}
              <span className="agent-network__overview-sub">{t("overview.acrossLinks", { count: edges.length })}</span>
            </dd>
          </div>
          <div>
            <dt>
              <Timer size={13} /> {t("overview.avgResponse")}
            </dt>
            <dd>
              {latencyStats ? formatDuration(latencyStats.mean) : "—"}
              {latencyStats ? (
                <span className="agent-network__overview-sub">
                  {t("overview.median", { value: formatDuration(latencyStats.median) })}
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>
              <Activity size={13} /> {t("overview.lastActivity")}
            </dt>
            <dd>{lastActivityIso ? relativeTime(lastActivityIso, now) : "—"}</dd>
          </div>
        </dl>
      </details>
    </div>
  );
}
