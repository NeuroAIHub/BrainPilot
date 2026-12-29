export type RecordInfo = {
  provider?:string;
  kind?:"task"|"meta"|"term"|"reference";
  termUrl?:string;
  coverage?:number; sampleSize?:number;
  id:string; title:string; titleZh:string; description:string; descriptionZh:string;
  doi:string; journal?:string; authors:string; year:string; paperTitle:string; url:string; sourceUrl:string;
  metric:string; metricZh:string; keywords:string[]; available:boolean; limit:string; limitZh:string; license?:string; termsUrl?:string; usageUrl?:string;
};
export type Catalog = {version:string;credit:string;author:string;license:string;origin:string;site:string;notice:string;maps:RecordInfo[]};
export type T = (cn:string,en:string)=>string;
const safeText=(s:unknown):s is string=>typeof s==="string"&&s.trim().length>0
  && !/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(s);

const hcpCollection="https://www.neurovault.org/collections/457/";
const hcpTerms="https://www.humanconnectome.org/study/hcp-young-adult/document/wu-minn-hcp-consortium-open-access-data-use-terms";

export function verifiedLink(address:string|undefined) {
 if(!safeText(address))return undefined;
 if(address===hcpTerms)return hcpTerms;
 try {
   const u=new URL(address);
   const host=["neurovault.org","www.neurovault.org","cyoren.github.io","doi.org","github.com","neurosynth.org","www.neurosynth.org","osf.io","parietal-inria.github.io","pmc.ncbi.nlm.nih.gov","xtra.nru.dk"];
   return u.protocol==="https:" && !u.username && !u.password && !u.port && host.includes(u.hostname) ? u.href : undefined;
 } catch{return undefined;}
}
export function doiLink(doi:string) {
 return safeText(doi)&&/^10\.\d{4,9}\/[-._;()/:a-z\d]+$/i.test(doi) ? "https://doi.org/"+doi : undefined;
}
export function checkCatalog(data:Catalog) {
 const ids=new Set<string>();
 if(!Array.isArray(data.maps)||!data.maps.length || data.site!=="https://cyoren.github.io/brain-atlas/")throw Error("Invalid catalog");
 for(const m of data.maps){
   if(!/^\d+$/.test(m.id)||ids.has(m.id)||typeof m.available!=="boolean"||!safeText(m.title)
     ||!verifiedLink(m.url)||m.url!==data.site+"?map="+m.id||
     (m.available&&(!verifiedLink(m.sourceUrl)||!["https://neurovault.org/images/"+m.id+"/","https://www.neurovault.org/images/"+m.id+"/"].includes(m.sourceUrl)))
     ||!Array.isArray(m.keywords)||(m.available&&(!doiLink(m.doi)||!safeText(m.paperTitle)||!safeText(m.metric)))) {
      throw Error("Invalid map record");
   }
   if(m.id==="3190"||m.id==="3142"||m.termsUrl||m.usageUrl){
     if(m.available||m.sourceUrl||m.termsUrl!==hcpCollection||m.usageUrl!==hcpTerms||!safeText(m.limit)||!safeText(m.limitZh)){
       throw Error("Invalid usage terms");
     }
   }
   ids.add(m.id);
 }
 return data;
}
export function searchMaps(rows:RecordInfo[],input:string) {
 const tidy=(x:string)=>x.trim().normalize("NFKC").toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//,"").trim();
 const q=tidy(input);
 if(!q)return rows;
 if(/^\d+$/.test(q))return rows.filter(m=>String(m.id)===q);
 if(q.startsWith("https://"))return rows.filter(m=>[m.url,m.sourceUrl,m.termUrl].some(v=>v&&tidy(v)===q));
 if(/^10\.\d{4,9}\//.test(q))return rows.filter(m=>[m.doi,m.url,m.sourceUrl,...m.keywords].some(v=>v&&tidy(v)===q));
 const terms=q.replace(/([a-z0-9])[-‐‑–](?=[a-z])/g,"$1").split(/\s+/);
 return rows.filter(m=>{
   const text=tidy([m.title,m.titleZh,m.authors,m.year,m.paperTitle,m.id,m.doi,m.provider||(m.available?"NeuroVault":""),m.kind==="term"?"Neurosynth 文献汇总":m.kind==="meta"?"荟萃 meta-analysis":m.kind==="task"?"任务对比 task":"",...m.keywords].join(" "));
   return terms.every(word=>text.includes(word)||text.replace(/([a-z0-9])[-‐‑–](?=[a-z])/g,"$1").includes(word));
 });
}
export function byline(m:RecordInfo) {
 const names=m.authors?.split(", ").filter(Boolean)??[];
 return [names.length>2?names[0]+" et al.":m.authors,m.year].filter(Boolean).join(" · ");
}
// Point and parcellation are distinct locally generated rows. Validate
// each with the same single-line rule used for bibliographic fields.
function sampleLines(m:RecordInfo,point:string){
 const rows=point.split("\n");
 return m.available&&rows.length<=2&&rows.every(safeText)?rows:[];
}
export function citation(m:RecordInfo,point="",zh=true) {
 const doi=doiLink(m.doi);
 return [m.title,m.paperTitle!==m.title?m.paperTitle:"",[m.authors,m.year,m.journal].filter(Boolean).join(" · "),doi,
   m.provider?m.provider+" · "+m.url:"Brain Atlas · Gustavo Marcelino (MedHub) · ID "+m.id+" · "+m.url,
   m.provider?m.sourceUrl:m.available?"NeuroVault "+m.id+" · "+m.sourceUrl:"",
   m.termUrl||"",
   ...sampleLines(m,point), m.available||m.usageUrl||m.kind ? (zh?m.limitZh:m.limit):"",
   m.termsUrl,m.usageUrl]
  .filter(v=>safeText(v)).join("\n");
}

// Keep the queued message short. Copy citation retains the full bibliographic record.
export function draftCitation(m:RecordInfo,point:string,zh:boolean) {
 const heading=zh?"公开脑图｜"+(m.titleZh||m.title):"Public map · "+m.title;
 const label=m.available?"NeuroVault "+m.id:(zh?"仅题录":"Citation only");
 const paper=zh?byline(m).replace(" et al."," 等"):byline(m);
 if(m.provider)return [
    heading+" · "+(m.provider==="NeuroVault"?"NeuroVault "+m.id+(m.available?"":zh?"（仅出处）":" (citation only)"):m.provider+" · "+m.url),
    [paper,doiLink(m.doi)?"DOI "+m.doi:""].filter(Boolean).join(" · "),
    m.provider==="NeuroVault"?m.url:"",
    ...sampleLines(m,point),
    zh?m.limitZh:m.limit,
 ].filter(safeText).join("\n");
 return [
   heading+" · Brain Atlas #"+m.id+" ("+label+")",
   [paper,doiLink(m.doi)?"DOI "+m.doi:"","Brain Atlas © Gustavo Marcelino (MedHub)"].filter(Boolean).join(" · "),
   m.termUrl?"Neurosynth · "+m.termUrl:"",
   ...sampleLines(m,point),
   m.available||m.usageUrl||m.kind==="term"?(zh?m.limitZh:m.limit):"",
 ].filter(safeText).join("\n");
}

export type Expansion={maps:RecordInfo[];credit:string;license:string;terms:Record<string,string>};
const termPath=/^https:\/\/neurosynth\.org\/analyses\/terms\/[a-z_0-9%+-]+\/$/i;
export const isSynthesis=(m:RecordInfo)=>m.kind==="term"||m.kind==="meta";

export function expandCatalog(base:Catalog,extra:Expansion):Catalog{
 const original=checkCatalog(base);
 const ids=new Set(original.maps.map(m=>m.id));
 const prior=original.maps.map((m):RecordInfo=>{
  const termUrl=extra.terms[m.id];
  if(termUrl){
    if(m.available||!termPath.test(termUrl)||m.doi!=="10.1038/nmeth.1635")throw Error("Invalid term");
    // The original broad pain keyword is shared by two distinct terms.
    const label=termUrl.endsWith("/chronic%20pain/")?"慢性疼痛":m.keywords[0];
    return {...m,kind:"term",termUrl,titleZh:label+" · 文献关联",
     limitZh:"按论文中出现的词汇汇总报告坐标。关联不代表该任务特异性。所列 DOI 对应方法论文。",
     limit:"Coordinates reported in papers mentioning this term. Association does not establish task specificity. DOI refers to the methods paper."};
  }
  return m.id==="45463"||m.id==="23670"?{...m,kind:"meta"}:m;
 });
 for(const m of extra.maps){
   if(!safeText(m.title)||!safeText(m.titleZh)||!safeText(m.id)||ids.has(m.id)||!verifiedLink(m.url)||
      typeof m.available!=="boolean"||!Array.isArray(m.keywords)||!safeText(m.limit)||!safeText(m.limitZh)||
      (m.doi&&!doiLink(m.doi)))throw Error("Invalid attribution");
   if(m.kind==="term"){
    if(m.provider!=="Neurosynth"||m.available||!termPath.test(m.url)||m.url.split("/")[5]!==m.id.slice(3)||(m.sourceUrl&&!/^https:\/\/(www\.)?neurosynth\.org\/faq\/$/.test(m.sourceUrl)))
      throw Error("Invalid synthesis source");
   }else if(m.kind==="reference"){
    if(m.available||!safeText(m.provider)||!m.id.startsWith("ref-")||(m.sourceUrl&&!verifiedLink(m.sourceUrl)))throw Error("Invalid reference");
   }else{
    if(!["task","meta"].includes(m.kind??"")||m.provider!=="NeuroVault"||!/^\d+$/.test(m.id)
       ||m.url!=="https://neurovault.org/images/"+m.id+"/"
       ||(m.sourceUrl&&!/^https:\/\/neurovault\.org\/collections\/\d+\/$/.test(m.sourceUrl))
       ||(m.available&&(!safeText(m.metric)||!safeText(m.metricZh)||!m.license||!m.sourceUrl)))
       throw Error("Invalid task source");
   }
   ids.add(m.id);
 }
 const maps=[...extra.maps.filter(m=>m.available),...prior,...extra.maps.filter(m=>!m.available)];
 return {...original,maps,credit:original.credit+" · "+extra.credit,license:original.license+" · "+extra.license};
}
