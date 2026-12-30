import { useLayoutEffect, useState, useRef, type MutableRefObject } from 'react'
import { methodLabel, methodNote, methodSource } from '../brainpilot/handoff.js'
import { rankMethods } from '../brainpilot/intent.js'
import type { NeuroViewerController } from './controller.js'
import type { DraftAction } from './draft.js'
import { translate } from './research.js'

type Card={id:string;name:string;description:string;authors:string[];status:string}
type Skill={name:string;description:string;content:string}
type Props={
 controller:NeuroViewerController;zh:boolean;topic:string;changeTopic:(s:string)=>void
 planStudy:(question:string)=>void;ticket:DraftAction|undefined;close:()=>void;back:MutableRefObject<(()=>void)|undefined>
}
type Transfer=ReturnType<typeof methodNote>
const groups=[
 '', '技能开发','研究基础','认知心理学','心理语言学','脑电与事件相关电位','磁共振与脑影像','计算建模','计算神经科学',
 '细胞与分子神经科学','临床神经心理学','发展认知','社会认知','可视化','研究写作','其他','动物行为','文献数据库',
 '遗传与基因组','药理学','基础工具','电生理',
]
function category(id:string,zh:boolean){
 const prefix=id.split('/')[0]!
 return (zh&&groups[Number(prefix.slice(0,2))])||prefix.slice(3).replaceAll('_',' ')
}
const firstChoices=[
 '05_EEG_ERP/eeg-preprocessing-pipeline-guide',
 '06_fMRI_Neuroimaging/fmri-preprocessing-pipeline-guide',
 '06_fMRI_Neuroimaging/brain-connectivity-modeler',
 '09_Cellular_Molecular_Neuroscience/calcium-imaging-analysis-guide',
 '03_Cognitive_Psychology/cognitive-paradigm-design',
 '02_Cross-Domain_Foundation/cogsci-power-analysis',
 '13_Visualization/cognitive-map-evidence',
]
function priority(m:Card) {
 const i=firstChoices.indexOf(m.id)
 if(i>=0)return i
 return m.id.startsWith('01_')?100:50
}
const categories:Record<string,[string,string]>={
 'brainpilot-maps':['核对脑图出处','Check brain map sources'],
 'brainpilot-mri':['检查 MRI 与 fMRI','Inspect MRI and fMRI'],
 'brainpilot-eeg':['检查脑电记录','Inspect EEG recordings'],
 'brainpilot-nwb':['核对神经放电','Check NWB spike counts'],
 'brainpilot-review':['复核研究结论','Review research claims'],
}
export const examples=[
 '计划做脑电预处理，还没有上传数据。请从现有方法里找合适的流程，给我第一步和还要确认的条件。',
 'I plan to preprocess EEG and have not uploaded data. What should I check before the first step?',
] as const

