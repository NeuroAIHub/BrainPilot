import { describe, it, expect } from "vitest";
import { resolveBundledSkillsDir } from "../materialize-skills.js";
import { resolveMethodContext } from "../tools/skill-search.js";
import { matchPublicMethod } from "../tools/curated-methods.js";

const base=resolveBundledSkillsDir()!;
describe("Catalog queries do not request public methods",()=>{
  it.each([
    "只查当前本地论文库的题名和摘要，用一个英文关键词 recognition，最多给两条匹配。不要搜全文。请列出实际命中的英文原题，并说明有没有拿到原文。",
    "请列出 recognition 相关的论文。",
    "List papers about recognition memory.",
    "What source discusses precognition?",
    "只查本机资料库中关于脑电跨人解码的参考。",
    "请限于本地论文查 Oja 学习的权重更新方法。",
    "仅列出题名与摘要中提到双极电极定位的论文出处。",
    "只查我导入的文献里有没有 BIDS events.tsv 共用的依据，禁止查外部资料。",
    "Search titles and abstracts only for references on ECoG contacts.",
    "List sources for EEG decoding by participant in my paper library only.",
    "Search the local library for a reference on network efficiency after edge removal.",
    "Only use my uploaded papers. What is the method for comparing brain and model RDMs?",
    "Only use bibliographic metadata about mouse grooming bouts. Cite one paper.",
  ])("leaves %s to the requested source",async query=>{
    expect(await resolveMethodContext(base,query)).toBeUndefined();
    expect(await matchPublicMethod(query)).toBeUndefined();
  });

  it.each([
    ["请给出 ECoG 电极和通道的区别及依据。","contacts-mri"],
    ["请给一个 SEEG 电极位置坐标系配准的官方依据。","contact-space"],
    ["What BIDS source covers ECoG contacts?","contacts-mri"],
    ["ECoG电极坐标配准的依据是什么？","contact-space"],
    ["Which BIDS rules govern events.tsv inheritance?","run-events"],
  ])("preserves applicable requests for %s",async(query,id)=>{
    expect((await resolveMethodContext(base,query))?.text).toContain('card="'+id+'"');
  });
});
