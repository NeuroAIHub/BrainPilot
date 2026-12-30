import { useRef,useState } from 'react'
import type {TaskInput,TaskMode} from '../../brainpilot/tasks/contract.js'
import {dataSource,groups,labels,emptyRow,prepare,training,saveBlob,sheet,type Draft,type Words} from './input.js'
import type {Mode,Submission} from './service.js'

type Kind='pairs'|'plan'
export function Rows({input,t}:{input:TaskInput;t:Words}){
 return <><p>{groups(input).map(g=>g.name+' '+g.valid+'/'+g.all).join(' · ')} {t('（完整配对）','complete pairs')}</p>
 <table><thead><tr>{labels(t).map(x=><th key={x}>{x}</th>)}</tr></thead>
 <tbody>{input.rows.map(row=><tr key={row.id}><td>{row.id}</td><td>{row.group}</td>
  {[row.baseline,row.followup].map((n,i)=><td key={i}>{n===null?<em>{t('缺失','Missing')}</em>:n}</td>)}
 </tr>)}</tbody></table></>
}

type FormProps={
 t:Words;mode:Mode|undefined;model:string|undefined;draft:Draft;setDraft:(next:Draft)=>void;kind:Kind;setKind:(kind:Kind)=>void
 preview:(item:Submission)=>void
}
export function TaskEditor({t,mode,model,draft,setDraft,kind,setKind,preview}:FormProps){
 const [error,warn]=useState('')
 const [replace,ask]=useState(false)
 const root=useRef<HTMLDivElement>(null)
 const plan=kind==='plan'
 const dirty=draft.question.trim()||draft.cells.some(cells=>cells.some(c=>c.trim()))
 function update(next:Partial<Draft>){warn('');ask(false);setDraft({...draft,...next,...(draft.source==='demo'&&next.source!=='demo'?{source:'adapted' as const}:{})})}
 function fill(){
   setKind('pairs');update(training(t))
 }
 function change(row:number,col:number,value:string){
   update({cells:draft.cells.map((cells,i)=>i===row?cells.map((c,j)=>j===col?value:c):cells)})
 }
 function paste(i:number,j:number,text:string){
   const rows=text.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(line=>line.split('\t'))
   if(j!==0||rows.some(r=>r.length!==4)||rows.length+i>64||text.length>12000){
     warn(t('请从编号列粘贴四列数据，最多 64 行，不含表头。','Paste four columns at the ID field, up to 64 rows without headers.'));return
   }
   const cells=draft.cells.slice()
   rows.forEach((row,index)=>{cells[i+index]=row})
   update({cells})
 }
 function submit(mode:TaskMode){
   try{const input=prepare(draft,t,kind);preview({token:crypto.randomUUID(),input,mode,...(mode==='agent'&&model?{model}:{})})}
   catch(error){warn(error instanceof Error?error.message:t('请检查表格。','Check the table.'))}
 }
 function manual(){
   const data=plan?draft.question:sheet(draft)
   saveBlob(new Blob([data],{type:'text/plain;charset=utf-8'}),'brainpilot-input.txt')
 }
 const columns=labels(t)
 return <div ref={root} className="bt-page">
  <header><h2>{t('新建研究任务','New research task')}</h2>
   <nav>{(['pairs','plan'] as const).map(type=><button key={type} aria-pressed={kind===type} onClick={()=>{setKind(type);ask(false);warn('')}}>
     {type==='pairs'?t('配对分析','Paired changes'):t('研究方案','Study plan')}</button>)}</nav>
  </header>
  <div className="bt-scroll">
   <div className="bt-label"><label htmlFor="bt-purpose">{t('研究问题','Research question')}</label>
    {!plan&&!replace&&<button className="bt-link" onClick={()=>dirty?ask(true):fill()}>{t('填入五鼠示例','Try five mice')}</button>}
   </div>
   {replace&&<div className="bt-label">{t('用示例替换当前问题和数据？','Replace the question and data with an example?')}
    <button onClick={()=>ask(false)}>{t('取消','Cancel')}</button>
    <button onClick={fill}>{t('填入示例','Use example')}</button></div>}
   <textarea id="bt-purpose" spellCheck={false} value={draft.question} rows={2} onChange={e=>update({question:e.target.value})}
    placeholder={plan?t('例如：我准备研究事件相关电位，采集前如何设计对照和质控？','What controls and quality checks should I plan for an ERP study?'):
    t('描述要比较的组和指标，或填入示例开始。','Describe your groups and measure, or start with the example.')}/>
   {plan?<article className="bt-info">
    <h3>{t('只提交问题','Question only')}</h3>
    <p>{t('整理研究目标、设计、验证步骤与局限，另行复核。不会读取聊天、手册正文或文件，也不会生成实测结果。','Plan the goals, design, checks and limits, with a separate review. No chat, method text, files or measured results are included.')}</p>
   </article>:<>
    <div className="bt-label"><b>{dataSource(draft,t)}</b><small>{t('随访减基线 · 仅完整配对计入均值，缺失留空。','Follow-up minus baseline. Complete pairs only. Leave missing values blank.')}</small></div>
    <table><thead><tr>{columns.map(x=><th key={x}>{x}</th>)}<th/></tr></thead>
     <tbody>{draft.cells.map((cells,i)=><tr key={i}>{cells.map((c,j)=>
       <td key={j}><input value={c} inputMode={j>1?'decimal':'text'} aria-label={columns[j]+' '+(i+1)}
        autoComplete="off" spellCheck={false} placeholder={j>1?t('缺失','Missing'):''}
        onPaste={e=>{const str=e.clipboardData.getData('text/plain');if(/[\t\r\n]/.test(str)){e.preventDefault();paste(i,j,str)}}}
        onChange={e=>change(i,j,e.target.value)}/></td>)}
       <td><button className="bt-erase" disabled={draft.cells.length<=2} aria-label={t('删除第 ','Remove row ')+(i+1)+t(' 行','')}
        onClick={()=>update({cells:draft.cells.filter((_,index)=>i!==index)})}>×</button></td>
     </tr>)}</tbody>
    </table>
    <div className="bt-label"><button className="bt-link" disabled={draft.cells.length>=64}
      onClick={()=>{update({cells:[...draft.cells,emptyRow()]});requestAnimationFrame(()=>root.current?.querySelector<HTMLInputElement>('tr:last-child td input')?.focus())}}>
       {t('＋ 添加样本','+ Add sample')}</button>
      <small>{t('2–4 组 · 可从编号列粘贴四列表格，不含表头。','2–4 groups · Paste four columns at ID, without headers.')}</small></div>
   </>}
  </div>
  {error&&<div role="alert">{error}</div>}
  <footer>
    <small>{mode==='agent'?t('请勿填身份信息。下一步核对委派范围。','Omit identifiers. Review the scope next.'):
     mode==='local'&&!plan?t('本机演练 · 不调用模型。仅用去标识化数据。','Local exercise · No model. De-identified data only.'):
     t('引擎未连接。可下载输入，手动在 BrainPilot 继续。','Engine unavailable. Save your inputs to continue manually.')}</small>
    {(mode===undefined||mode==='unavailable'||plan&&mode==='local')&&<button disabled={!dirty} onClick={manual}>{t('保存输入','Save inputs')}</button>}
    {mode&&mode!=='unavailable'&&!plan&&<button className={mode==='local'?'np-primary':''} onClick={()=>submit('local')}>{t('核对本机演练','Review local run')}</button>}
    {mode==='agent'&&<button className="np-primary" onClick={()=>submit('agent')}>{t('核对委派','Review delegation')}</button>}
  </footer>
 </div>
}