export function Methods({controller,zh,topic,changeTopic,ticket,close,back,planStudy}:Props){
 const t=translate(zh)
 const [attempt,retry]=useState(0)
 const [skills,switchTo]=useState(false)
 const [data,show]=useState<Card[]>([])
 const [entries,update]=useState<Skill[]>([])
 const [pending,wait]=useState(true)
 const [error,warn]=useState(false)
 const [filter,search]=useState('')
 const [selected,pick]=useState('')
 const [open,read]=useState<Skill>()
 const [full,expand]=useState<Card>()
 const [plan,review]=useState<(Transfer&{goal:string;reference:string})>()
 const [issue,notice]=useState('')
 const trigger=useRef<HTMLElement|null>(null)
 const input=useRef<HTMLTextAreaElement>(null)
 const view=useRef<HTMLElement>(null)
 const composing=useRef(false)
 const needle=filter.trim()||topic.trim()
 const hits=rankMethods(data,needle)
 const rows=selected&&!filter.trim()?data.slice().sort((a,b)=>priority(a)-priority(b)):needle?hits:hits.sort((a,b)=>priority(a)-priority(b))
 const chosen=selected?rows.find(r=>r.id===selected):rows[0]
 const describe=(r:Card)=>methodLabel(r.id,zh)||r.name
 function resume(){
   review(undefined);read(undefined);expand(undefined)
   requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}))
 }
 useLayoutEffect(()=>{
  back.current=plan||full||open?resume:undefined
  if(plan||full||open)view.current?.querySelector<HTMLElement>('[data-back]')?.focus()
  return ()=>{back.current=undefined}
 },[plan,full,open,back])
 useLayoutEffect(()=>{
  const cancel=new AbortController()
  wait(true);warn(false)
  // Search privately: only fixed public catalogue arguments are sent to DSH.
  const args:Record<string,string>=skills?{}:{query:'',language:zh?'zh':'en'}
  void controller.library(skills?'skills':'methods',args,cancel.signal).then(value=>{
    if(cancel.signal.aborted)return
    const result=value as {items:unknown[]}
    if(!Array.isArray(result?.items))throw Error()
    if(skills)update(result.items as Skill[])
    else show(result.items as Card[])
  }).catch(()=>{if(!cancel.signal.aborted)warn(true)}).finally(()=>{if(!cancel.signal.aborted)wait(false)})
  return ()=>cancel.abort()
 },[skills,controller,attempt,zh])
 function prepare(){
  if(!chosen||composing.current)return
  try{
    const next=methodNote(chosen,topic,zh)
    trigger.current=document.activeElement as HTMLElement
    notice('');review({...next,goal:topic.trim(),reference:describe(chosen)+' ('+chosen.id+')'})
  }catch(e){notice(e instanceof Error?e.message:t('请检查问题','Check your question'));input.current?.focus()}
 }
 const duplicate=chosen&&data.filter(r=>r.name===chosen.name).length>1
 return <section ref={view} className="bp-study" aria-label={t('技能与方法','Skills & methods')}>
  {!plan&&!open&&!full&&<>
   <header>
    <nav><button aria-pressed={!skills} onClick={()=>switchTo(false)}>{t('找方法','Find a method')}</button>
     <button aria-pressed={skills} onClick={()=>switchTo(true)}>{t('DSH 技能','DSH skills')}</button></nav>
    <small>{skills?t('在 DSH 对话里按需使用','Available in DSH chat'):t('BrainPilot 0.4.1 · 本地检索','BrainPilot 0.4.1 · Local search')}</small>
   </header>
   {error?<p role="alert">{t('目录加载失败。','Catalogue unavailable.')} <button onClick={()=>retry(n=>n+1)}>{t('重试','Retry')}</button></p>:
    pending?<p role="status">{t('正在读取…','Loading…')}</p>:skills?
    <div className="bp-list">{entries.map(s=>{
     const title=categories[s.name],divider=s.description.indexOf('。')+1
     return <button key={s.name} onClick={e=>{trigger.current=e.currentTarget;read(s)}}>
      <b>{title?t(...title):s.name}</b><span>{divider?t(s.description.slice(0,divider),s.description.slice(divider).trim()):s.description}</span>
     </button>
    })}</div>:
    <div className="bp-match">
     <aside>
      <input type="search" autoComplete="off" maxLength={200} placeholder={t('按方法名或分类查找','Filter by name or category')} aria-label={t('搜索方法','Find a method')} value={filter} onChange={e=>{search(e.target.value);pick('');notice('')}}/>
      <small>{selected?t('已手动选择','Manual selection'):filter?t('按关键词','Keyword'):topic.trim()?t('按研究问题','By question'):t('全部方法','All methods')} · {rows.length}
       {(filter||selected)&&<button onClick={()=>{search('');pick('');notice('')}}>{topic.trim()?t('按问题重找','Match question'):t('清除','Clear')}</button>}</small>
      <div className="bp-list" key={filter}>{rows.map(m=><button key={m.id} data-method={m.id}
       aria-pressed={chosen?.id===m.id} onClick={()=>{pick(m.id);notice('')}}>
        <span>{describe(m)}</span>
        <small>{category(m.id,zh)}</small>
      </button>)}
      {!rows.length&&<p role="status">{t('没有匹配。请换个关键词，或搜索方法名称。','No matches. Try another keyword or method name.')}</p>}
      </div>
     </aside>
     <article>
      <div className="bp-question">
       <label htmlFor="bp-question">{t('你想研究什么？','What do you want to study?')}</label>
       {!topic&&<button onClick={()=>{changeTopic(t(...examples));search('');pick('');input.current?.focus()}}>{t('试试脑电示例','Try EEG example')}</button>}
      </div>
      <textarea id="bp-question" ref={input} rows={3} autoComplete="off" spellCheck={false} value={topic}
       onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}
       onChange={e=>{changeTopic(e.target.value);notice('')}}
       placeholder={t('写下目的和已有条件，勿填姓名、文件路径或个人信息。','State your goal and constraints. Omit names, file paths and personal details.')}/>
      <div className="bp-chosen" key={chosen?.id}>
       {chosen&&<>
        <h2>{describe(chosen)}</h2>
        <p>{chosen.description}</p>
        {duplicate&&<p>{t('同一方法归入两个类别。请按完整编号核对。','The same reference is filed in two categories. Check the full ID.')}</p>}
        <small>{category(chosen.id,zh)} · {chosen.status==='ai-generated'?t('AI 生成，使用前请核对','AI-generated. Verify before use.'):t('未注明审核状态','Review status unspecified')}</small>
        <details><summary>{t('来源与编号','Source details')}</summary>
         <small>{chosen.id} · @brainpilot/skills 0.4.1 · AGPL-3.0-only</small>
         <small>{chosen.authors.length?chosen.authors.join(', '):t('未列署名','No credits listed')}</small>
        </details>
        <div className="bp-method-links">
         <button onClick={e=>{trigger.current=e.currentTarget;expand(chosen)}}>{t('查看原文','Read reference')}</button>
         <a href={methodSource(chosen.id)} target="_blank" rel="noreferrer noopener">{t('公开出处','Source')} ↗</a>
        </div>
       </>}
       {!chosen&&<p>{t('试试“脑电预处理”或“功能磁共振”。','Try “EEG preprocessing” or “fMRI”.')}</p>}
       {issue&&<p role="alert">{issue}</p>}
      </div>
      <footer>
       <small>{selected&&chosen?t('已选定：','Selected: ')+describe(chosen):t('先核对提问，再决定是否分享。','Review before sharing.')}</small>
       <button className="np-primary" disabled={!chosen||!topic.trim()} onClick={prepare}>{t('指定这份方法','Choose this method')}</button>
      </footer>
     </article>
    </div>}
  </>}
  {open&&<><header><button data-back onClick={resume}>← {t('返回列表','Back to list')}</button><b>{open.name}</b></header><pre>{open.content}</pre></>}
  {full&&<Manual controller={controller} entry={full} zh={zh} back={resume}/>}
  {plan&&<Handoff planStudy={planStudy} plan={plan} ticket={ticket} zh={zh} cancel={resume} close={close}/>}
 </section>
}

