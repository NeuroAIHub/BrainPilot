import { DetailsSection } from "../primitives/DetailsSection";
import { StatusIcon, type StatusIconKind } from "../primitives/StatusIcon";
import { AlertTriangle, ArrowRight, Box, Clock3, FileText, GitBranch, Timer, Wrench } from "lucide-react";
import { TraceDependency, TraceGraph, TraceNode } from "../../contracts/backend";
import { TranslateVars } from "../../i18n/translate";
import {
  artifactLabels,
  formatDuration,
  formatTime,
  getNodeKind,
  getNodeKindLabelKey,
  getStatusLabelKey,
  normalizeStatus,
  relationLabels,
  formatTraceNodeTitle,
  formatTraceToolName,
} from "./traceLayout";
import { workspaceAgentName } from "../chat/agentName";
import { getTraceNodeIcon } from "../../utils/traceIcons";
import { formatPayloadWithImageOmission } from "../../utils/toolDisplay";
import { TraceCheckpointDetail } from "./TraceCheckpointDetail";
import { TraceChangeHistory } from "./TraceChangeHistory";
import "./traceDisclosure.css";
import "./traceDetailClean.css";

interface TraceNodeDetailProps {
  node: TraceNode | null;
  nodes?: TraceNode[];
  /** V2 collections supplied alongside the legacy materialized node view. */
  graph?: TraceGraph | null;
  onSelectNode: (id: string) => void;
  /** When provided, artifact rows become buttons that focus that file. */
  onSelectArtifact?: (path: string) => void;
  /** Currently focused artifact path (for highlight). */
  activeArtifactPath?: string | null;
  formatKind?: (kind: string) => string;
  t: (key: string, vars?: TranslateVars) => string;
  sessionId?: string;
  onReturnFromStart?: () => void;
  restoreDisabled?: boolean;
  onRestored?: () => Promise<void> | void;
  onDependencyDecision?: (dependencyId: string, decision: "accept" | "reject") => Promise<void> | void;
}
/**
 * Presentational detail pane for a single reasoning-trace node. Extracted from
 * TracePanel so the live trace view and the demo replay share it. In the demo
 * an `onSelectArtifact` handler wires artifact rows to the file preview.
 */
