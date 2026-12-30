import {useState} from 'react'
import {means} from '../../brainpilot/tasks/paired.js'
import {auditMarkdown,type Task} from '../../brainpilot/tasks/contract.js'
import {Rows} from './editor.js'
import {dataSource,labelsForStatus,terminal,type Words,saveBlob} from './input.js'
import {approved} from './service.js'

export function moment(ts:number){
 const date=new Date(ts)
 const digits=(n:number)=>String(n).padStart(2,'0')
 return digits(date.getMonth()+1)+'/'+digits(date.getDate())+' '+digits(date.getHours())+':'+digits(date.getMinutes())
}
// The download retains the original signed bytes. Project only the known
// labelled sections in the reading pane, leaving digest details in provenance.
function excerpt(report:string,title:string){
  const part=report.split('\n## '+title+' / ')[1]
  return part?.split('\n').slice(1).join('\n').split(/\n(?:## |Researcher · |Response SHA-256)/)[0]?.trim().replace(/\\([\w#*|_+!()\[\].-])/g,'$1')
}
function Document({task,t}:{task:Task;t:Words}){
 const r=task.result!
 const plan=task.input.kind==='plan'
 return <article className="bt-report">
  {plan?[
   ['研究目标','Goal'],['待确认与局限','Open questions and limits'],['设计','Design'],['验证','Checks'],
  ].map(([title,label])=><div key={title}><strong>{t(title!,label!)}</strong><p>{excerpt(r.report,title!)}</p></div>):
  <>
   <h3>{t('完整配对的平均变化','Mean change in complete pairs')}</h3>
   <p>{t('随访减基线，缺失不填零。只作描述，不推断显著性。','Follow-up minus baseline. No imputation or inference.')}</p>
   {r.researcher&&<><h3>{t('研究助手的记录','Researcher’s note')}</h3><p>{excerpt(r.report,'研究助手报告')}</p></>}
   <Rows input={task.input} t={t}/>
  </>}
 </article>
}
function Activity({task,t}:{task:Task;t:Words}){
 const names={system:t('系统','System'),analyst:t('计算','Analysis'),researcher:t('研究','Research'),auditor:t('复核','Review')}
 return <ol className="bt-activity">{task.events.map((e,i)=><li key={i}><small>{moment(e.at).slice(6)}</small><b>{names[e.role]}</b><span>{t(e.zh,e.en)}</span></li>)}</ol>
}
export function TaskDetail({task,t,stopping,cancel,withdraw,ask,busy,inspect}:{task:Task;t:Words;stopping:boolean;cancel:()=>void;withdraw:()=>void;ask:()=>void;busy:boolean;inspect:()=>void}){
 const r=task.result
 const active=!terminal(task.status)
 const plan=task.input.kind==='plan'
 const [image,set]=useState<'ready'|'broken'>()
 const [tab,select]=useState<'report'|'figure'>(plan?'report':'figure')
 const [exportError,warn]=useState(false)
 const local=task.mode==='local'
 const good=approved(task)&&(plan||image==='ready')
 const bad=task.status==='revise'||image==='broken'
 const source=r?.png?'data:image/png;base64,'+r.png:''
 const state=plan&&task.status==='analysis'?t('核对问题','Checking question'):bad?(image==='broken'?t('图表不可用','Invalid figure'):t('待修订','Needs revision')):
  task.status==='complete'?(good?(local?t('本机已核算','Local check complete'):t('复核完成','Review complete')):t('核对文件中','Checking files')):
  task.status==='audit'?t('草稿复核中','Reviewing draft'):labelsForStatus(t)[task.status]
 const notes=(r?.audit?.notes??[]).map(x=>{
   if(x.startsWith('Auditor · '))return x.split(' · ').slice(2).join(' · ')
   const [a,b]=x.split(' / ')
   return b?t(a!,b):x
 })
 const short=task.status==='revise'?t('未通过复核，请勿采用。','Review failed. Do not use this result.'):
  good?(plan?t('研究方案已复核，尚未分析数据。','Study design reviewed. No data analyzed.'):
  local?t('本机按列复算一致，未调用模型。','Local cross-check matched. No model calls.'):t('完整配对数和均值已复算，复核通过。','Counts and means verified. Review passed.')):
  t('草稿，尚未通过复核。','Draft. Review incomplete.')
 function png(){
  if(!r||!good||plan)return
  saveBlob(new Blob([Uint8Array.from(atob(r.png),c=>c.charCodeAt(0))],{type:'image/png'}),'paired-changes.png')
 }
 return <div className="bt-page">
   <header>
    <h2 role="status" className={bad?'bt-problem':''}>{state}</h2>
    <small>{local?t('本机演练 · 未调用模型','Local exercise · No model'):t('委派给 BrainPilot','BrainPilot task')} · {moment(task.created)}</small>
    {active?<button onClick={ask} disabled={busy||stopping}>{t('停止任务','Stop task')}</button>:
     <button onClick={inspect}>{t('以此新建','Use as new')}</button>}
   </header>
   {stopping&&<div className="bt-alert"><span>{t('停止后续步骤？已产生的用量无法撤回。','Stop the remaining steps? Prior usage will not be reversed.')}</span>
     <button onClick={withdraw} disabled={busy}>{t('继续运行','Keep running')}</button>
     <button onClick={cancel} disabled={busy}>{t('确认停止','Confirm stop')}</button></div>}
   <div className="bt-scroll">
    {!r&&<p className="bt-title">{task.input.question}</p>}
    {active&&<small>{t('关闭研究台后仍可继续。宿主关闭会中断未完成的任务。','Closing Lab keeps it running. Stopping DSH interrupts unfinished work.')}</small>}
    {r&&<>
     {task.status==='revise'&&<section className="bt-dispute" role="alert">
       <b>{plan?t('方案需修订','Plan needs revision'):t('按原表复算','Recalculated from the original table')}</b>
       <span>{notes.find(x=>/不符|不一致|不同|修订|disagree|differ|mismatch/i.test(x))??notes.at(-1)}</span>
     </section>}
     {!plan&&<div className="bt-means">{means(task.input.rows).map(x=>
      <div key={x.group}><span>{x.group}</span><strong>{x.mean>0?'+':''}{x.mean}</strong>
       <small>{x.n}/{x.total} {t('完整配对','complete pairs')}</small></div>)}</div>}
     <div className="bt-results">
      {!plan&&<nav>
       <button aria-pressed={tab==='figure'} onClick={()=>select('figure')}>{t('配对图','Paired plot')}</button>
       <button aria-pressed={tab==='report'} onClick={()=>select('report')}>{t('报告','Report')}</button>
      </nav>}
      <small>{short}</small>
     </div>
     {tab==='report'&&<Document task={task} t={t}/>}
     {!plan&&<img className="bt-chart" src={source} hidden={tab!=='figure'} alt={t('分组配对图','Paired changes by group')} onLoad={()=>set('ready')} onError={()=>set('broken')}/>}
     {r.audit&&<details open={bad}><summary>{t('复核意见','Review notes')}</summary>
      {notes.map((x,i)=><p key={i}>{x}</p>)}
      {!plan&&<small>{t('按配对数据和制图清单复核，不依赖模型查看像素。','Checks used the rows and plot data, not model interpretation of pixels.')}</small>}
     </details>}
     <details><summary>{t('原问题和输入','Question and inputs')}</summary><p>{task.input.question}</p>
      {!plan&&<><small>{dataSource(task.input,t)}</small><Rows input={task.input} t={t}/></>}</details>
    </>}
    {(active||!r)?<Activity task={task} t={t}/>:<details><summary>{t('查看分工和进度','View activity and roles')}</summary><Activity task={task} t={t}/></details>}
    {!r&&!plan&&<details><summary>{t('核对原始输入','Review inputs')}</summary><Rows input={task.input} t={t}/></details>}
    {r&&<details><summary>{t('来源和版本','Provenance')}</summary>
      <p>{local?t('本机程序生成并检查。未调用模型。','Local computation and checks without models.'):t('研究和复核分开运行。','Separate research and review steps.')}</p>
      {!plan&&<p>{t('复核依据是配对数据和制图清单，未将图片像素交给模型。','The review uses the rows and plotting data, not image pixels.')}</p>}
      <div className="bt-digests">
       <small>{t('任务','Task')} · {task.id}</small>
       <small>{t('输入','Input')} · {r.inputHash}</small>
       <small>{t('报告','Report')} · {r.reportHash}</small>
       {r.pngHash&&<small>PNG · {r.pngHash}</small>}
       {r.audit&&<small>{t('复核','Review')} · {r.audit.digest}</small>}
       {[r.researcher,r.auditor].map(e=>e&&<small key={e.role}>BrainPilot {e.runtime} · {e.role} · {e.childId}</small>)}
      </div></details>}
   </div>
   {exportError&&<p role="alert">{t('复核记录核对失败。','Could not verify the review record.')}</p>}
   {r?.audit&&<footer><small>{local?t('演练产物，仅供核对。','Exercise output only.'):t('请自行核实分析与结论。','Verify conclusions independently.')}</small>
    <button onClick={()=>void auditMarkdown(task,t('zh','en')==='zh').then(text=>saveBlob(new Blob([text],{type:'text/markdown;charset=utf-8'}),'review.md')).catch(()=>warn(true))}>{t('下载复核记录','Download review')}</button>
    {good&&!plan&&<button onClick={png}>{t('下载配对图','Download PNG')}</button>}
    {good&&<button className="np-primary" onClick={()=>saveBlob(new Blob([r.report],{type:'text/markdown;charset=utf-8'}),plan?'study-plan.md':'paired-report.md')}>{t('下载报告','Download report')}</button>}</footer>}
 </div>
}
