import { describe, expect, it } from "vitest";
import {
  addCitation, composeCitations, editCitation, removeCitation, splitCitations, type AtlasCitation,
} from "../components/chat/atlasCitationState";
import { composeDraftPayload, splitDraftPayload } from "../components/chat/workspaceReferences";
import { draftCitation } from "../components/shell/public-atlas/records";
import { catalog } from "../components/shell/public-atlas/catalog";

const question = "工作记忆负荷增加时，哪些位置变化了？这个位置在哪个网络？";
const point = "fsaverage5 · 左半球顶点 7295（从 0 起） · T 值 ≈ -20.271724（表面近似值）\n" +
  "躯体运动网络 · 分区 12 · 7Networks_LH_SomMot_3 · Schaefer 2018 · DOI 10.1093/cercor/bhx179（功能参照，不代表激活）";
const image = "data:image/png;base64,TEST_ONLY";
function card(id: string, label = "", zh = true): AtlasCitation {
  const record = catalog.maps.find(m => m.id === id)!;
  return Object.freeze({
    text: draftCitation(record, label, zh),
    title: "Private UI label", detail: "UI summary", image,
  });
}
const first = card("50291", point);
const second = card("65133", "ALE 值 0");
const third = card("787866", "", false);
const cards = Object.freeze([first, second, third]);
const refs = [{ path: "/workspace/abc 你好.tsv", displayName: "abc 你好.tsv" }];

describe("Confirmed public-map citations in ordinary drafts", () => {
  it.each(["", " ", "\n\n", "\t" + question + "  \n", "A\r\nB\n\n\n", "👩🏽‍🔬e\u0301", "手写 \u0060/workspace/abc 你好.tsv\u0060"])(
    "round trips the exact question %j, keeping the file reference last", original => {
      const added = addCitation(original, [], first)!;
      const full = composeCitations(added.text, added.cards);
      const ordinary = (original ? original + "\n\n" : "") + first.text;
      expect(full).toBe(ordinary);
      expect(full).not.toContain(image);
      expect(full).not.toContain(first.detail);
      expect(full).not.toContain(first.title);
      const raw = composeDraftPayload(full, refs);
      expect(raw.startsWith(ordinary + "\n")).toBe(true);
      const { body, matched } = splitDraftPayload(raw, refs);
      expect(matched).toBe(true);
      expect(splitCitations(body, added.cards)).toEqual({ text: original, cards: [first], matched: true });
      const removed = removeCitation(body, added.cards, first)!;
      expect(composeDraftPayload(composeCitations(removed.text, removed.cards), refs)).toBe(composeDraftPayload(original, refs));
    },
  );

  it("keeps independent points from the same paper and rejects an exact duplicate", () => {
    const body = composeCitations(question, [first]);
    expect(addCitation(body, [first], { ...first, image: undefined })).toBeNull();
    const newPoint = card("50291", "左半球顶点 1591 · T 值 · 这里没有可用读数");
    const next = addCitation(body, [first], newPoint)!;
    expect(composeCitations(next.text, next.cards)).toBe(body + "\n\n" + newPoint.text);
    expect(next.cards[0]).toBe(first);
    expect(next.cards[1]).toBe(newPoint);
  });

  it("can remove each card independently without deleting user text pasted later", () => {
    const typed = first.text + "\n\n" + question + "\n";
    const raw = composeCitations(typed, cards);
    for (const chosen of cards) {
      const result = removeCitation(raw, cards, chosen)!;
      expect(result.text).toBe(typed);
      expect(result.cards).toEqual(cards.filter(c => c !== chosen));
      expect(removeCitation(raw, cards, { ...chosen })).toBeNull();
      expect(editCitation(raw, cards, { ...chosen })).toBeNull();
    }
  });

  it("releases only the chosen card as editable text and never rewraps edits", () => {
    const chosen = editCitation(composeCitations(question, cards), cards, second)!;
    expect(chosen.text).toBe(question + "\n\n" + second.text);
    expect(chosen.cards).toEqual([first, third]);
    const edited = chosen.text + " (复查后更正)";
    const full = composeCitations(edited, chosen.cards);
    expect(full).toBe(edited + "\n\n" + first.text + "\n\n" + third.text);
    expect(editCitation(full, chosen.cards, second)).toBeNull();
    expect(addCitation(full, chosen.cards, second)).toBeNull();
    expect(splitCitations(full, []).text).toBe(full);
  });

  it("never folds pasted citations or reclassifies arbitrary matching text as a user confirmation", () => {
    for (const raw of [first.text, question + "\n\n" + first.text, first.text + question]) {
      expect(splitCitations(raw, [])).toEqual({ text: raw, cards: [], matched: true });
      expect(addCitation(raw, [], first)).toBeNull();
    }
    expect(addCitation(question, [], { ...first, text: "  " })).toBeNull();
  });

  it("falls back to full text on changed order, separators, whitespace, incomplete or stale matches", () => {
    const raw = composeCitations(question, cards);
    for (const edited of [
      raw.slice(0, -1), raw + " ", raw.replace("-20.271724", "-20.271725"),
      raw.replace("\n\n", "\n"), composeCitations(question, [third, first, second]),
      "\n\n" + composeCitations("", cards), composeDraftPayload(raw, refs),
    ]) {
      expect(splitCitations(edited, cards)).toEqual({ text: edited, matched: false, cards: [] });
      expect(removeCitation(edited, cards, first)).toBeNull();
      expect(editCitation(edited, cards, first)).toBeNull();
      expect(addCitation(edited, cards, card("3142"))).toBeNull();
    }
    expect(splitCitations(raw, [first, first]).matched).toBe(false);
    expect(splitCitations(raw, [{ ...first, text: "" }]).matched).toBe(false);
  });

  it("keeps real zero, unavailable, conflicting and source-only claims separate", () => {
    expect(first.text).toContain(point);
    expect(second.text).toContain("ALE 值 0");
    expect(third.text).toContain("partial correlations");
    const hcp = card("3190", point);
    expect(hcp.text).not.toContain("7295");
    expect(hcp.text).toContain("仅题录");
    expect(hcp.text).toContain("使用条款");
    const missing = card("50291", "T 值 · 这里没有可用读数");
    expect(missing.text).toContain("没有可用读数");
    expect(missing.text).not.toContain("T 值 0");
  });
});
