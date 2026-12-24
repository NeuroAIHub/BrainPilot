import { describe, expect, it } from "vitest";
import { normalizeSessionState, normalizeWebSocketEvent } from "../contracts/backend";
import { olderProgress, parseProgress } from "../contracts/researchProgress";
import { normalizeTaskRecord } from "../contexts/SessionContext";

const review = { target: "reply", state: "reviewed", version: "f".repeat(64),
  scopes: [{ scope: "methods", state: "pass" }] };
const current = { workId: "a".repeat(32), revision: 1, sequence: 4, contributors: [], review };

describe("live research progress", () => {
  it("accepts a normalized wire snapshot, not an audit verdict in a chat reply", () => {
    expect(normalizeSessionState({ research_progress: current }).researchProgress?.review?.state).toBe("reviewed");
    expect(normalizeSessionState({ review, agents: [{ task: "Verdict: PASS" }] }).researchProgress).toBeUndefined();
  });
  it.each([null, { ...current, workId: "" }, { ...current, revision: 0 },
    { ...current, contributors: false }, { ...current, sequence: "4" }])("omits unsupported snapshots %o", x => {
    expect(parseProgress(x)).toBeUndefined();
  });
  it.each([[], [{scope:"sources",state:"blocked"}], [{scope:"fake",state:"pass"}],
    [{scope:"methods",state:"pass"},{scope:"methods",state:"blocked"}]])("fails closed on incomplete or contradictory checks %o", (...scopes) => {
    expect(parseProgress({...current, review:{ ...review, scopes }})?.review?.state).not.toBe("reviewed");
  });
  it("invalidates stale scopes and hides placeholder versions", () => {
    const changed = parseProgress({...current, review:{ ...review, state: "changed" }});
    expect(changed?.review?.scopes[0].state).toBe("pending");
    const blank = parseProgress({...current, review:{ ...review, version:"0".repeat(64) }});
    expect(blank?.review?.versionKnown).toBe(false);
    expect(blank?.review?.state).not.toBe("reviewed");
  });
  it("does not present an earlier deliverable, even if it has a different work ID", () => {
    const baseline = parseProgress(current)!;
    expect(olderProgress({ ...baseline, workId: "b".repeat(32), sequence: 2 },baseline)).toBe(true);
    expect(olderProgress({ ...baseline, revision: 1, sequence: 9 },{ ...baseline,revision: 2 })).toBe(true);
    expect(olderProgress({ ...baseline, workId: "c".repeat(32), sequence: 5 },baseline)).toBe(false);
  });
  it("suppresses private review traffic while retaining ordinary historical audits", () => {
    const reviewer = "bp-review-abc123";
    expect(normalizeWebSocketEvent({type:"TEXT_MESSAGE_CHUNK",agent_name:reviewer,delta:"private"}).type).toBe("PING");
    expect(normalizeTaskRecord({id:"a",assigned_to:reviewer})).toBeUndefined();
    expect(normalizeTaskRecord({id:"a",assigned_to:"auditor",reply:'{"scope":"data"}'})).toBeUndefined();
    expect(normalizeTaskRecord({id:"a",assigned_to:"auditor",reply:"Verdict: PASS"})).toMatchObject({id:"a"});
    expect(parseProgress({...current,contributors:[{role:reviewer,state:"working"}]})?.contributors[0].role).toBe("expert");
  });
});