export function TraceNodeDetail({ node, nodes, onReturnFromStart, graph, onSelectNode, onSelectArtifact, activeArtifactPath, formatKind, t, sessionId, restoreDisabled, onRestored, onDependencyDecision }: TraceNodeDetailProps) {
  if (!node) {
    return <p>{t("trace.node.noneSelected")}</p>;
  }
  const statusKey = getStatusLabelKey(node.status);
  const statusLabel = statusKey ? t(statusKey) : t("trace.status.other");
  const artifacts = node.artifacts.filter((artifact) => artifact.path.trim() && artifact.type !== "checkpoint" && !artifact.path.startsWith("checkpoint:"));
  const nodeById = new Map((nodes ?? []).map((item) => [item.id, item]));
  const kind = getNodeKind(node);
  const isSessionStart = kind === "session_start";
  const normalStart = isSessionStart && normalizeStatus(node.status)==="done" && !node.errorMessage && !node.revoked;
  const onlyStart = normalStart && onReturnFromStart && nodes?.length===1 && nodes[0].id===node.id;
  const kindKey = getNodeKindLabelKey(kind);
  const kindLabel = formatKind?.(kind) ?? (kindKey ? t(kindKey) : t("trace.kind.other"));
  const nodeTitle = isSessionStart ? t("trace.sessionStart.title") : formatTraceNodeTitle(node.title, t);
  const nodeSummary = isSessionStart
    ? t(onlyStart ? "trace.sessionStart.only" : "trace.sessionStart.summary")
    : node.summary || node.description || node.content || t("trace.node.summaryFallback");
  const confidenceReason = isSessionStart ? t("trace.sessionStart.confidenceReason") : node.confidenceReason;
  const NodeIcon = getTraceNodeIcon(node);
  const rawToolCalls = node.metadata?.toolCalls;
  const toolCallDetails = Array.isArray(rawToolCalls)
    ? rawToolCalls.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const call = item as Record<string, unknown>;
        return [{
          id: typeof call.id === "string" ? call.id : undefined,
          name: typeof call.name === "string" ? call.name : undefined,
          args: call.args,
          result: call.result,
          isError: call.isError === true,
          durationMs: typeof call.durationMs === "number" ? call.durationMs : undefined,
        }];
      })
    : [];
  const confidenceLabel = (value?: string) => {
    if (value === "high" || value === "medium" || value === "low") return t(`trace.confidence.${value}`);
    return value || t("trace.node.confidenceUnknown");
  };
  const reviewLabel = (value?: string) => {
    if (value === "approved" || value === "rejected" || value === "needs_revision" || value === "uncertain") return t(`trace.review.${value}`);
    if (value === "unreviewed") return null;
    return value ? t("trace.node.reviewTitle") : null;
  };
  const originLabel = (value?: string) => {
    if (value === "host" || value === "trace" || value === "agent") return t(`trace.origin.${value}`);
    return value || t("trace.origin.system");
  };
  const relationLabel = (value?: string) => {
    const normalized = value || "parent";
    return relationLabels[normalized] ? t(`trace.relation.${normalized}`) : t("trace.relation.other");
  };
  const artifactLabel = (value?: string) => {
    const normalized = value || "file";
    return artifactLabels[normalized] ? t(`trace.artifact.${normalized}`) : t("trace.artifact.other");
  };
  const parentLabel = (id: string) => {
    const parent = nodeById.get(id);
    if (!parent) return t("trace.node.parentFallback");
    return getNodeKind(parent) === "session_start" ? t("trace.sessionStart.title") : formatTraceNodeTitle(parent.title, t);
  };
  const childNodes = node.childIds
    .map((id) => ({
      id,
      title: nodeById.get(id)?.title,
      displayTitle: nodeById.get(id)
        ? formatTraceNodeTitle(nodeById.get(id)!.title, t)
        : undefined,
    }))
    .filter((item) => item.title);
  const v2Dependencies = graph?.dependencies?.filter((edge) => edge.dependentId === node.id) ?? [];
  const officialDependencies = v2Dependencies.length
    ? v2Dependencies.filter((edge) => edge.state === "active")
    : node.parents.filter((parent) => parent.edgeType !== "proposed" && parent.edgeType !== "candidate" && parent.edgeType !== "rejected");
  const candidateDependencies = v2Dependencies.filter((edge) => edge.state === "proposed");
  const episode = node.primaryEpisodeId ? graph?.episodes?.find((item) => item.id === node.primaryEpisodeId) : undefined;
  const renderDependency = (dependency: TraceDependency | { prerequisiteId: string; reason?: string; confidence?: string; origin?: string }) => {
    const prerequisiteId = dependency.prerequisiteId;
    return (
      <button key={"id" in dependency ? dependency.id : prerequisiteId} onClick={() => onSelectNode(prerequisiteId)} type="button">
        <strong>{parentLabel(prerequisiteId)}</strong>
        {dependency.reason ? <small>{dependency.reason}</small> : null}
        {"confidence" in dependency && dependency.confidence ? <span>{confidenceLabel(dependency.confidence)}</span> : null}
      </button>
    );
  };
  const metrics = [
    node.durationMs !== undefined
      ? { key: "duration", icon: <Timer size={13} />, label: formatDuration(node.durationMs) }
      : null,
    node.toolCalls.length > 0
      ? { key: "tools", icon: <Wrench size={13} />, label: t("trace.node.tools", { count: node.toolCalls.length }) }
      : null,
    artifacts.length > 0
      ? { key: "artifacts", icon: <Box size={13} />, label: t("trace.node.artifacts", { count: artifacts.length }) }
      : null,
  ].filter((item): item is { key: string; icon: JSX.Element; label: string } => item !== null);

  return (
    <>
      <div className="trace-detail__title">
        <NodeIcon size={17} aria-hidden="true" />
        <h3 title={isSessionStart ? undefined : node.title}>{nodeTitle}</h3>
        {!normalStart && <span className={`trace-detail__status trace-detail__status--${normalizeStatus(node.status)}`}>
          <StatusIcon status={normalizeStatus(node.status) as StatusIconKind} />
          {statusLabel}
        </span>}
      </div>
      {!isSessionStart && (node.agent && node.agent !== "host") ? (
        <div className="trace-detail__badges">
          <span>{workspaceAgentName(node.agent, t)}</span>
          {node.revoked ? <span className="trace-detail__badge--revoked">{t("trace.node.revoked")}</span> : null}
        </div>
      ) : node.revoked ? (
        <div className="trace-detail__badges">
          <span className="trace-detail__badge--revoked">{t("trace.node.revoked")}</span>
        </div>
      ) : null}
      {nodeSummary !== nodeTitle && <p>{nodeSummary}</p>}
      {onlyStart&&<button type="button" className="trace-return-chat" onClick={onReturnFromStart}>{t("trace.emptyAction")}</button>}
      {node.errorMessage ? (
        <section className="trace-detail__section trace-detail__section--error">
          <h4><AlertTriangle size={13} /> {t("trace.node.error")}</h4>
          <p>{node.errorMessage}</p>
        </section>
      ) : null}
      {artifacts.length > 0 ? (
        <section className="trace-detail__section">
          <h4><Box size={13} /> {t("trace.node.artifactsTitle")}</h4>
          <div className="trace-artifact-list">
            {artifacts.map((artifact) => {
              const label = artifactLabel(artifact.type);
              const name = artifact.path.split("/").pop() || artifact.path;
              if (onSelectArtifact) {
                return (
                  <button
                    key={`${artifact.path}-${artifact.type || ""}`}
                    type="button"
                    className={`trace-artifact-row ${activeArtifactPath === artifact.path ? "is-active" : ""}`}
                    onClick={() => onSelectArtifact(artifact.path)}
                  >
                    <FileText size={13} />
                    <span>{name}</span>
                    <small>{label}</small>
                  </button>
                );
              }
              return (
                <div key={`${artifact.path}-${artifact.type || ""}`}>
                  <FileText size={13} />
                  <span>{name}</span>
                  <small>{label}</small>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
      {candidateDependencies.length > 0 ? (
        <section className="trace-detail__section">
          <h4><GitBranch size={13} /> {t("trace.node.candidateDependencies")}</h4>
          <div className="trace-relation-list">
            {candidateDependencies.map((dependency) => (
              <div key={dependency.id} className="trace-dependency-candidate">
                {renderDependency(dependency)}
                <small>{t("trace.node.candidateMeta", { origin: originLabel(dependency.origin), count: dependency.evidence.length })}</small>
                {onDependencyDecision ? (
                  <span className="trace-dependency-candidate__actions">
                    <button type="button" onClick={() => void onDependencyDecision(dependency.id, "accept")}>{t("trace.node.acceptDependency")}</button>
                    <button type="button" onClick={() => void onDependencyDecision(dependency.id, "reject")}>{t("trace.node.rejectDependency")}</button>
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {(node.reviewConclusion && node.reviewConclusion !== "unreviewed") || (node.reviewReason && node.reviewConclusion !== "unreviewed") ? !isSessionStart ? (
        <section className="trace-detail__section">
          <h4><AlertTriangle size={13} /> {t("trace.node.reviewTitle")}</h4>
          {node.reviewConclusion && reviewLabel(node.reviewConclusion) ? <p><strong>{reviewLabel(node.reviewConclusion)}</strong></p> : null}
          {node.reviewReason ? <p>{node.reviewReason}</p> : null}
        </section>
      ) : null : null}

      <DetailsSection key={`${node.id}:details`} summary={t("trace.details.technical")} className="trace-node-disclosure">
        {isSessionStart ? (
          <>
            <section className="trace-detail__section">
              <span>{t("trace.origin.system")}</span>
            </section>
            {node.reviewReason || isSessionStart ? (
              <section className="trace-detail__section">
                <h4><AlertTriangle size={13} /> {t("trace.node.reviewTitle")}</h4>
                <p>{t("trace.sessionStart.reviewReason")}</p>
              </section>
            ) : null}
          </>
        ) : (
          <section className="trace-detail__section">
            <div className="trace-detail__badges">
              {kind ? <span title={kind}>{kindLabel}</span> : null}
              {node.confidence ? <span title={t("trace.node.confidenceHint")}>{t("trace.node.confidence", { level: confidenceLabel(node.confidence) })}</span> : null}
            </div>
          </section>
        )}
        {officialDependencies.length > 0 ? (
          <section className="trace-detail__section">
            <h4><GitBranch size={13} /> {t("trace.node.dependencies")}</h4>
            <div className="trace-relation-list">
              {officialDependencies.map((dependency) => "prerequisiteId" in dependency
                ? renderDependency(dependency)
                : <button key={dependency.id} onClick={() => onSelectNode(dependency.id)} type="button"><strong>{parentLabel(dependency.id)}</strong><span>{relationLabel(dependency.relation)}</span>{dependency.explanation ? <small>{dependency.explanation}</small> : null}</button>)}
            </div>
          </section>
        ) : null}
        {confidenceReason ? (
          <section className="trace-detail__section">
            <h4><AlertTriangle size={13} /> {t("trace.node.confidenceTitle")}</h4>
            <p>{confidenceReason}</p>
          </section>
        ) : null}
        {node.records?.length ? (
          <section className="trace-detail__section">
            <h4><FileText size={13} /> {t("trace.node.sourceRecords")}</h4>
            <div className="trace-relation-list">
              {node.records.map((record, index) => (
                <div key={`${record.createdAt}-${index}`}>
                  <strong>{record.sourceAgent}</strong>
                  <small>{record.description}</small>
                  <small>{formatTime(record.createdAt)}</small>
                </div>
              ))}
            </div>
          </section>
        ) : null}
        {node.reason ? (
          <section className="trace-detail__section">
            <h4><ArrowRight size={13} /> {t("trace.node.reasonTitle")}</h4>
            <p>{node.reason}</p>
          </section>
        ) : null}
        {node.context ? (
          <section className="trace-detail__section">
            <h4><FileText size={13} /> {t("trace.node.contextTitle")}</h4>
            <p>{node.context}</p>
          </section>
        ) : null}
        {metrics.length > 0 ? (
          <div className="trace-detail__metrics">
            {metrics.map((metric) => (
              <span key={metric.key}>{metric.icon} {metric.label}</span>
            ))}
          </div>
        ) : null}
        {episode ? (
          <section className="trace-detail__section">
            <h4><GitBranch size={13} /> {t("trace.node.episodeTitle")}</h4>
            <p>{episode.title}{node.episodeTags?.length ? ` · ${t("trace.node.episodeTags", { tags: node.episodeTags.join(", ") })}` : ""}</p>
          </section>
        ) : null}
        {node.toolCalls.length > 0 ? (
          <section className="trace-detail__section">
            <h4><Wrench size={13} /> {t("trace.node.toolCalls")}</h4>
            <div className="trace-chip-list">
              {node.toolCalls.map((tool) => <span key={tool}>{formatTraceToolName(tool, t)}</span>)}
            </div>
          </section>
        ) : null}
        {sessionId || node.checkpoints?.length ? (
          <>
            <TraceCheckpointDetail node={node} sessionId={sessionId} restoreDisabled={restoreDisabled} onRestored={onRestored} t={t} />
            <TraceChangeHistory sessionId={sessionId} nodeId={node.id} />
          </>
        ) : null}
        {childNodes.length > 0 ? (
          <section className="trace-detail__section">
            <h4><Clock3 size={13} /> {t("trace.node.children")}</h4>
            <div className="trace-detail__children">
              {childNodes.map((child) => (
                <button key={child.id} onClick={() => onSelectNode(child.id)} type="button">
                  {child.displayTitle}
                </button>
              ))}
            </div>
          </section>
        ) : null}
        <dl className="trace-detail__technical">
          <div>
            <dt>{t("trace.technical.nodeId")}</dt>
            <dd><code>{node.id}</code></dd>
          </div>
          <div>
            <dt>{t("trace.technical.type")}</dt>
            <dd><code>{getNodeKind(node)}</code></dd>
          </div>
          <div>
            <dt>{t("trace.technical.status")}</dt>
            <dd><code>{node.status}</code></dd>
          </div>
          {node.agent ? (
            <div>
              <dt>{t("trace.technical.agent")}</dt>
              <dd><code>{node.agent}</code></dd>
            </div>
          ) : null}
          <div>
            <dt>{t("trace.node.created")}</dt>
            <dd>{formatTime(node.timestamp?.createdAt || node.createdAt)}</dd>
          </div>
          {node.toolCalls.length > 0 ? (
            <div>
              <dt>{t("trace.technical.tools")}</dt>
              <dd><code>{node.toolCalls.join(", ")}</code></dd>
            </div>
          ) : null}
          {node.parentIds.length > 0 ? (
            <div>
              <dt>{t("trace.technical.parents")}</dt>
              <dd><code>{node.parentIds.join(", ")}</code></dd>
            </div>
          ) : null}
          {artifacts.length > 0 ? (
            <div>
              <dt>{t("trace.technical.artifacts")}</dt>
              <dd><code>{artifacts.map((artifact) => artifact.path).join(", ")}</code></dd>
            </div>
          ) : null}
          {toolCallDetails.length > 0 ? (
            <div>
              <dt>{t("trace.technical.calls")}</dt>
              <dd>
                <div className="trace-technical-calls">
                  {toolCallDetails.map((call, index) => (
                    <details key={call.id ?? `${call.name ?? "call"}-${index}`}>
                      <summary>
                        <code>{call.name ?? "tool"}</code>
                        {call.durationMs !== undefined ? <small>{formatDuration(call.durationMs)}</small> : null}
                        {call.isError ? <span>{t("trace.status.failed")}</span> : null}
                      </summary>
                      {call.args !== undefined ? (
                        <div>
                          <small>{t("trace.technical.args")}</small>
                          <pre>{formatPayloadWithImageOmission(call.args, t("chat.imageOmitted"))}</pre>
                        </div>
                      ) : null}
                      {call.result !== undefined ? (
                        <div>
                          <small>{t("trace.technical.result")}</small>
                          <pre>{formatPayloadWithImageOmission(call.result, t("chat.imageOmitted"))}</pre>
                        </div>
                      ) : null}
                    </details>
                  ))}
                </div>
              </dd>
            </div>
          ) : null}
        </dl>
      </DetailsSection>
    </>
  );
}
