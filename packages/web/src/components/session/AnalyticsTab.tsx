/* --------------------------------------------------------------------------
 * AnalyticsTab — session-level statistics for research users. Shows which
 * assistants are working, what they've delivered, with horizontal bar charts
 * for token usage. Diagnostics (load/heatmap) in a collapsed section.
 * ------------------------------------------------------------------------ */
import { useMemo } from "react";
import { ChevronDown, Inbox } from "lucide-react";
import { AgentStatus, ChatMessage, TokenUsage } from "../../contracts/backend";
import { AgentEdge, getAgentAccentVar } from "./agentNetworkShared";
import {
  computeAgentLoad,
  computeLifecycleHeatmap,
  estimateTokens,
} from "./agentAnalytics";
import { useSessions } from "../../contexts/SessionContext";
import { useT } from "../../i18n/useT";
import { workspaceAgentName } from "../chat/agentName";
import "./agentAnalytics.css";

interface AnalyticsTabProps {
  agents: AgentStatus[];
  messages: ChatMessage[];
  edges: AgentEdge[];
  now: number;
}

/** Compact number formatting for token counts (1.2k, 3.4M). */
function fmtTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

export function AnalyticsTab({ agents, messages, edges, now }: AnalyticsTabProps) {
  const t = useT();
  const { tokenUsage } = useSessions();
  const load = useMemo(() => computeAgentLoad(edges), [edges]);
  const lengthRows = useMemo(() => estimateTokens(messages), [messages]);
  const heatmap = useMemo(
    () => computeLifecycleHeatmap(messages, agents.map((a) => a.name), now),
    [messages, agents, now],
  );

  // Per-agent real-usage rows, sorted by total desc. Empty when no provider
  // usage has been reported yet (e.g. a freshly restored session pre-turn).
  const usageRows = useMemo(() => {
    if (!tokenUsage) return [] as Array<{ name: string } & TokenUsage>;
    return Object.entries(tokenUsage.byAgent)
      .map(([name, u]) => ({ name, ...u }))
      .sort((a, b) => b.total - a.total);
  }, [tokenUsage]);

  const totalMessages = edges.reduce((s, e) => s + e.messages.length, 0);
  const hasTokenData = tokenUsage && tokenUsage.total.total > 0;

  if (totalMessages === 0 && !hasTokenData) {
    return (
      <div className="agent-analytics__empty">
        <Inbox size={20} />
        <p>{t("analytics.empty")}</p>
      </div>
    );
  }

  return (
    <div className="agent-analytics">
      {tokenUsage && tokenUsage.total.total > 0 ? (
        <section className="agent-analytics__chart">
          <h4 className="agent-analytics__chart-title">{t("analytics.chart.tokens")}</h4>
          <div className="agent-analytics__token-total">
            {fmtTokens(tokenUsage.total.total)}
            <span className="agent-analytics__token-total-label">{t("analytics.tokens.total")}</span>
          </div>
          <TokenBarChart rows={usageRows} t={t} />
        </section>
      ) : null}

      <details className="agent-analytics__diagnostics">
        <summary className="agent-analytics__diagnostics-summary">
          <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
          <span>{t("analytics.diagnostics.title")}</span>
        </summary>
        <div className="agent-analytics__diagnostics-content">
          <section className="agent-analytics__chart">
            <h4 className="agent-analytics__chart-title" title={t("analytics.diagnostics.loadHint")}>{t("analytics.chart.load")}</h4>
            <LoadBarChart rows={load} t={t} />
          </section>

          {heatmap.agents.length > 0 ? (
            <section className="agent-analytics__chart">
              <h4 className="agent-analytics__chart-title" title={t("analytics.diagnostics.heatmapHint")}>{t("analytics.chart.heatmap")}</h4>
              <HeatmapGrid heatmap={heatmap} t={t} />
            </section>
          ) : null}
        </div>
      </details>
    </div>
  );
}

/* --------------------------------------------------------------------------
 * Hand-rolled SVG primitives
 * ------------------------------------------------------------------------ */

