import { expect, it } from "vitest";
import { deliveryVerdictFormat } from "../review-evidence.js";

const version = "a".repeat(64);
const answer = { scope: "data", version, evidence: ["A: 12", "B: 7 "], unchecked: [] };
const submit = (text: string, previous?: string) => deliveryVerdictFormat(text, "data", version, previous);
const check = (fields: object, previous?: string) => submit(JSON.stringify({ ...answer, ...fields }), previous);

it("permits a single missing or empty verdict on the same unambiguous evidence only", () => {
  const missing = check({});
  if (typeof missing !== "object") throw Error("Correction should be available");
  const { binding } = missing;
  expect(binding).toMatch(/^[a-f0-9]{64}$/);
  expect(check({ verdict: "" })).toEqual(missing);
  for (const verdict of ["BLOCK", "REVISE", "PASS"]) {
    expect(check({ verdict }, binding)).toBe("record");
  }
  expect(check({}, binding)).toBe("blocked");
  expect(check({ verdict: "" }, binding)).toBe("blocked");
  for (const change of [
    { version: "other" }, { scope: "methods" }, { evidence: ["B: 7 ", "A: 12"] },
    { evidence: ["A: 12", "B: 7"] }, { evidence: ["A: 12"] }, { unchecked: ["figure"] },
  ]) {
    expect(check({ ...change, verdict: "PASS" }, binding)).toBe("blocked");
  }
});

it("leaves substantive decisions to the existing review checks without requesting a different verdict", () => {
  for (const verdict of ["BLOCK", "REVISE", "PASS"]) {
    expect(check({ verdict, evidence: [], unchecked: ["insufficient observations"] })).toBe("record");
  }
});

it("rejects ambiguous, noncurrent, double-encoded and duplicate submissions without offering a correction", () => {
  for (const fields of [
    { scope: "methods" }, { version: "stale" }, { scope: "methods", verdict: "PASS" },
    { verdict: "无法确定" }, { verdict: false }, { verdict: null }, { verdict: " PASS " },
    { evidence: [] }, { evidence: [""] }, { evidence: ["REVISE"] }, { evidence: ["verdict: BLOCK"] },
    { unchecked: ["missing"] }, { extra: "value" }, { evidence: ["x".repeat(1001)] },
  ]) expect(check(fields)).toBe("blocked");

  const missing = JSON.stringify(answer);
  const valid = JSON.stringify({ ...answer, verdict: "PASS" });
  for (const text of [
    missing.replace("{", '{"scope":"data",'), valid.replace("{", '{"verdict":"BLOCK",'),
    valid.replace("{", '{"ver\\u0064ict":"REVISE",'), JSON.stringify(missing), JSON.stringify(valid),
    missing.replace(JSON.stringify(answer.evidence), "[".repeat(7700) + "]".repeat(7700)),
    valid + valid, "not-json", "BLOCK", "[]", "null", " ".repeat(16 * 1024) + missing,
  ]) expect(submit(text)).toBe("blocked");
});