export function Confirm({item,t,busy,cancel,start}:{item:Submission;t:Words;busy:boolean;cancel:()=>void;start:()=>void}){
 const plan=item.input.kind==='plan',local=item.mode==='local'
 const [agreed,choose]=useState(false)
 return <div className="bt-page">
  <header><h2>{local?t('核对本机演练','Review local exercise'):t('委派给 BrainPilot','Delegate to BrainPilot')}</h2>
  <b>{plan?t('研究方案','Study plan'):dataSource(item.input,t)}</b></header>
  <div className="bt-scroll">
   <h3>{item.input.question}</h3>
   {!plan&&<Rows input={item.input} t={t}/>}
   <article className="bt-info">
    <strong>{local?t('只在本机演练，不调用模型','Local exercise without model calls'):t('拟调用研究助手和独立复核助手，可能产生费用','The researcher and reviewer may incur model charges')}</strong>
    <p>{local?t('由本机程序生成并检查演练产物，不代表助手的判断。','Local computation and checks only. No model judgment.'):
      plan?t('研究助手收到问题；复核助手另收到方案。请勿包含身份信息。','Only the question and resulting plan will be shared for review. Omit identifiers.'):
       t('研究助手收到问题和全部表格。复核助手另收到计算结果与草稿。仅提交有权处理的去标识化数据。','The question, table, calculated summaries and draft will be shared for review. Only share authorized, de-identified data.')}</p>
    <small>{plan?t('不附数据，不进行实测。','No data or measurements.'):t('只报组内完整配对的平均变化，不做显著性检验。','Group mean changes for complete pairs only, no significance test.')}</small>
    {!local&&<label className="bt-model"><input type="checkbox" checked={agreed} onChange={e=>choose(e.target.checked)}/>{t('用此模型并确认有权提交','Use this model and confirm permission')} · {item.model}</label>}
   </article>
  </div>
  <footer><small>{t('提交后在本机 DSH 留存，关闭面板不会停止任务。','Saved to this DSH host. Closing the panel won’t stop the task.')}</small>
   <button data-back disabled={busy} onClick={cancel}>{t('返回修改','Edit')}</button>
   <button className="np-primary" disabled={busy||!local&&!agreed} onClick={start}>{busy?t('正在提交…','Submitting…'):local?t('开始本机演练','Start local run'):t('确认委派','Confirm delegation')}</button></footer>
 </div>
}
