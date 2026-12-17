import type { TraceNode } from "../../contracts/backend";
import { useSessions } from "../../contexts/SessionContext";
import { useT } from "../../i18n/useT";
import { getAgentIcon } from "./agentNetworkShared";
import { workspaceAgentName } from "../chat/agentName";
import { parseResearchReview } from "@brainpilot/protocol";
import { getTaskPreview, isChineseUI } from "./taskPreview";

export function ResearchAgentSummary({
  name,
  nodes,
  selectedNode,
}: {
  name: string;
  nodes: TraceNode[];
  selectedNode?: TraceNode | null;
}) {
  const { tasks = [] } = useSessions();
  const t = useT();
  const Icon = getAgentIcon(name);
  const displayName = workspaceAgentName(name, t);

  // Check if this agent has matching steps in the current view
  const hasMatchingNode = nodes.some((node) => node.agent === name);

  // Find the latest non-cancelled task assigned to this agent
  const agentTask = tasks
    .filter((task) => task.assigned_to === name && task.status !== "cancelled")
    .sort((a, b) => b.seq - a.seq)[0];

  const isChinese = isChineseUI(t("research.team.latestTask"));

  // Normalize paths: handle both docs/... and /workspace/docs/...
  const normalizePath = (path: string) =>
    path.startsWith("/workspace/")
      ? path.substring("/workspace/".length)
      : path;

  const isAuditReportPath = (path: string) =>
    path.startsWith("docs/audits/") || path.startsWith("/workspace/docs/audits/");

  // Distinct audit report paths carried by the selected node, only when it belongs to this agent
  const nodeReportPaths: string[] = [];
  if (
    selectedNode &&
    selectedNode.agent === name &&
    Array.isArray(selectedNode.artifacts)
  ) {
    for (const artifact of selectedNode.artifacts) {
      const path = artifact && typeof artifact.path === "string" ? artifact.path : "";
      if (!path || !isAuditReportPath(path)) continue;
      const normalized = normalizePath(path);
      if (!nodeReportPaths.includes(normalized)) nodeReportPaths.push(normalized);
    }
  }

  // A node anchored to exactly one audit report may only show the task that matches it
  // exactly and uniquely; never fall back to another revision. No report path (or no
  // node) keeps the previous latest-task behaviour.
  let displayTask: typeof agentTask | undefined = undefined;
  if (nodeReportPaths.length === 1) {
    const matchingTasks = tasks
      .filter((task) => task.assigned_to === name && task.status !== "cancelled")
      .filter((task) => {
        const review = parseResearchReview(task);
        if (!review || !review.reportPath) return false;
        return normalizePath(review.reportPath) === nodeReportPaths[0];
      });
    displayTask = matchingTasks.length === 1 ? matchingTasks[0] : undefined;
  } else if (nodeReportPaths.length === 0) {
    displayTask = agentTask;
  }

  const showsLatestTask = nodeReportPaths.length === 0;

  return (
    <div className="research-team-summary">
      <div className="research-team-summary-header">
        <Icon size={18} aria-hidden="true" />
        <h3>{displayName}</h3>
      </div>

      {!hasMatchingNode && (
        <p className="research-team-summary-empty">
          {t("research.team.noMatch")}
        </p>
      )}

      {displayTask && (
        <>
          {showsLatestTask && (
            <div className="research-team-summary-label">
              {t("research.team.latestTask")}
            </div>
          )}
          <div className="research-team-summary-content">
            {getTaskPreview(displayTask.content, name, isChinese, false).summary}
          </div>

          {displayTask.reply && (
            <>
              <div className="research-team-summary-label">
                {t("research.team.result")}
              </div>
              <div className="research-team-summary-reply-text">
                {(() => {
                  const review = parseResearchReview(displayTask);
                  if (review) {
                    const verdictKey = review.verdict.toLowerCase() as
                      | "pass"
                      | "revise"
                      | "block";
                    const verdict = t(`chat.taskResult.review.${verdictKey}`);
                    return review.revision !== null
                      ? t("chat.taskResult.review.withReport", {
                          verdict,
                          n: review.revision,
                        })
                      : verdict;
                  }
                  return getTaskPreview(displayTask.reply, name, isChinese, true)
                    .summary;
                })()}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
