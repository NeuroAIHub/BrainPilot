import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type {NeuroViewerController} from './controller.js'
import {Companion, type Resource} from './companion.js'
import type { DraftAction } from './draft.js'
import { Tasks } from './tasks/tasks.js'
import { Methods } from './methods.js'
import {Sources, translate} from './research.js'
import {viewText} from './review.js'
import {labCss} from './styles.js'
import { Viewer, WorkspaceFilePicker, NeuroPreviewerLogo, workbenchCss } from './workbench.js'

type Page='tasks'|'home'|Resource|'methods'|'picker'|'preview'
type Props={controller:NeuroViewerController;draft:()=>DraftAction|undefined}

export function NeuroWorkbench({controller,draft}:Props){
 const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot)
 return state.visible?<Lab controller={controller} draft={draft}/>:null
}
function Lab({controller,draft}:Props){
 const [ticket,setTicket]=useState(draft)
 const [fromMethod,carry]=useState('')
 const taskBack=useRef<(()=>void)|undefined>(undefined)
 const [topic,setTopic]=useState('')
 const methodBack=useRef<(()=>void)|undefined>(undefined)
 useEffect(()=>ticket?.watch(()=>setTicket(undefined)),[ticket])
 const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot)
 const [screen,go]=useState<Page>(state.loading?'preview':'home')
 const [zh,language]=useState(()=>/^zh/i.test(document.documentElement.lang||navigator.language))
 const [text,review]=useState<string>()
 const [sample,set]=useState('')
 const [exit,confirm]=useState(false)
 const root=useRef<HTMLDialogElement>(null)
 const last=useRef<HTMLElement|null>(null)
 const previous=useRef<HTMLElement|null>(null)
 const t=translate(zh)
 const dataset=state.dataset
 const page=dataset?'preview':screen
 const reader=page==='reader'
 const remove=()=>{review(undefined);confirm(false);controller.clear();go('home');set('')}
 const close=()=>{controller.hide()}
 const [closing,back]=useState(false)
 function leave(all:boolean){
  if(text!==undefined){review(undefined);return}
  if(exit){confirm(false);return}
  if(!all&&page==='tasks'&&taskBack.current){taskBack.current();return}
  if(!all&&page==='tasks'&&fromMethod){carry('');go('methods');return}
  if(!all&&page==='methods'&&methodBack.current){methodBack.current();return}
  if(reader){back(all);confirm(true);return}
  if(all||page==='home')close();else remove()
 }
 function enter(next:Page,demo=''){
   last.current=document.activeElement as HTMLElement
   carry('');go(next);set(demo)
   if(next==='picker')void controller.loadWorkspaces()
   else if(demo)void controller.open(demo,true)
 }
 useLayoutEffect(()=>{
   const dialog=root.current!
   dialog.showModal()
   return ()=>{dialog.close()}
 },[])
 useLayoutEffect(()=>{
   if(text!==undefined||exit){
    previous.current=document.activeElement as HTMLElement
    root.current?.querySelector<HTMLElement>('.bp-review textarea,.bp-review button')?.focus()
   }else if(previous.current?.isConnected){
     previous.current.focus();previous.current=null
   }else if(page==='home'&&last.current?.isConnected)last.current.focus()
   else root.current?.querySelector<HTMLElement>('.bp-header button')?.focus({preventScroll:true})
 },[page,text,exit])
 useEffect(()=>{
   const el=root.current!
   const hold=(e:KeyboardEvent)=>{
    if(e.key==='Escape'&&!e.isComposing){
     e.stopPropagation();e.preventDefault()
     const picker=root.current?.querySelector<HTMLButtonElement>('.np-picker-title button')
     if(picker&&!text)picker.click();else leave(false)
    }
   }
   el.addEventListener('keydown',hold)
   return ()=>el.removeEventListener('keydown',hold)
 })
 const file=page==='preview'&&dataset
 const header=page==='tasks'?t('研究任务','Research tasks'):reader?t('打开本机数据','Local files'):page==='atlas'?t('公开脑图','Public maps'):page==='methods'?t('技能与方法','Skills & methods'):page==='picker'?t('工作区文件','Workspace files'):file?
   state.demo?t('合成演示','Synthetic sample'):t('工作区预览','Workspace preview'):t('研究台','Research workspace')
 const note=viewText(state,zh)
 return <dialog onKeyDown={e=>e.stopPropagation()} ref={root} className="np-lab" aria-label="BrainPilot Lab" onCancel={e=>{e.preventDefault();leave(false)}}>
  <style>{workbenchCss+labCss}</style>
  <div className="bp-inner" inert={text!==undefined||exit}>
   <header className="bp-header">
    {page==='home'?<NeuroPreviewerLogo/>:<button onClick={()=>leave(false)}>← {page==='tasks'&&fromMethod?t('方法','Methods'):t('研究台','Lab')}</button>}
    <strong>BrainPilot Lab</strong>
    <span className="bp-sub">{header}</span>
    <span style={{flex:1}}/>
    {page==='home'&&<small>{t('DeepSeek Harness 独立社区插件','Independent DeepSeek Harness plugin')}</small>}
    {file&&<button disabled={!note} onClick={()=>review(note)}>{t('核对摘要','Review summary')}</button>}
    {page==='home'&&<button onClick={()=>language(x=>!x)}>{zh?'English':'中文'}</button>}
    <button aria-label={t('返回对话','Return to chat')} title={t('返回对话','Return to chat')} onClick={()=>leave(true)}>×</button>
   </header>
   <main className="bp-home" hidden={page!=='home'}>
    <nav className="bp-actions">
     <button className="np-primary" onClick={()=>enter('atlas')}>{t('公开脑图','Public maps')}</button>
     <button onClick={()=>enter('reader')}>{t('打开本机数据','Local files')}</button>
     <button onClick={()=>enter('picker')}>{t('工作区文件','Workspace files')}</button>
     <button onClick={()=>enter('methods')}>{t('技能与方法','Skills & methods')}</button>
     <button className="bp-task-launch" onClick={()=>enter('tasks')}>{t('研究任务','Research tasks')}</button>
     <span style={{flex:1}}/><small>{t('无需文件','Try a sample')}</small>
     <button onClick={()=>enter('preview','synthetic-motion.nii')}>{t('试用 4D 影像','Try 4D MRI')}</button>
     <button onClick={()=>enter('preview','synthetic-eeg.edf')}>{t('试用脑电','Try EEG')}</button>
    </nav>
    <Sources zh={zh} review={review}/>
   </main>
   {(page==='atlas'||reader)&&<Companion controller={controller} zh={zh} id={reader?'reader':'atlas'} review={review}/>}
   {page==='tasks'&&<Tasks controller={controller} zh={zh} seed={fromMethod} ticket={ticket} back={taskBack}/>}
   {page==='methods'&&<Methods planStudy={question=>{carry(question);go('tasks')}} controller={controller} zh={zh} topic={topic} changeTopic={setTopic} ticket={ticket} close={close} back={methodBack}/>}
   {page==='picker'&&<WorkspaceFilePicker zh={zh} controller={controller} cancellable onCancel={remove}/>}
   {page==='preview'&&(file?<Viewer controller={controller} key={file.datasetId} zh={zh}/>:<div className="np-wait">
     {state.error?<><span role="alert">{t('无法打开数据。请检查工作区权限或文件格式。','Cannot open this dataset. Check access and format.')}</span>
      {sample&&<button onClick={()=>void controller.open(sample,true)}>{t('重试','Retry')}</button>}
      <button onClick={remove}>{t('返回研究台','Back to Lab')}</button></>:t('正在打开…','Opening…')}
   </div>)}
  </div>
  {exit?<div className="bp-mask"><section className="bp-review" role="alertdialog" aria-label={t('关闭本机数据','Close local files')}>
    <h2>{t('关闭本机数据？','Close local files?')}</h2>
    <p>{t('离开后清除本次选区，原文件不变。','This clears local selections. Original files stay unchanged.')}</p>
    <nav><button onClick={()=>confirm(false)}>{t('继续查看','Keep viewing')}</button>
     <button onClick={closing?close:remove}>{t('关闭数据','Close files')}</button></nav>
   </section></div>:text!==undefined&&<Review text={text} zh={zh} close={()=>review(undefined)}/>}
 </dialog>
}
function Review({text,zh,close}:{text:string;zh:boolean;close:()=>void}){
 const t=translate(zh),field=useRef<HTMLTextAreaElement>(null)
 const [copied,notice]=useState('')
 async function copy(){
  try{
   await navigator.clipboard.writeText(text)
   notice(t('已复制，粘贴到对话后发送。','Copied. Paste into chat and send when ready.'))
  }catch{
   field.current?.focus();field.current?.select()
   notice(t('无法自动复制。已全选，请按 ⌘C 或 Ctrl+C。','Text selected. Press ⌘C or Ctrl+C to copy.'))
  }
 }
 function save(){
  const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}))
  const a=document.createElement('a');a.href=url;a.download='brainpilot-note.txt';a.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
 }
 return <div className="bp-mask"><section className="bp-review" role="region" aria-label={t('核对摘要','Review summary')}>
   <h2>{t('核对摘要','Review summary')}</h2>
   <p>{t('仅在本页查看。需要提问时，请自行复制到 DSH 对话，核对后再发送。','Nothing has been sent. Copy into DSH chat yourself and review before sending.')}</p>
   <textarea readOnly ref={field} aria-label={t('摘要文字','Summary text')} value={text}/>
   {copied&&<small role="status">{copied}</small>}
   <nav><button onClick={close}>{t('返回','Back')}</button>
    <button onClick={()=>{field.current?.focus();field.current?.select()}}>{t('全选文字','Select text')}</button>
    <button onClick={save}>{t('下载摘要','Download summary')}</button>
    <button className="np-primary" onClick={()=>void copy()}>{t('复制摘要','Copy summary')}</button>
   </nav>
 </section></div>
}
