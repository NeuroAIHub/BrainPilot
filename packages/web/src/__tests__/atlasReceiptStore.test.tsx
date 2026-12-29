import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftStore, DraftStore, DRAFT_STORAGE_KEY } from "../contexts/draftStore";
import { composeCitations, splitCitations, type AtlasCitation } from "../components/chat/atlasCitationState";
import { composeDraftPayload, splitDraftPayload, workspaceReferenceStore } from "../components/chat/workspaceReferences";
import { AttachmentStore, attachmentStore } from "../components/chat/attachmentScopes";
import { recoverFailedSubmission } from "../components/chat/composerRecovery";
import { useCitationReceipt } from "../components/chat/useCitationReceipt";
import type { CitationTarget } from "../components/chat/useCitationReceipt";

const question = "这个位置在哪个网络？";
const scope = "atlas-proof";
const card: AtlasCitation = Object.freeze({
  text: "公开脑图｜工作记忆负荷 · NeuroVault 50291\nT 值 ≈ -20.271724\n躯体运动网络 · 分区 12",
  title: "UI title", detail: "UI detail", image: "data:image/png;base64,TEST_ONLY",
});
const plain = question + "\n\n" + card.text;

describe("draft store rollback and recovery", () => {
  it("persists only ordinary text under the existing key, never an image or a second question", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
    const drafts = new DraftStore(storage);
    drafts.setWithCitations(scope, plain, [card]);
    expect([...values.entries()]).toEqual([[DRAFT_STORAGE_KEY, JSON.stringify({ [scope]: plain })]]);
    expect(drafts.getCitations(scope)[0]).toBe(card);
    expect(drafts.getCitations("second")).toHaveLength(0);
    const reopened = new DraftStore(storage);
    expect(reopened.get(scope)).toBe(plain);
    expect(reopened.getCitations(scope)).toHaveLength(0);
    expect(splitCitations(reopened.get(scope), reopened.getCitations(scope)).text).toBe(plain);
  });

  it("notifies when only presentation changes and unmarks an unrelated same-text write", () => {
    const drafts = new DraftStore(null);
    const changed = vi.fn();
    drafts.subscribe(scope, changed);
    drafts.setWithCitations(scope, plain, [card]);
    drafts.set(scope, plain);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(drafts.getCitations(scope)).toHaveLength(0);
    drafts.setWithCitations(scope, plain, [card]);
    drafts.revealCitations();
    expect(drafts.get(scope)).toBe(plain);
    expect(drafts.getCitations(scope)).toHaveLength(0);
    drafts.setWithCitations(scope, plain, [card]);
    drafts.delete(scope);
    expect(drafts.get(scope)).toBe("");
    expect(drafts.getCitations(scope)).toHaveLength(0);
  });

  it.each([scope, "created-session"])("recovers complete text once, into %s", resultSessionId => {
    const drafts = new DraftStore(null);
    const attachments = new AttachmentStore(null);
    drafts.setWithCitations(scope, plain, [card]);
    const content = drafts.get(scope).trim();
    drafts.set(scope, "");
    expect(drafts.getCitations(scope)).toHaveLength(0);
    const retry = { submittedScopeId: scope, resultSessionId, content, attachmentNames: ["synthetic.tsv"], drafts, attachments };
    recoverFailedSubmission(retry);
    recoverFailedSubmission(retry);
    expect(drafts.get(resultSessionId)).toBe(plain);
    expect(attachments.get(resultSessionId)).toEqual(["synthetic.tsv"]);
    if (scope !== resultSessionId) expect(drafts.get(scope)).toBe("");
    drafts.set(resultSessionId, "后来输入的文字");
    recoverFailedSubmission(retry);
    expect(drafts.get(resultSessionId)).toBe("后来输入的文字");
  });
});

describe("one explicit confirmation on a live draft", () => {
  const input = { value: question, disabled: false, readOnly: false, selectionStart: 0, selectionEnd: 0 };
  const slot = { isConnected: true } as HTMLElement;
  const closed = vi.fn();
  let createReview: ReturnType<typeof useCitationReceipt>;
  let target: CitationTarget;
  let renderer: ReactTestRenderer;
  function Bind({ value }: { value: CitationTarget }) {
    createReview = useCitationReceipt(value, closed);
    return null;
  }
  beforeEach(() => {
    vi.stubGlobal("document", { getElementById: () => input });
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    input.value = question;
    input.disabled = false;
    input.readOnly = false;
    target = { scope, slot, blocked: false };
    draftStore.set(scope, question);
    act(() => { renderer = create(<Bind value={target}/>); });
  });
  afterEach(() => {
    act(() => renderer.unmount());
    draftStore.delete(scope);
    draftStore.delete("other");
    attachmentStore.delete(scope);
    vi.unstubAllGlobals();
    closed.mockReset();
  });

  it("does nothing on preview or dismissal, rejects altered text, and consumes a confirmation only once", () => {
    createReview(card.text, card);
    expect(draftStore.get(scope)).toBe(question);
    expect(draftStore.getCitations(scope)).toHaveLength(0);
    expect(createReview("unrelated preview", card)).toBeNull();
    const ticket = createReview(card.text, card)!;
    expect(ticket.apply()).toBe(true);
    expect(ticket.apply()).toBe(false);
    expect(createReview(card.text, { ...card })).toBeNull();
    expect(draftStore.get(scope)).toBe(plain);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it.each(["blocked", "session", "attachment", "body", "textarea", "readonly", "offline", "file"])(
    "rejects the pending action after a change in %s", reason => {
      const ticket = createReview(card.text, card)!;
      if (reason === "blocked" || reason === "session") {
        const next = reason === "blocked" ? { ...target, blocked: true } : { ...target, scope: "other" };
        act(() => renderer.update(<Bind value={next}/>));
      }
      if (reason === "attachment") attachmentStore.add(scope, "test.tsv");
      if (reason === "body") draftStore.set(scope, "新问题");
      if (reason === "textarea") input.value = "另一次编辑";
      if (reason === "readonly") input.readOnly = true;
      if (reason === "offline") vi.stubGlobal("navigator", { onLine: false });
      if (reason === "file") workspaceReferenceStore.add(scope, "/workspace/test.tsv");
      const expected = draftStore.get(scope);
      expect(ticket.apply()).toBe(false);
      expect(draftStore.get(scope)).toBe(expected);
      expect(draftStore.get("other")).toBe("");
      expect(draftStore.getCitations(scope)).toHaveLength(0);
      expect(closed).not.toHaveBeenCalled();
    },
  );
});
