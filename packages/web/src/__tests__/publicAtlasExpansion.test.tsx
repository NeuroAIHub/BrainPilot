import {describe,expect,it} from "vitest";
import {catalog,assets} from "../components/shell/public-atlas/catalog";
import {citation,draftCitation,expandCatalog,isSynthesis,searchMaps,type Expansion} from "../components/shell/public-atlas/records";
import {networks} from "../components/shell/public-atlas/networks";
import {prepareSurface,paint,views} from "../components/shell/public-atlas/surface";
import raw from "../components/shell/public-atlas/data/catalog.json";
import expanded from "../components/shell/public-atlas/data/expanded/catalog.json";
import parcellation from "../components/shell/public-atlas/data/parcellation/atlas.json";

const rows=catalog.maps;
const get=(id:string)=>rows.find(x=>x.id===id)!;
describe("Surface readout and provenance",()=>{
 it("separates source-only entries and distinct kinds of syntheses",async()=>{
  expect(rows).toHaveLength(121);
  expect(rows.filter(x=>x.available)).toHaveLength(16);
  expect(rows.filter(isSynthesis)).toHaveLength(19);
  expect(rows.filter(isSynthesis).filter(x=>x.available).map(x=>x.id).sort()).toEqual(["23670","45463","65133"]);
  for(const x of rows.filter(x=>!x.available)){
   await expect(assets.values(x.id)).rejects.toThrow();
   expect(citation(x,"false value")).not.toContain("false value");
  }
 });
 it.each(["memory","记忆","工作记忆","2-back","2back","10.1523/eneuro.0222-17.2018","NeuroVault 50291","https://neurovault.org/images/50291/"])("searches %s without conflating sources",q=>{
   expect(searchMaps(rows,q)[0].id).toBe("50291");
 });
 it("distinguishes pain from chronic pain in titles, lookup, and draft links",()=>{
   const chronic=get("9000057"), general=get("9000058");
   expect(searchMaps(rows,"慢性疼痛")).toEqual([chronic]);
   expect(searchMaps(rows,"chronic pain")).toContain(chronic);
   for(const [m,word,path] of [[chronic,"慢性疼痛","chronic%20pain"],[general,"疼痛","pain"]] as const){
     expect(m.titleZh).toBe(word+" · 文献关联");
     expect(draftCitation(m,"",true)).toContain("公开脑图｜"+word+" · 文献关联");
     expect(citation(m)).toContain('https://neurosynth.org/analyses/terms/'+path+'/');
     expect(draftCitation(m,"",true)).toContain('https://neurosynth.org/analyses/terms/'+path+'/');
   }
 });
 it("keeps identical DOI overlays distinct",()=>{
  expect(searchMaps(rows,"10.1016/j.neuroimage.2017.02.041").map(x=>x.id)).toEqual(["42332","42333"]);
  expect(searchMaps(rows,"10.1093/cercor/bhx179").every(x=>x.kind==="reference")).toBe(true);
 });
 it("does not present collection metadata as a paper",()=>{
  const r=get("790833");
  expect(r.doi).toBe("");
  expect(citation(r)).not.toContain("https://doi.org/");
  expect(citation(r)).toContain(r.sourceUrl);
 });
 it("keeps both value and parcel in explicit previews and copies",()=>{
  const point="fsaverage5 · vertex 7295 · T -20.271724\nSomatomotor · Parcel 12 · Schaefer 2018";
  for(const zh of [true,false]){
   for(const text of [citation(get("50291"),point,zh),draftCitation(get("50291"),point,zh)]){
    expect(text).toContain(point);
    expect(text).toContain("10.1523/ENEURO.0222-17.2018");
    expect(text).not.toContain("Brain Atlas");
    expect(text).toContain("https://neurovault.org/images/50291/");
   }
  }
  expect(citation(get("50291"),point+"\nextra")).not.toContain("extra");
  expect(citation(get("50291"),point+"\u202e")).not.toContain("Somatomotor");
 });
 it("rejects mismatched identifiers, unsupported domains and converted metadata",()=>{
  const first=expanded.maps[0];
  for(const m of [{...first,url:expanded.maps[1].url},{...first,id:"3142"},{...first,sourceUrl:"https://other.example/"}])
    expect(()=>expandCatalog(raw,{...expanded,maps:[m]} as Expansion)).toThrow();
 });
 it("uses only the matching hemisphere, and leaves medial wall zeros unassigned",()=>{
  expect(assets.reference.parcel(7295)).toMatchObject({id:12,name:"7Networks_LH_SomMot_3"});
  expect(assets.reference.parcel(parcellation.labels.indexOf(0))).toBeUndefined();
  expect(parcellation.labels.filter(x=>x===0)).toHaveLength(1743);
  const labels=[...parcellation.labels];labels[0]=51;
  for(const r of [{...parcellation,labels},{...parcellation,space:"fsaverage6"},{...parcellation,leftCount:10243}])
   expect(()=>networks(r)).toThrow();
 });
 it("changes only the layer, not the vertex field",async()=>{
  const surf=prepareSurface(await assets.mesh()),m=await assets.values("50291");
  expect(m.values[7295]).toBe(-20.271724);
  expect(m.values.filter(x=>x===null)).toHaveLength(2037);
  expect((await assets.values("42332")).values[7295]).toBeNull();
  for(const v of views){
   const x=paint(surf,m,v,100,80), y=paint(surf,m,v,100,80,assets.reference.colors);
   expect(y.index.every((id,i)=>id===x.index[i])).toBe(true);
   expect(x.pixels.some((v,i)=>v!==y.pixels[i])).toBe(true);
  }
 });
 it("keeps ALE zeros distinct from missing vertices",async()=>{
   const a=await assets.values("65133");
   expect(a.min).toBe(0);
   expect(a.values.filter(x=>x===0)).toHaveLength(363);
   expect(a.values.some(x=>x===null)).toBe(true);
 });
});
