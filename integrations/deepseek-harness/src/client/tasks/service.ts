import type {NeuroViewerController} from '../controller.js'
import {inputText,verifyTask,type Task,type TaskMode,type TaskInput} from '../../brainpilot/tasks/contract.js'
import {terminal} from './input.js'

export type Mode = TaskMode|'unavailable'
export type ListItem = Pick<Task,'id'|'created'|'updated'|'status'|'mode'|'input'|'token'>
export type Submission={token:string;input:TaskInput;mode:TaskMode;model?:string}
type Fetcher=Pick<NeuroViewerController,'task'>
const phases=['queued','analysis','writing','audit','complete','revise','cancelled','failed','interrupted']
export function isItem(x:unknown):x is ListItem{
 if(!x||typeof x!=='object')return false
 const q=x as Task
 return !!q.id&&typeof q.id==='string'&&typeof q.input?.question==='string'&&Array.isArray(q.input.rows)&&
   ['agent','local'].includes(q.mode)&&Number.isSafeInteger(q.created)&&Number.isSafeInteger(q.updated)&&phases.includes(q.status)
}
export async function call(host:Fetcher, body:Record<string,unknown>, parent:AbortSignal){
 const abort=new AbortController()
 const stop=()=>abort.abort()
 if(parent.aborted)throw Error('stale')
 parent.addEventListener('abort',stop,{once:true})
 const timer=setTimeout(stop,15000)
 try{
  const result=await host.task(body,abort.signal)
  if(abort.signal.aborted)throw Error('expired')
  return result
 }finally{clearTimeout(timer);parent.removeEventListener('abort',stop)}
}
export async function history(host:Fetcher,signal:AbortSignal,before?:string){
 const value=await call(host,{action:'list',...(before?{before}:{})},signal) as {mode:Mode;items:ListItem[];model?:string;next?:string;unavailable?:number}
 if(!Array.isArray(value.items)||!value.items.every(isItem))throw Error('invalid')
 const mode=value.mode??((await call(host,{action:'info'},signal)) as {mode:Mode}).mode
 if(!['local','agent','unavailable'].includes(mode))throw Error('invalid')
 const model=typeof value.model==='string'&&value.model.trim()?value.model:undefined
 return {mode:mode==='agent'&&!model?'unavailable' as const:mode,model,next:value.next,unavailable:value.unavailable??0,items:[...value.items].sort((a,b)=>b.created-a.created)}
}

export async function taskRecord(raw:unknown,id?:string,issued?:Submission):Promise<Task>{
 const result=raw as Task
 if(!isItem(raw)||!Array.isArray(result.events)||id!==undefined&&result.id!==id)throw Error('invalid')
 if(issued&&(issued.token!==result.token||issued.mode!==result.mode||
    (issued.input.kind??'pairs')!==(result.input.kind??'pairs')||inputText(issued.input)!==inputText(result.input)))throw Error('invalid')
 if(result.result||result.status==='complete'||result.status==='revise'){
   if(!await verifyTask(result))throw Error('integrity')
 }
 return result
}
export const approved=(task:Task)=>task.status==='complete'&&task.result?.audit?.ok===true
export const retryable=(task:Task)=>terminal(task.status)&&!approved(task)