function TokenBarChart({ rows, t }: { rows: Array<{ name: string } & TokenUsage>; t: (key: string) => string }) {
  if (rows.length === 0) return null;
  const max = Math.max(1, ...rows.map((r) => Math.max(r.input, r.output)));

  return (
    <div className="agent-analytics__token-chart">
      <div className="agent-analytics__legend agent-analytics__legend--top">
        <span className="agent-analytics__legend-item">
          <span className="agent-analytics__legend-swatch agent-analytics__legend-swatch--input" />
          {t("analytics.tokens.input")}
        </span>
        <span className="agent-analytics__legend-item">
          <span className="agent-analytics__legend-swatch agent-analytics__legend-swatch--output" />
          {t("analytics.tokens.output")}
        </span>
      </div>
      <div
        className="agent-analytics__token-bars"
        role="img"
        aria-label={`${t("analytics.aria.tokens")} — ${rows.map((r) => `${workspaceAgentName(r.name, t)}: ${t("analytics.tokens.input")} ${r.input}, ${t("analytics.tokens.output")} ${r.output}`).join("; ")}`}
      >
        {rows.map((r) => {
          const displayName = workspaceAgentName(r.name, t);
          const inputPct = max > 0 ? (r.input / max) * 100 : 0;
          const outputPct = max > 0 ? (r.output / max) * 100 : 0;
          return (
            <div key={r.name} className="agent-analytics__token-bar-row">
              <div className="agent-analytics__token-bar-name">{displayName}</div>
              <div className="agent-analytics__token-bar-tracks">
                <div className="agent-analytics__token-bar-track">
                  <div
                    className="agent-analytics__token-bar-fill agent-analytics__token-bar-fill--input"
                    style={{ width: `${inputPct}%` }}
                  />
                  <div className="agent-analytics__token-bar-value">{fmtTokens(r.input)}</div>
                </div>
                <div className="agent-analytics__token-bar-track">
                  <div
                    className="agent-analytics__token-bar-fill agent-analytics__token-bar-fill--output"
                    style={{ width: `${outputPct}%` }}
                  />
                  <div className="agent-analytics__token-bar-value">{fmtTokens(r.output)}</div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LoadBarChart({ rows, t }: { rows: { name: string; total: number }[]; t: (key: string) => string }) {
  if (rows.length === 0) return <p className="agent-analytics__hint">{t("analytics.diagnostics.noLoad")}</p>;
  const max = Math.max(1, ...rows.map((r) => r.total));
  const rowH = 22;
  const labelW = 120;
  const w = 380;
  const barMax = w - labelW - 36;
  const h = rows.length * rowH + 4;
  return (
    <svg className="agent-analytics__svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={t("analytics.aria.load")}>
      {rows.map((r, i) => {
        const y = i * rowH + 4;
        const bw = (r.total / max) * barMax;
        const displayName = workspaceAgentName(r.name, t);
        return (
          <g key={r.name}>
            <text x={0} y={y + 11} className="agent-analytics__bar-label">
              {displayName}
            </text>
            <rect
              x={labelW}
              y={y + 2}
              width={Math.max(2, bw)}
              height={rowH - 8}
              rx={2}
              fill={getAgentAccentVar(r.name)}
              opacity={0.85}
            />
            <text x={labelW + bw + 6} y={y + 11} className="agent-analytics__bar-value">
              {r.total}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function HeatmapGrid({
  heatmap,
  t,
}: {
  heatmap: { agents: string[]; buckets: number; counts: number[][]; max: number };
  t: (key: string) => string;
}) {
  const cell = 14;
  const gap = 2;
  const labelW = 120;
  const w = labelW + heatmap.buckets * (cell + gap);
  const h = heatmap.agents.length * (cell + gap) + 2;
  return (
    <svg className="agent-analytics__svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={t("analytics.aria.heatmap")}>
      {heatmap.agents.map((name, ai) => {
        const displayName = workspaceAgentName(name, t);
        return (
          <g key={name}>
            <text x={0} y={ai * (cell + gap) + cell - 2} className="agent-analytics__bar-label">
              {displayName}
            </text>
            {heatmap.counts[ai].map((count, bi) => {
              const intensity = heatmap.max > 0 ? count / heatmap.max : 0;
              return (
                <rect
                  key={bi}
                  x={labelW + bi * (cell + gap)}
                  y={ai * (cell + gap)}
                  width={cell}
                  height={cell}
                  rx={2}
                  fill={
                    count === 0
                      ? "var(--color-surface-soft)"
                      : `color-mix(in srgb, var(--color-info) ${Math.round(15 + intensity * 75)}%, transparent)`
                  }
                >
                  <title>{`${displayName} · ${t("analytics.diagnostics.bucket")} ${bi + 1}: ${count} ${t("analytics.diagnostics.messages")}`}</title>
                </rect>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}
