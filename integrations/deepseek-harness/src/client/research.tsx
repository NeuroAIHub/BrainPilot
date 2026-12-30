import { useState } from 'react'
import { compareMaps, evidenceText, lookupMap, searchMaps, type MapRecord } from '../brainpilot/directory.js'

type Languages = (a:string,b:string)=>string
export const translate=(zh:boolean):Languages=>(a,b)=>zh?a:b
function RecordDetail({r,t,remove}:{r:MapRecord;t:Languages;remove:()=>void}) {
  const detail=[r.authors,r.year].filter(Boolean).join(' · ')
  const link=(href:string,label:string)=>/^https:\/\//.test(href)?<a target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" href={href}>{label} ↗</a>:null
  return <section className="bp-record" data-record={r.id}>
    <div><b>{r.provider} · {r.id}</b><button onClick={remove} aria-label={t('移除 ','Remove ')+r.id}>×</button></div>
    <h3>{t(r.titleZh,r.title)}</h3>
    <p>{t(r.contrastZh,r.contrast)}</p>
    <strong>{t(r.metricZh,r.metric)}</strong>
    <p>{r.id==='3190'?t('HCP 集合 457 · 图题的 486 为原标注，本图纳入人数待核。','HCP collection 457 · The title lists 486. Image-specific N is unverified.'):t(r.sampleZh,r.sample)}</p>
    {detail&&<p>{detail}</p>}
    <p>{t(r.limitZh,r.limit)}</p>
    <nav>
      {link(r.url,t('原始来源','Source'))}
      {link(r.collectionUrl,t('集合','Collection'))}
      {link(r.termsUrl,t('使用条款','Terms'))}
    </nav>
    {r.doi?link('https://doi.org/'+r.doi,(r.doiRole==='overview'?t('项目概述','Project overview'):r.doiRole==='collection'?t('关联论文','Collection paper'):'DOI')+' · '+r.doi):
     r.kind==='image'&&<small>{t('此条未列 DOI','DOI not provided')}</small>}
  </section>
}
const initial=['50291','3190']
export function Sources({zh,review}:{zh:boolean;review:(text:string)=>void}){
 const t=translate(zh)
 const [query,search]=useState('')
 const [ids,choose]=useState(initial)
 const [sample,example]=useState(true)
 const rows=searchMaps(query)
 const selected=ids.flatMap(key=>lookupMap(key)??[])
 const pair=ids[0]&&ids[1]?compareMaps(ids[0],ids[1],zh):null
 function select(id:string){
   const next=ids.includes(id)?ids.filter(k=>k!==id):sample?[id]:[...ids.slice(0,1),id]
   choose(next);example(false)
 }
 return <div className="bp-source">
  <aside><h3>{t('查证出处','Check sources')}</h3>
   <input type="search" autoComplete="off" value={query} aria-label={t('搜索题录','Search records')} placeholder={t('任务、图号或 DOI','Task, ID or DOI')} onChange={e=>search(e.target.value)}/>
   <div className="bp-count">{t('离线题录','Offline records')} · {rows.length}
    {query&&<button onClick={()=>search('')}>{t('清除','Clear')}</button>}</div>
   <div className="bp-list" key={query}>
    {rows.map(r=><button key={r.id} data-source={r.id} aria-pressed={ids.includes(r.id)} onClick={()=>select(r.id)}>
     <span>{t(r.titleZh,r.title)}</span><small>{r.provider} · {r.id} · {r.surface?t('可看图','Map'):t('仅题录','Record')}</small>
    </button>)}
    {!rows.length&&<p role="status">{t('没有匹配的题录，试试工作记忆或 50291。','No matches. Try working memory or 50291.')}</p>}
   </div>
  </aside>
  <article>
   <header><b>{sample?t('对照示例','Example pair'):ids.length===2?t('对照来源','Compare sources'):t('选中来源','Selected sources')}</b>
    {!sample&&<button onClick={()=>{example(true);choose(initial);search('')}}>{t('恢复示例','See example')}</button>}
    {ids.length>0&&<button onClick={()=>{choose([]);example(false)}}>{t('清空选择','Clear selection')}</button>}
    <button disabled={!ids.length} className="np-primary" onClick={()=>review(pair?.text??evidenceText(ids[0]!,zh))}>{t('核对摘要','Review summary')}</button>
   </header>
   <div className="bp-evidence" key={ids.join(':')}>
    <h2>{pair?.summary??(ids.length?t('再选一条即可对照','Select a second record to compare'):t('从左侧选择一条或两条记录','Select one or two records'))}</h2>
    <p className="bp-hint">{t('这里只核对题录。可看图的条目，请在公开脑图中按图号查找。','Metadata only. Search by ID in Public maps for available images. ')}
     {!sample&&ids.length===2&&t('再选一条将替换右侧记录。','A new selection replaces the second entry.')}</p>
    <div className="bp-grid">{selected.map(r=><RecordDetail key={r.id} r={r} t={t} remove={()=>select(r.id)}/>)}</div>
    {pair&&<details><summary>{t('还需核对什么？','What else should I check?')}</summary>{pair.issues.map(x=><p key={x}>{x}</p>)}</details>}
   </div>
  </article>
 </div>
}
