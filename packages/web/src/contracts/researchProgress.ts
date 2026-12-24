const roles = ["principal", "engineer", "writer", "librarian", "experimentalist", "auditor", "expert"] as const;
const actions = ["working", "returned", "partial", "blocked", "cancelled"] as const;
const stages = ["draft", "checking", "reviewed", "revise", "blocked", "changed"] as const;
const scopes = ["data", "methods", "sources"] as const;
const results = ["pending", "pass", "revise", "blocked"] as const;

export type ContributorRole = typeof roles[number];
type Contributor = { role: ContributorRole; state: typeof actions[number] };
type ReviewScope = { scope: typeof scopes[number]; state: typeof results[number] };
type Review = {
  version: string;
  versionKnown: boolean;
  producer?: ContributorRole;
  target: "reply" | "file";
  state: typeof stages[number];
  scopes: ReviewScope[];
};
export interface ResearchProgress {
  workId: string;
  revision: number;
  sequence: number;
  runId?: string;
  contributors: Contributor[];
  review?: Review;
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
function member<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some(x => x === value);
}
const role = (raw: unknown) => member(roles, raw) ? raw : "expert";

function parseReview(raw: unknown): Review | undefined {
  if (!record(raw) || !member(stages, raw.state) || !Array.isArray(raw.scopes) ||
      (raw.target !== "reply" && raw.target !== "file") ||
      typeof raw.version !== "string" || !/^[a-f0-9]{64}$/.test(raw.version)) return;
  const checks: ReviewScope[] = [];
  for (const row of raw.scopes) {
    // Never discard a failed or unrecognized check to make a set pass.
    if (!record(row) || !member(scopes, row.scope) || !member(results, row.state) ||
        checks.some(x => x.scope === row.scope)) return;
    checks.push({ scope: row.scope, state: row.state });
  }
  const versionKnown = !/^0+$/.test(raw.version);
  const passed = versionKnown && checks.length > 0 && checks.every(x => x.state === "pass");
  const state = raw.state === "reviewed" && !passed ? "draft" : raw.state;
  return {
    version: raw.version,
    versionKnown,
    target: raw.target,
    state,
    scopes: state === "changed" ? checks.map(x => ({ ...x, state: "pending" })) : checks,
    ...(typeof raw.producer === "string" ? { producer: role(raw.producer) } : {}),
  };
}

// Only the live session snapshot can supply these facts. Tool output, task
// replies and old audit reports are deliberately outside this parser.
export function parseProgress(raw: unknown): ResearchProgress | undefined {
  if (!record(raw) || typeof raw.workId !== "string" || !/^[a-f0-9]{32}$/.test(raw.workId)
      || !count(raw.revision) || !raw.revision || !count(raw.sequence) || !Array.isArray(raw.contributors)) return;
  const contributors: Contributor[] = [];
  for (const item of raw.contributors) {
    if (!record(item) || typeof item.role !== "string" || !member(actions, item.state)) continue;
    contributors.push({ role: role(item.role), state: item.state });
  }
  return {
    workId: raw.workId, revision: raw.revision, sequence: raw.sequence, contributors,
    ...(typeof raw.runId === "string" && raw.runId ? { runId: raw.runId } : {}),
    review: parseReview(raw.review),
  };
}

export function olderProgress(next: ResearchProgress, last?: ResearchProgress): boolean {
  if (!last) return false;
  return next.sequence < last.sequence ||
    (next.workId === last.workId && next.revision < last.revision) ||
    (next.sequence === last.sequence && (next.workId !== last.workId || next.revision !== last.revision ||
      next.review?.version !== last.review?.version || next.review?.state !== last.review?.state));
}

export const internalReviewer = (value: unknown): boolean =>
  typeof value === "string" && /^bp-review-/i.test(value.trim());
