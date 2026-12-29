import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalog } from "../components/shell/public-atlas/catalog";
import { draftCitation } from "../components/shell/public-atlas/records";
import { composeCitations, type AtlasCitation } from "../components/chat/atlasCitationState";
import { restoreCard } from "../components/chat/atlasReferenceCard";
import { composeDraftPayload } from "../components/chat/workspaceReferences";

const id = "3f08c91a-eeb4-49db-a2ac-8dd73a828b42";
const identity = ["synthetic-person", "synthetic-sandbox", "synthetic-draft"] as const;
const key = "bp.web.atlasReferences.v1";
const question = "A question that must stay out of the index 🧠";
const map = catalog.maps.find(m => m.id === "50291")!;
const point = "fsaverage5 · 左半球顶点 7295（从 0 起） · T 值 ≈ -20.271724（表面近似值）\n" +
  "躯体运动网络 · 分区 12 · 7Networks_LH_SomMot_3 · Schaefer 2018 · DOI 10.1093/cercor/bhx179（功能参照，不代表激活）";
const card: AtlasCitation = {
  title: map.titleZh, detail: "not authoritative", text: draftCitation(map, point, true),
  image: "data:image/png;base64,thumbnail", source: { id: map.id, vertex: 7295, zh: true },
};
const body = composeCitations(question, [card]);
type Index = typeof import("../components/chat/atlasReferenceIndex");
const state: { storage: Map<string, string>; history: Record<string, unknown> } = {
  storage: new Map(), history: {},
};

let replace = vi.fn();
let index: Index;
let reject = false;

