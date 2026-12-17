import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TraceGraph, TraceNode } from "../contracts/backend";
import { TraceNodeDetail } from "../components/session/TraceNodeDetail";

const t = (key: string) => key;

const a: TraceNode = {
  id: "a", title: "Collect", type: "task", status: "completed", parents: [], artifacts: [], parentIds: [], childIds: ["b"], toolCalls: [],
};
const b: TraceNode = {
  id: "b", title: "Analyze", type: "task", status: "pending", parents: [], artifacts: [], parentIds: [], childIds: [], toolCalls: [], primaryEpisodeId: "ep", episodeTags: ["review"],
  confidence: "high", reviewConclusion: "approved", reviewReason: "Checked", reason: "Evidence", context: "Study",
};

const graph: TraceGraph = {
  schemaVersion: "2.0",
  revision: 3,
  meta: { sessionId: "s" },
  nodes: [a, b],
  dependencies: [
    { id: "official", prerequisiteId: "a", dependentId: "b", origin: "host", confidence: "high", state: "active", evidence: [] },
    { id: "candidate", prerequisiteId: "a", dependentId: "b", origin: "trace", confidence: "low", state: "proposed", evidence: [{ source: "trace", kind: "trace_inference" }] },
  ],
  episodes: [{ id: "ep", title: "Evidence review" }],
  artifacts: [{ id: "artifact", producerNodeId: "a", path: "evidence.csv", kind: "data", exists: "present", verificationStatus: "reserved" }],
};

describe("TraceNodeDetail V2 sections", () => {
  it("opens user artifacts through the provided handler and excludes recovery checkpoints", () => {
    const node = { ...a, artifacts: [{ path: "/data/evidence.csv", type: "data" }, { path: "checkpoint:internal", type: "checkpoint" }] };
    const html = renderToStaticMarkup(<TraceNodeDetail node={node} onSelectNode={() => {}} onSelectArtifact={() => {}} t={(key, vars) => key === "trace.node.artifacts" ? `${vars?.count} artifacts` : key} />);
    expect(html).toContain("trace-artifact-row");
    expect(html).not.toContain('title="/data/evidence.csv"');
    expect(html).toContain("1 artifacts");
    expect(html).not.toContain("checkpoint:internal");
    const technical = html.slice(html.indexOf("trace.details.technical"));
    expect(technical).toContain("/data/evidence.csv");
  });
  it("separates official/candidate/episode data and exposes decisions", () => {
    const html = renderToStaticMarkup(
      <TraceNodeDetail
        node={b}
        nodes={[a, b]}
        graph={graph}
        onSelectNode={() => {}}
        onDependencyDecision={() => {}}
        t={t}
      />,
    );
    expect(html).toContain("trace.node.dependencies");
    expect(html).toContain("trace.node.candidateDependencies");
    expect(html).toContain("trace.node.episodeTitle");
    expect(html).toContain("Evidence review");
    expect(html).toContain("trace.node.acceptDependency");
    expect(html).toContain("trace.node.rejectDependency");
    expect(html).toContain("trace.node.reviewTitle");
    expect(html).toContain("trace.node.reasonTitle");
    expect(html).toContain("trace.node.contextTitle");
    expect(html).toContain("trace.review.approved");
    expect(html).toContain("trace.confidence.low");
    expect(html).not.toContain(">Accept<");
    expect(html).not.toContain(">Reject<");
    expect(html).not.toContain(">approved<");
  });

  it("localizes the system start node instead of exposing host implementation text", () => {
    const root: TraceNode = {
      id: "root",
      title: "Session Start",
      type: "session_start",
      status: "completed",
      agent: "host",
      description: "Initial context and structural root for this session.",
      confidenceReason: "Created deterministically by the Host for this session.",
      reviewReason: "System structural node; no scientific review required.",
      parents: [],
      artifacts: [],
      parentIds: [],
      childIds: [],
      toolCalls: [],
    };
    const html = renderToStaticMarkup(
      <TraceNodeDetail node={root} nodes={[root]} onSelectNode={() => {}} t={t} />,
    );
    expect(html).toContain("trace.sessionStart.title");
    expect(html).toContain("trace.sessionStart.summary");
    expect(html).toContain("trace.sessionStart.confidenceReason");
    expect(html).toContain("trace.sessionStart.reviewReason");
    expect(html).toContain("trace.origin.system");
    expect(html).not.toContain("Session Start");
    expect(html).not.toContain("Initial context and structural root");
    const visible = html.slice(0, html.indexOf("trace.details.technical"));
    expect(visible).not.toContain(">host<");
    expect(html.slice(html.indexOf("trace.details.technical"))).toContain("host");
  });
});


describe("Trace detail hierarchy", () => {
  it.each(["uncertain", "rejected"] as const)("shows %s and the pending decision before technical details", (outcome) => {
    const node = { ...b, reviewConclusion: outcome, reviewReason: "Check the pairing" };
    const html = renderToStaticMarkup(
      <TraceNodeDetail node={node} nodes={[a, node]} graph={graph}
        onSelectNode={() => {}} onDependencyDecision={() => {}} t={t} />,
    );
    const split = html.indexOf("<details");
    expect(split).toBeGreaterThan(0);
    const visible = html.slice(0, split);
    expect(visible).toContain(`trace.review.${outcome}`);
    expect(visible).toContain("Check the pairing");
    expect(visible).toContain("trace.node.acceptDependency");
    expect(visible).toContain("trace.node.rejectDependency");
    expect(html.slice(split)).toContain("trace.details.technical");
  });

  it("keeps errors, artifacts, reviews and pending decisions above optional detail groups", () => {
    const node = { ...b, errorMessage: "A useful error", artifacts: [{ path: "/data/result.csv", type: "data" }] };
    const html = renderToStaticMarkup(<TraceNodeDetail node={node} nodes={[a, node]} graph={graph} onSelectNode={() => {}} onSelectArtifact={() => {}} onDependencyDecision={() => {}} t={t} />);
    const primary = html.slice(0, html.indexOf("<details"));
    for (const text of ["A useful error", "result.csv", "Checked", "trace.node.acceptDependency", "trace.node.rejectDependency"]) expect(primary).toContain(text);
    expect(primary).not.toContain("trace.node.contextTitle");
    expect(html).toContain("Study");
    expect(html).toContain("Evidence review");
    expect(html).not.toMatch(/<details[^>]*\sopen/);
  });
  it("omits unavailable assessments and empty disclosures on a sparse node", () => {
    const html = renderToStaticMarkup(<TraceNodeDetail node={a} onSelectNode={() => {}} t={t} />);
    expect(html).not.toContain("trace.node.unassessed");
    const unset = renderToStaticMarkup(
      <TraceNodeDetail node={{ ...a, reviewConclusion: "unreviewed" }} onSelectNode={() => {}} t={t} />,
    );
    expect(unset).not.toContain("unreviewed");
    expect(unset).not.toContain("trace.node.reviewTitle");
    expect(html).not.toContain("trace.details.reasoning");
    expect(html).not.toContain("trace.details.execution");
    expect(html).not.toContain("trace.details.recovery");
  });
});
