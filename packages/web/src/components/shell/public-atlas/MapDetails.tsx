import {ExternalLink, BookOpen, Layers, FileText, ArrowUpRight} from "lucide-react";
import {verifiedLink,byline,doiLink,type T,type RecordInfo} from "./records";
import type {NetworkData} from "./networks";
import {category} from "./MapCatalog";

export function Link({url,children,primary=false}:{url?:string;children:React.ReactNode;primary?:boolean}){
 const href=verifiedLink(url);
 return href?<a className={primary?"map-external":undefined} href={href} target="_blank" rel="noreferrer noopener">
  {children}{primary?<ArrowUpRight size={16} aria-hidden="true"/>:<ExternalLink size={13} aria-hidden="true"/>}
 </a>:null;
}
type PanelProps={map:RecordInfo;t:T};
export function Paper({map,t}:PanelProps){
 const paper=doiLink(map.doi);
 const resource=map.kind==="term"||map.kind==="reference";
 if(resource&&!map.paperTitle&&!map.authors&&!map.year)return null;
 return <section className="map-paper">
  <h3><BookOpen size={16} aria-hidden="true"/>{resource?t("来源","Sources"):t("论文与数据","Paper and data")}</h3>
  {(!resource||map.paperTitle)&&<p className="map-paper-title">{map.paperTitle&&paper?<a href={paper} rel="noreferrer noopener" target="_blank" aria-label={map.paperTitle+t("（打开外站原文）"," (open paper on external site)")}>{map.paperTitle}<ExternalLink size={13} aria-hidden="true"/></a>:map.paperTitle||t("未提供论文题名","Paper title not supplied")}</p>}
  {byline(map)&&<p>{byline(map)}</p>}
  {map.available&&<p>NeuroVault {map.id}</p>}
  {!resource&&!map.doi&&<p>{t("未列出论文 DOI","No DOI listed")}</p>}
 </section>;
}
export function Details({map:m,t,reference:r}:PanelProps&{reference:NetworkData}){
 const doi=doiLink(m.doi);
 return <div className="map-details">
  <div className="map-links">
   {doi&&<Link url={doi}>DOI {m.doi}</Link>}
   {m.available&&<Link url={m.provider?m.url:m.sourceUrl}>NeuroVault {m.id}</Link>}
   {m.provider&&m.sourceUrl&&m.sourceUrl!==doi&&<Link url={m.sourceUrl}>{m.kind==="reference"?t("相关资料","Reference"):t("原始集合","Collection")}</Link>}
   {(!m.provider&&(m.available||m.termUrl))&&<Link url={m.url}>Brain Atlas · {m.id}</Link>}
   {m.termsUrl&&<Link url={m.termsUrl}>{t("查看集合说明","Collection notes")}</Link>}
   {m.usageUrl&&<Link url={m.usageUrl}>{t("HCP 使用条款","HCP terms of use")}</Link>}
  </div>
  {m.authors?.split(", ").length>2&&<details>
    <summary>{t("完整作者","All authors")}</summary><p>{m.authors}</p>
  </details>}
  {m.available&&<>
   <h3><Layers size={16} aria-hidden="true"/>{t("功能分区依据","Parcellation")}</h3>
   <p>{t(r.nameZh,r.name)} · {r.credit}</p>
   <p>{t("按同一标准表面参照静息态功能网络。位置不能确定个体解剖或该点激活。","Resting-state networks on a shared surface. Location cannot establish individual anatomy or activation.")}</p>
   <div className="map-links">
    <Link url={doiLink(r.doi)}>DOI {r.doi}</Link>
    <Link url={r.sourceUrl}>{t("分区标签来源","Source labels")} · {r.license}</Link>
   </div>
   <h3><FileText size={16} aria-hidden="true"/>{t("读图说明","How to read this map")}</h3>
   {m.coverage!=null&&<p>{t("表面有读数的顶点","Vertices with readings")} · {(m.coverage*100).toFixed(1)}%</p>}
   <p>{m.provider?t("深灰表示无读数，浅灰表示接近零。","Dark gray marks missing data. Light gray marks values near zero."):
     t("灰色可为接近零或未映射。","Gray may mean near zero or unmapped.")} {t("显示标准皮层投影而非完整体积。点击取附近网格顶点的近似值。每张图独立着色，带表面阴影。","This projection samples nearby vertices on a standard surface. It does not show the full volume. Each map has its own scale and shading.")}</p>
   {m.license&&<p>{m.license}</p>}
  </>}
  {m.available&&<p>{t("外链仅在点击后打开，不附带草稿或工作区文件。","External links open on request without your draft or files.")}</p>}
 </div>;
}

export function Reading({map:m,t}:PanelProps){
 const term=m.kind==="term";
 const title=term?"Neurosynth":m.provider||"Brain Atlas";
 const href=m.termUrl||m.url;
 return <article className="map-reading">
  <small>{category(m,t)}{term||m.kind==="reference"?"":" · "+title+" "+m.id}</small>
  <h2>{t(m.titleZh||m.title,m.title)}</h2>
  {!m.termUrl&&<p>{t(m.descriptionZh,m.description)}</p>}
  {term?<section className="map-synthesis">
    <h3>{t("文献里的两种检验","Two ways to summarize the literature")}</h3>
    <dl>
      <dt>{t("关联","Association")}</dt><dd>{t("提到这个词的论文与其他论文，报告的位置有什么差别？","Do reported locations differ between papers that mention this term and those that do not?")}</dd>
      <dt>{t("一致性","Uniformity")}</dt><dd>{t("提到这个词的论文是否反复报告同一位置？","Do papers mentioning the term consistently report the same location?")}</dd>
    </dl>
    <p>{t("汇总的是论文报告的坐标，不能替代单个实验的条件对比。","Reported coordinates across papers cannot replace an experimental contrast.")}</p>
    {m.termUrl&&<p>{t("关联不代表任务特异性。DOI 对应方法论文。","Association does not imply task specificity. The DOI refers to the methods paper.")}</p>}
  </section>:<p className="map-reading-limit">{t(m.limitZh,m.limit)}</p>}
  <Link url={href} primary>{t("查看 "+title+" 原始资料","Visit "+title)}</Link>
  <p className="map-privacy">{t("打开外站，不附带草稿或工作区文件。","External site. Your draft and files stay here.")}</p>
 </article>;
}