async function start(reload: boolean) {
  vi.resetModules();
  replace = vi.fn((value: Record<string, unknown>) => { state.history = value; });
  const storage = state.storage;
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (reject) throw Error("Storage not available");
        storage.set(k,v);
      },
      removeItem: (k: string) => storage.delete(k),
    },
    history: { get state() { return state.history; }, replaceState: replace },

  });
  vi.spyOn(performance, "getEntriesByType").mockReturnValue(
    [{type: reload ? "reload" : "navigate"} as PerformanceNavigationTiming],
  );
  index = await import("../components/chat/atlasReferenceIndex");
}
beforeEach(async () => {
  state.storage = new Map();
  state.history = { other: { tab: 4, query: "preserve" } };
  reject = false;
  await start(false);
});
afterEach(async () => {
  await index.flushReferences();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("same-tab public citation index", () => {
  it("supports every published record in both languages without storing labels or requesting maps", () => {
    for (const record of catalog.maps) for (const zh of [true, false]) {
      const text = draftCitation(record, "", zh);
      const restored = restoreCard(text, { id: record.id, zh, vertex: null, length: text.length });
      expect(restored?.text, record.id).toBe(text);
      expect(restored?.title).toBe(zh ? record.titleZh : record.title);
      expect(restored?.image).toBeUndefined();
    }
  });

  it("rehydrates the same point and the exact original text, leaving workspace references alone", async () => {
    const refs = [{ path: "/workspace/private.tsv", displayName: "private.tsv" }];
    const raw = composeDraftPayload(body, refs);
    await index.writeDraft(...identity, raw, [card], body);
    expect(replace).toHaveBeenCalledOnce();
    const bytes = state.storage.get(key)!;
    expect(bytes).toBeTruthy();
    for (const value of [...identity, id, question, "private.tsv", card.title, card.detail, card.text, card.image!]) {
      expect(bytes).not.toContain(value);
    }

    expect(replace).toHaveBeenCalledOnce();
    expect(replace.mock.calls[0]).toHaveLength(2);
    expect(state.history.other).toEqual({ tab: 4, query: "preserve" });
    await start(true);
    const [restored] = await index.readDraft(...identity, raw, body);
    expect(restored.text).toBe(card.text);
    expect(restored.detail).toContain("躯体运动网络 · 分区 12");
    expect(restored.detail).toContain("-20.27");
    expect(restored.text).toContain("-20.271724");
    expect(restored.image).toBeUndefined();
    expect(await index.readDraft(...identity, raw + "!", body)).toEqual([]);
    expect(await index.readDraft(...identity, raw, body.replace("7295","7296"))).toEqual([]);
  });

  it("does not trust unmarked matching text or a different owner, workspace, scope or body", async () => {
    expect(await index.readDraft(...identity, body)).toEqual([]);
    await index.writeDraft(...identity,body,[card]);
    expect(await index.readDraft("another",identity[1],identity[2],body)).toEqual([]);
    expect(await index.readDraft(identity[0],"another",identity[2],body)).toEqual([]);
    expect(await index.readDraft(identity[0],identity[1],"another",body)).toEqual([]);
    expect(await index.readDraft(...identity, "typed " + body)).toEqual([]);
    expect(await index.readDraft(...identity, body.replace("-20.27", "-20.28"))).toEqual([]);
    expect(await index.readDraft(...identity, body)).toHaveLength(1);
    index.resetReferences();
    expect(await index.readDraft(...identity,body)).toEqual([]);
    await index.writeDraft("local",identity[1],identity[2],body,[card]);
    expect(state.storage.has(key)).toBe(false);
  });

  it("requires both the stored bytes and the same reload witness",async () => {
    await index.writeDraft(...identity, body, [card]);

    const original = state.storage.get(key)!;
    expect(original).toContain("7295");
    state.storage.set(key,original.replace("7295","7296"));
    await start(true);
    expect(await index.readDraft(...identity,body)).toEqual([]);
    state.storage.set(key,original);
    await start(false);
    expect(await index.readDraft(...identity,body)).toEqual([]);
    state.history = {};
    await start(true);
    expect(await index.readDraft(...identity,body)).toEqual([]);
  });

  it("preserves only exact accepted IDs and ignores future identical questions", async () => {
    const listener = vi.fn();
    const stop = index.subscribeSent(listener);
    await index.writeSent(...identity, id, body, [card]);
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith(...identity,id);
    stop();
    expect(await index.readSent(...identity, crypto.randomUUID(), body)).toEqual([]);
    expect(await index.readSent(...identity, undefined, body)).toEqual([]);
    expect(await index.readSent(...identity, id, body + " ")).toEqual([]);
    expect(await index.readDraft(...identity,body)).toEqual([]);
    const prior = index.readSent(...identity,id,body);
    await index.writeDraft(...identity,body,[card]);
    expect(await prior).toHaveLength(1);

    await start(true);
    expect((await index.readSent(...identity,id,body))[0].text).toBe(card.text);
    expect(await index.readSent(...identity,id,body)).toHaveLength(1);
  });

  it("forgets stale writes and does not resurrect a card after editing or removal",async () => {
    await index.writeDraft(...identity,body,[card]);
    const pending = index.readDraft(...identity,body);
    const revoke = index.forgetDraft(...identity);
    expect(await pending).toEqual([]);
    await revoke;
    expect(await index.readDraft(...identity,body)).toEqual([]);
    void index.writeDraft(...identity,body,[card]);
    void index.forgetDraft(...identity);
    await index.flushReferences();
    expect(await index.readDraft(...identity,body)).toEqual([]);
    void index.writeDraft(...identity,body,[card]);
    index.resetReferences();
    await index.flushReferences();
    expect(await index.readDraft(...identity,body)).toEqual([]);
  });

  it("prefers full text on quota failure, invalid locators, malformed entries and oversized drafts",async () => {
    await index.writeDraft(...identity,body,[card]);
    reject = true;
    await index.writeDraft(...identity,body+"?",[card]);
    expect(await index.readDraft(...identity,body)).toEqual([]);
    await index.writeDraft(...identity,body,[card]);
    expect(await index.readDraft(...identity,body)).toEqual([]);
    reject = false;
    await index.writeDraft(...identity,body,[{...card,source:{id:map.id,zh:true,vertex:0}}]);
    expect(await index.readDraft(...identity,body)).toEqual([]);
    const huge = "x".repeat(262145) + body;
    await index.writeDraft(...identity,huge,[card]);
    expect(await index.readDraft(...identity,huge)).toEqual([]);
    state.storage.set(key,"not JSON");
    expect(await index.readDraft(...identity,body)).toEqual([]);
  });

  it("falls back to ordinary text for malformed history or refused writes", async () => {
    replace.mockImplementation(()=>{throw Error("History denied");});
    await index.writeDraft(...identity,body,[card]);
    expect(await index.readDraft(...identity,body)).toEqual([]);
    expect(state.history.other).toEqual({tab:4,query:"preserve"});
    await start(false);
    await index.writeDraft(...identity,"not the supplied draft",[card],body);
    expect(await index.readDraft(...identity,"not the supplied draft",body)).toEqual([]);
  });

  it("caps the number of rows and rejects expired timestamps",async () => {
    for (let i=0;i<25;i++) await index.writeDraft(identity[0],identity[1],String(i),body,[card]);
    expect(await index.readDraft(identity[0],identity[1],"0",body)).toEqual([]);
    expect(await index.readDraft(identity[0],identity[1],"24",body)).toHaveLength(1);
    vi.spyOn(Date,"now").mockReturnValue(Date.now()+86400001);
    expect(await index.readDraft(identity[0],identity[1],"24",body)).toEqual([]);
  });

  it("never changes the URL and does not rewrite history while typing", async () => {
    for (let i = 0; i < 25; i++) await index.writeDraft(...identity, String(i) + body, [card]);
    expect(replace).toHaveBeenCalledOnce();
    expect(replace.mock.calls[0]).toHaveLength(2);
    expect(state.history.other).toEqual({ tab: 4, query: "preserve" });
    const prior = state.storage.get(key)!;
    await index.forgetDraft(...identity);
    state.storage.set(key, prior);
    await start(true);
    expect(await index.readDraft(...identity, "24" + body)).toEqual([]);
  });

  it("revokes before edit-as-text can be reloaded with identical raw content", async () => {
    await index.writeDraft(...identity, body, [card]);
    const prior = state.storage.get(key)!;
    const write = index.forgetDraft(...identity);
    const atRemoval = state.history;
    await write;
    state.history = atRemoval;
    state.storage.set(key, prior);
    await start(true);
    expect(await index.readDraft(...identity,body)).toEqual([]);
  });

  it("retains healthy sent bindings when another locator is invalid", async () => {
    await index.writeSent(...identity,id,body,[card]);
    await index.writeDraft(...identity,body,[{...card,source:undefined}]);
    expect(await index.readDraft(...identity,body)).toEqual([]);
    expect(await index.readSent(...identity,id,body)).toHaveLength(1);
    expect(await index.readSent(...identity,id,body+"!")).toEqual([]);
    expect(await index.readSent(...identity,id,body)).toHaveLength(1);
    expect(await index.readSent(...identity,"bogus",body)).toEqual([]);
  });

  it("can restore exactly eight ordered cards, but a ninth cannot hide text", async () => {
    const cards = catalog.maps.slice(0,9).map(m => ({
      title:m.title, detail:m.title, text:draftCitation(m,"",false), source:{ id:m.id, zh:false, vertex:null },
    }));
    const first = cards.slice(0,8);
    const raw = composeCitations(question,first);
    await index.writeDraft(...identity,raw,first);
    expect((await index.readDraft(...identity,raw)).map(x=>x.text)).toEqual(first.map(x=>x.text));
    expect(await index.readDraft(...identity,composeCitations(question,[...first].reverse()))).toEqual([]);
    await index.writeDraft(...identity,composeCitations(question,cards),cards);
    expect(await index.readDraft(...identity,raw)).toEqual([]);
  });

  it("preserves real vertex semantics on both sides, including zero, unlabelled and missing",async () => {
    const {assets} = await import("../components/shell/public-atlas/catalog");
    let count=0, zero=0, oldZero=0, missing=0, unlabelled=0;
    for (const m of catalog.maps.filter(x=>x.available)) {
      const {values} = await assets.values(m.id);
      const cases = new Set([7295,11745,values.indexOf(0),values.indexOf(null),assets.reference.labels.indexOf(0)]);
      for(const vertex of cases) for(const zh of [true,false]) {
        if(vertex<0)continue;
        const tr=(a:string,b:string)=>zh?a:b;
        const value=values[vertex];
        const side=vertex<10242?tr("左半球","Left"):tr("右半球","Right");
        const metric=tr(m.metricZh,m.metric);
        const display=value===null?metric+tr(" · 这里没有可用读数"," · No reading here"):
          metric+(value===0?" 0"+(m.provider?"":tr("（近零或未映射）"," (near-zero or unmapped)")):" ≈ "+value)+
          tr("（表面近似值）"," (surface estimate)");
        const parcel=assets.reference.parcel(vertex);
        const sample="fsaverage5 · "+side+tr("顶点 "," vertex ")+vertex%10242+tr("（从 0 起）"," (zero-based)")+
          " · "+display+"\n"+assets.reference.label(vertex,tr)+(parcel?" · "+parcel.name:"")+
          " · Schaefer 2018 · DOI 10.1093/cercor/bhx179"+tr("（功能参照，不代表激活）"," (functional reference, not activation)");
        const text=draftCitation(m,sample,zh);
        const result=restoreCard(text,{id:m.id,zh,vertex,length:text.length});
        expect(result?.text).toBe(text);
        expect(result?.detail).toContain(side);
        expect(result?.detail).toContain(assets.reference.label(vertex,tr));
        if(!parcel) unlabelled++;
        if(value===null) { missing++;expect(result?.detail).toContain(tr("无读数","No reading")); }
        if(value===0&&m.provider){zero++;expect(result?.detail).toContain("ALE");}
        if(value===0&&!m.provider){oldZero++;expect(result?.detail).toContain(tr("近零或未映射","near-zero or unmapped"));}
        if(m.id==="787866")expect(result?.detail).toContain(tr("来源标注有分歧","Source labels differ"));
        count++;
      }
    }
    for(const tested of [zero,oldZero,missing,unlabelled])expect(tested).toBeGreaterThan(0);
    expect(count).toBeGreaterThanOrEqual(96);
  });
});
