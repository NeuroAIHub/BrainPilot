import {describe,expect,it} from "vitest";
import catalog from "../components/shell/public-atlas/data/catalog.json";
import mesh from "../components/shell/public-atlas/data/mesh.json";
import values from "../components/shell/public-atlas/data/values/787859.json";
import {checkCatalog,citation,draftCitation,searchMaps,verifiedLink,doiLink} from "../components/shell/public-atlas/records";
import {prepareSurface,views,validateValues,paint} from "../components/shell/public-atlas/surface";

const rows=checkCatalog(catalog).maps;
const maps=rows.filter(m=>m.available);
const sample=maps.find(m=>m.id==="787859")!;
const parsed=prepareSurface(mesh);
describe("Brain Atlas public sources",()=>{
 it("keeps the bibliographic index distinct from the available overlays",()=>{
  expect(rows).toHaveLength(94);
  expect(maps).toHaveLength(9);
  for(const m of rows){
    if(m.doi)expect(doiLink(m.doi)).toBe("https://doi.org/"+m.doi);
    expect(citation(m).includes("NeuroVault "+m.id)).toBe(m.available);
    expect(draftCitation(m,"",true)).toContain("Brain Atlas #"+m.id);
  }
  expect(rows.filter(m=>!m.paperTitle).map(m=>m.id)).toEqual(["889224","9000005"]);
 });
 it.each(["抑郁","depression"])("looks up %s in all indexed fields",q=>{
  expect(searchMaps(maps,q).map(m=>m.id)).toEqual(["787859","787866","787858"]);
 });
 it("shows every map for a paper but never partially matches a DOI or ID",()=>{
  const doi="10.1038/nmeth.1635";
  expect(searchMaps(rows," HTTPS://doi.org/"+doi+" ")).toEqual(rows.filter(m=>m.doi===doi));
  expect(searchMaps(rows,doi)).toHaveLength(13);
  expect(searchMaps(rows,doi+"abc")).toEqual([]);
  expect(searchMaps(rows,"787859")).toEqual([sample]);
  expect(searchMaps(rows,"NeuroVault")).toEqual(maps);
  expect(searchMaps(rows,"NeuroVault 787859")).toEqual([sample]);
  expect(searchMaps(rows,"78785")).toEqual([]);
  expect(searchMaps(maps,sample.doi).map(x=>x.id).sort()).toEqual(["1082166","787859"]);
 });
 it.each(["3190","3142"])("keeps %s indexed but excludes its overlay and sampled values",id=>{
   const m=searchMaps(rows,id)[0];
   expect(m.available).toBe(false);
   expect(searchMaps(maps,id)).toHaveLength(0);
   expect(m.sourceUrl).toBe("");
   expect(m.termsUrl).toBe("https://www.neurovault.org/collections/457/");
   expect(m.usageUrl).toMatch(/^https:\/\/www\.humanconnectome\.org\//);
   expect(verifiedLink(m.usageUrl)).toBe(m.usageUrl);
   expect(verifiedLink(m.usageUrl+"?redirect=other")).toBeUndefined();
   expect(citation(m,"fsaverage5 stale sample")).not.toContain("stale sample");
   expect(draftCitation(m,"fsaverage5 stale sample",true)).not.toContain("stale sample");
   expect(citation(m)).toContain(m.usageUrl!);
   expect(draftCitation(m,"",true)).toContain(m.limitZh);
   for(const change of [{available:true},{usageUrl:""},{termsUrl:"https://neurovault.org/images/1/"}])
    expect(()=>checkCatalog({...catalog,maps:[{...m,...change}]})).toThrow();
 });
 it("keeps labels, uncertainty, and references separate from prose",()=>{
  const ambiguous=maps.find(m=>m.id==="787866")!;
  for(const m of [sample,ambiguous]){
   const short=draftCitation(m,"fsaverage5 · 123",true);
   expect(short).toContain(m.titleZh);
   expect(short).toContain(m.limitZh);
   expect(short).toContain(m.doi);
   expect(short).not.toContain("https://");
   expect(short).toContain("fsaverage5 · 123");
   const full=citation(m);
   for(const source of [m.paperTitle,m.authors,m.sourceUrl,m.url,m.doi])expect(full).toContain(source);
  }
 });
 it("rejects cross-wired or unsafe links",()=>{
  for(const u of ["javascript:alert(42)","https://doi.org@bad.example","https://test@doi.org/","//doi.org/","https://doi.org:8080","http://neurovault.org"])expect(verifiedLink(u)).toBeUndefined();
  for(const m of [{...sample,id:"88888"},{...sample,sourceUrl:"https://neurovault.org/images/2/"},{...sample,doi:"10.2345/\nother"}])
   expect(()=>checkCatalog({...catalog,maps:[m]})).toThrow();
 });
});
describe("Public cortical projection",()=>{
 it("rejects malformed arrays, mixed hemispheres, and an unrelated scalar extent",()=>{
  expect(()=>prepareSurface({...mesh,faces:[0,mesh.leftCount,2]})).toThrow();
  expect(()=>prepareSurface({...mesh,vertices:[1,2]})).toThrow();
  expect(()=>validateValues(values,4)).toThrow();
  expect(()=>validateValues({...values,max:0},values.values.length)).toThrow();
  expect(validateValues(values,20484)).toBe(values);
 });
 it.each(views)("only picks visible vertices of the specified hemisphere",v=>{
   const {index,pixels}=paint(parsed,values,v,220,160);
   const all=[...index].filter(x=>x!==-1);
   expect(all.length).toBeGreaterThan(5000);
   expect(index[0]).toBe(-1);
   expect(pixels[3]).toBe(0);
   expect(all.every(x=>x>=0&&x<20484)).toBe(true);
   expect(all.some(x=>x<mesh.leftCount)).toBe(v.side!=="right");
   expect(all.some(x=>x>=mesh.leftCount)).toBe(v.side!=="left");
 });
});