function Manual({controller,entry,zh,back}:{controller:NeuroViewerController;entry:Card;zh:boolean;back:()=>void}){
 const t=translate(zh)
 const [value,display]=useState(''),[failed,fail]=useState(false)
 useLayoutEffect(()=>{
  const ctrl=new AbortController()
  void controller.library('method',{id:entry.id},ctrl.signal).then(result=>{
    if(ctrl.signal.aborted)return
    const item=result as {id:string;text:string}
    if(item.id!==entry.id||!item.text)throw Error()
    display(item.text)
  }).catch(()=>{if(!ctrl.signal.aborted)fail(true)})
  return ()=>ctrl.abort()
 },[controller,entry.id])
 return <><header><button data-back onClick={back}>← {t('返回','Back')}</button><small>{entry.id} · AGPL-3.0-only</small></header>
  <pre tabIndex={0}>{failed?t('原文暂时不可用。请返回后重试。','Reference unavailable. Go back and retry.'):value||t('读取中…','Loading…')}</pre></>
}

function Handoff({plan,ticket,zh,cancel,close,planStudy}:{planStudy:(question:string)=>void;plan:Transfer&{goal:string;reference:string};ticket:DraftAction|undefined;zh:boolean;cancel:()=>void;close:()=>void}){
 const t=translate(zh)
 const [file,toggle]=useState(false)
 const [include,setInclude]=useState(false)
 const [notice,report]=useState('')
 const [blocked,block]=useState(false)
 const field=useRef<HTMLTextAreaElement>(null)
 const busy=useRef(false)
 const version=useRef(0)
 const text=file?plan.markdown:plan.request
 function change(f:boolean){version.current++;toggle(f);report('')}
 async function copy(){
  const job=++version.current
  try{
   await navigator.clipboard.writeText(text)
   if(version.current===job)report(file?t('提纲已复制，尚未发送。','Outline copied. Not sent.'):t('提问已复制，尚未发送。','Question copied. Not sent.'))
  }catch{
   if(job!==version.current)return
   field.current?.focus();field.current?.select()
   report(t('已全选，请按 ⌘C 或 Ctrl+C 手动复制。','Text selected. Use ⌘C or Ctrl+C to copy.'))
  }
 }
 function save(){
  const a=document.createElement('a')
  const url=URL.createObjectURL(new Blob([plan.markdown],{type:'text/markdown;charset=utf-8'}))
  a.href=url;a.download='brainpilot-plan.md';a.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
 }
 function append(){
  if(busy.current||!ticket||file)return
  busy.current=true
  if(!ticket.append(plan.request)){
   block(true);report(t('无法追加。请检查原草稿或复制提问。','Cannot append. Review the draft or copy the question.'));return
  }
  close()
 }
 return <section className="bp-handoff">
  <header><button data-back onClick={cancel}>← {t('返回修改','Edit question')}</button>
   <nav><button aria-pressed={!file} onClick={()=>change(false)}>{t('在 DSH 提问','Ask in DSH')}</button>
    <button aria-pressed={file} onClick={()=>change(true)}>{t('带到 BrainPilot','Continue in BrainPilot')}</button></nav>
  </header>
  <h2>{file?t('研究提纲','Study outline'):t('核对提问','Review your question')}</h2>
  <p>{file?t('下载 Markdown 或复制提纲，在 BrainPilot 对话中按需提供。不会自动启动分析。','Download Markdown or copy this outline into a BrainPilot chat. No analysis starts automatically.'):
  t('仅带入下方文字，不含文件或方法全文。你发送后，助手读取方法原文仍需另行批准。','Only this text is included. You must send it yourself and approve any request to read the reference.')}</p>
  <textarea readOnly spellCheck={false} ref={field} aria-label={file?t('提纲文字','Outline text'):t('提问文字','Question text')} value={text}/>
  {file&&<label className="bt-method-choice"><input type="checkbox" checked={include} onChange={e=>setInclude(e.target.checked)}/>
    {t('建任务时附上方法名和编号（不附原文）','Include method title and ID in the task, without the text')}</label>}
  <footer>
   <small role="status">{notice||(file?(include?t('问题及方法编号，提交前可修改。','Question and method reference. Edit before submitting.'):t('新任务只带问题，不附文件。','New tasks include the question only.')):!ticket||blocked?t('请自行复制到 DSH，核对后发送。','Paste into DSH and review before sending.'):ticket.existing?t('原文保留，追加到末尾。','Appends after the existing text.'):t('加入后可编辑，需自行发送。','Edit and send it yourself.'))}</small>
   {file&&<button onClick={()=>planStudy(include?plan.goal+t(' 参考方法：',' Reference: ')+plan.reference+t('。未附原文，请勿声称已查阅。','. No source text supplied. Do not claim to have read it.'):plan.goal)}>{t('用此问题建任务','Create task from question')}</button>}
   <button onClick={()=>void copy()}>{file?t('复制提纲','Copy outline'):t('复制提问','Copy question')}</button>
   {file?<button className="np-primary" onClick={save}>{t('下载 Markdown','Download Markdown')}</button>:
    ticket&&!blocked&&<button className="np-primary" onClick={append}>{ticket.existing?t('追加到草稿','Append to draft'):t('加入当前草稿','Add to draft')}</button>}
  </footer>
 </section>
}
