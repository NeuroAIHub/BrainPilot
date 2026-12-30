import {useEffect,useRef,useState} from 'react'
import type {NeuroViewerController} from '../controller.js'
import type {DraftAction} from '../draft.js'
import {safeText} from '../../brainpilot/tasks/paired.js'
import {call} from './service.js'
import type {Words} from './input.js'

interface Candidate {id:string;question:string;expires:number}
type Props={controller:NeuroViewerController;ticket:DraftAction;t:Words;busy:boolean;editing:boolean;use:(question:string)=>void}
export function Proposal({controller,ticket,t,busy,editing,use}:Props){
 const [item,offer]=useState<Candidate>()
 const [note,tell]=useState('')
 const [confirm,ask]=useState(false)
 const [waiting,lock]=useState(false)
 const gate=useRef<AbortController|undefined>(undefined)
 const epoch=useRef(0)
 const entered=useRef(false)
 async function query(signal:AbortSignal){
  const row=await call(controller,{action:'proposal',sessionId:ticket.sessionId},signal) as {proposal?:Candidate}
  const q=row.proposal
  if(!ticket.valid()||!q||!safeText(q.question,600)||!q.id||!Number.isSafeInteger(q.expires)||Date.now()>=q.expires)return
  return q
 }
 useEffect(()=>{
  const run=gate.current=new AbortController()
  void query(run.signal).then(q=>{if(!run.signal.aborted)offer(q)}).catch(()=>{/* A proposal is optional. */})
  return ()=>{run.abort();epoch.current++}
 },[controller,ticket])
 useEffect(()=>{
  if(!item)return
  const timer=setTimeout(()=>{epoch.current++;offer(undefined);tell(t('临时提议已过期。','Proposal expired.'))},Math.max(0,item.expires-Date.now()))
  return ()=>clearTimeout(timer)
 },[item])
 async function act(accept:boolean){
  const run=gate.current
  if(!item||!run||busy||entered.current||!ticket.valid())return
  if(accept&&editing&&!confirm){ask(true);return}
  const generation=epoch.current
  entered.current=true;lock(true)
  const valid=()=>!run.signal.aborted&&generation===epoch.current&&ticket.valid()&&item.expires>Date.now()
  try{
    if(accept){
      const next=await query(run.signal)
      if(!valid())return
      if(next?.id!==item.id||next.question!==item.question){
       offer(undefined);tell(t('提议已变化或过期，请重新打开任务。','Proposal changed or expired. Reopen tasks.'));return
      }
    }
    const receipt=await call(controller,{action:'dismiss',sessionId:ticket.sessionId,id:item.id},run.signal) as {dismissed:boolean}
    if(!valid())return
    if(!receipt?.dismissed)throw Error()
    offer(undefined);tell('')
    if(accept)use(item.question)
  }catch{
    if(valid())tell(t('未能核实提议。请重试。','Could not confirm the proposal. Try again.'))
  }finally{entered.current=false;if(!run.signal.aborted)lock(false)}
 }
 if(!item)return note?<small role="status">{note}</small>:null
 return <div className="bt-offer">
  <div><b>{t('当前对话的提议 · 尚未提交','Proposal from this chat · Not submitted')}</b><p>{item.question}</p>
   {note&&<small role="alert">{note}</small>}</div>
  {confirm&&<small>{t('用提议替换当前问题？','Replace this question?')}</small>}
  <button disabled={busy||waiting} onClick={()=>confirm?ask(false):void act(false)}>{confirm?t('取消','Cancel'):t('放弃','Discard')}</button>
  <button disabled={busy||waiting} onClick={()=>void act(true)}>{confirm?t('确认替换','Replace'):t('载入提议','Use question')}</button>
 </div>
}
