import {Proposal} from './proposal.js'
import type {DraftAction} from '../draft.js'
import {useEffect,useLayoutEffect,useRef,useState,type MutableRefObject} from 'react'
import type {Task} from '../../brainpilot/tasks/contract.js'
import type {NeuroViewerController} from '../controller.js'
import {blank,labelsForStatus,terminal,wording} from './input.js'
import {call,history,taskRecord,type ListItem,type Mode,type Submission} from './service.js'
import {TaskEditor,Confirm} from './editor.js'
import {TaskDetail,moment} from './detail.js'
import {taskStyles} from './theme.js'

type Props={ticket:DraftAction|undefined;controller:NeuroViewerController;zh:boolean;seed:string;back:MutableRefObject<(()=>void)|undefined>}
const pending=new WeakMap<NeuroViewerController,string>()
const recent=new WeakMap<NeuroViewerController,string>()

export function Tasks({controller,zh,seed,back,ticket}:Props){
 const t=wording(zh)
 const [mode,configure]=useState<Mode>()
 const [model,setModel]=useState<string>()
 const [cursor,page]=useState<string>()
 const [next,older]=useState<string>()
 const [unread,lost]=useState(0)
 const [items,list]=useState<ListItem[]>([])
 const [id,select]=useState(seed?'':recent.get(controller)??'')
 const [draft,setDraft]=useState(()=>blank(seed))
 const [kind,setKind]=useState<'pairs'|'plan'>(seed?'plan':'pairs')
 const editing=!!(draft.question||draft.cells.some(c=>c.some(Boolean)))
 const [confirm,preview]=useState<Submission>()
 const [task,display]=useState<Task>()
 const [issue,warn]=useState('')
 const [busy,wait]=useState(false)
 const [stopping,ask]=useState(false)
 const [version,update]=useState(0)
 const [loaded,done]=useState(false)
 const guard=useRef<AbortController|undefined>(undefined)
 const active=useRef(false)
 const root=useRef<HTMLDivElement>(null)
 const front=useRef(true)
 const [unknown,uncertain]=useState(pending.has(controller))
 function show(key:string){
  if(active.current)return
  if(key)recent.set(controller,key);else recent.delete(controller)
  front.current=false
  guard.current?.abort()
  select(key);preview(undefined);display(undefined);ask(false);warn('');update(n=>n+1)
 }
 function refresh(){if(!active.current){warn('');update(n=>n+1)}}
 function include(item:Task){
  list(old=>[item,...old.filter(x=>x.id!==item.id)].sort((a,b)=>b.created-a.created))
  display(item)
 }
 function fail(err:unknown,isStart=false){
   const text=err instanceof Error?err.message:''
   display(undefined)
   if(isStart)uncertain(true)
   warn(isStart?t('未确认提交。请刷新列表核对，勿重复提交。','Submission unconfirmed. Check the list before trying again.'):
    text==='integrity'||text==='invalid'?t('记录或产物校验未通过，已隐藏结果。','Record verification failed. Results hidden.'):
    t('无法核对当前状态。请检查本机连接后重试。','Status unavailable. Check the local connection and retry.'))
 }
 useLayoutEffect(()=>{
  if(confirm||stopping)back.current=()=>{if(!active.current){preview(undefined);ask(false)}}
  else back.current=active.current?()=>{}:undefined
  return ()=>{back.current=undefined}
 },[confirm,stopping,busy,back])
 useLayoutEffect(()=>{
   const node=root.current
   if(confirm||stopping)node?.querySelector<HTMLButtonElement>('button[data-back],.bt-alert button')?.focus()
   else node?.querySelector<HTMLElement>('.bt-page h2')?.focus({preventScroll:true})
 },[id,confirm,stopping])
 useEffect(()=>{
   const track=guard.current=new AbortController()
   const signal=track.signal
   let timer:number|undefined
   async function readList(){
    try{
     const result=await history(controller,signal,cursor)
     if(signal.aborted)return
     list(result.items);older(result.next);lost(result.unavailable);configure(result.mode);setModel(result.model);done(true)
     const token=pending.get(controller)
     if(token){
       const found=result.items.find(m=>m.token===token)
       if(found){pending.delete(controller);uncertain(false);show(found.id);return}
     }
     if(front.current&&!id&&!seed&&!token&&!cursor&&result.items.length){show(result.items[0]!.id);return}
     front.current=false
     if(id)void tick()
    }catch(e){if(!signal.aborted){configure(undefined);done(true);fail(e)}}
   }
   async function tick(){
    try{
      const data=await call(controller,{action:'get',id},signal)
      const next=await taskRecord(data,id)
      if(signal.aborted)return
      include(next)
      if(!terminal(next.status))timer=window.setTimeout(()=>void tick(),next.mode==='local'?180:1100)
      else ask(false)
    }catch(e){if(!signal.aborted)fail(e)}
   }
   void readList()
   return ()=>{track.abort();if(timer)clearTimeout(timer)}
 },[controller,version,id,seed,cursor])
 useEffect(()=>()=>guard.current?.abort(),[])
 async function write(item?:Submission){
   if(active.current||unknown||(!item&&!task))return
   active.current=true;wait(true)
   guard.current?.abort()
   const run=guard.current=new AbortController()
   if(item)pending.set(controller,item.token)
   let next:Task|undefined
   try{
    const response=await call(controller,item?{action:'start',confirm:true,...item}:{action:'cancel',id},run.signal)
    next=await taskRecord(response,item?undefined:id,item)
   }catch(err){if(!run.signal.aborted){
    if(item)preview(undefined)
    fail(err,!!item)
   }}finally{active.current=false;if(!run.signal.aborted)wait(false)}
   if(!run.signal.aborted&&next){
    pending.delete(controller);uncertain(false)
    if(item)setDraft(blank())
    page(undefined);show(next.id);include(next)
   }
 }
 const state=labelsForStatus(t)
 return <div className="bt-root" ref={root}>
  <style>{taskStyles}</style>
  <aside>
   <header><button disabled={busy} className="bt-new" onClick={()=>{page(undefined);show('')}}>{t('＋ 新建任务','+ New task')}</button>
    <button disabled={busy} onClick={refresh} aria-label={t('刷新列表','Refresh tasks')} title={t('刷新列表','Refresh tasks')}>↻</button></header>
   <div className="bt-items">
    {!items.length&&loaded&&<small>{t('提交后，可在这里查看进度和成果。','Tasks and reports will appear here.')}</small>}
    {items.map(item=><button key={item.id} disabled={busy} aria-pressed={item.id===id} onClick={()=>show(item.id)}>
     <span>{item.input.question}</span>
     <small>{item.status==='complete'?t('查看结果','View results'):state[item.status]} · {moment(item.created)}</small>
    </button>)}
   </div>
   {unread>0&&<small role="status">{unread+t(' 条记录损坏，其余可查看。',' damaged entries. Others remain available.')}</small>}
   <div className="bt-pages">
    {cursor&&<button disabled={busy} onClick={()=>{page(undefined);show('')}}>{t('返回最新','Latest')}</button>}
    {next&&<button disabled={busy} onClick={()=>{page(next);show('')}}>{t('较早任务','Earlier')}</button>}
   </div>
  </aside>
  <section className="bt-panel">
   {ticket&&!unknown&&<Proposal controller={controller} t={t} ticket={ticket} editing={editing} busy={busy||!!confirm||stopping} use={question=>{
      setKind('plan');setDraft(prev=>({...prev,question}));show('')
   }}/>}
   {(issue||unknown)&&<div role="alert" className="bt-alert"><span>{issue||t('上次提交状态不明，请刷新列表核对。','Unconfirmed submission. Refresh the list.')}</span>
     <button onClick={refresh}>{t('重新核对','Check again')}</button>
     {unknown&&<button onClick={()=>{pending.delete(controller);uncertain(false);warn('')}}>{t('已核对列表','I checked the list')}</button>}</div>}
   {!loaded?<p role="status">{t('正在读取任务…','Loading tasks…')}</p>:id?task&&id===task.id?
    <TaskDetail task={task} key={id} t={t} stopping={stopping} busy={busy} ask={()=>ask(true)} withdraw={()=>ask(false)} cancel={()=>void write()} inspect={()=>{
     const plan=task.input.kind==='plan'
     setKind(plan?'plan':'pairs')
     setDraft({question:task.input.question,source:task.input.source??'user',cells:plan?blank().cells:task.input.rows.map(r=>[r.id,r.group,r.baseline?.toString()??'',r.followup?.toString()??''])})
     show('')
    }}/>:!issue&&<p role="status">{t('正在核对任务…','Checking task…')}</p>:
    confirm?<Confirm item={confirm} t={t} busy={busy} cancel={()=>preview(undefined)} start={()=>void write(confirm)}/>:
    <TaskEditor mode={unknown?undefined:mode} model={model} t={t} draft={draft} setDraft={setDraft} kind={kind} setKind={setKind} preview={preview}/>}
  </section>
 </div>
}
