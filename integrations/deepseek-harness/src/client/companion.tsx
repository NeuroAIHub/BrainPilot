import { useEffect, useRef, useState } from 'react'
import type { NeuroViewerController } from './controller.js'
import { readerPair, readerSummary } from '../brainpilot/summary.js'

export type Resource = 'atlas' | 'reader'
const digests = {
  atlas: 'b47ae0b4cd4461ef335f94d23f2e1ccdf3751bf7b13173670f6f8e5bbe47259f',
  reader: '902f2928bfa8d2cae1fc894db2bc495b410978c249c15ff8b02ac271f379dd47',
}
export async function checkDocument(id: Resource, html: string) {
  if (typeof html !== 'string' || !html || html.length > 5_000_000) return false
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(html))
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('') === digests[id]
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const exact = (x: unknown, keys: string): x is Record<string, unknown> => {
  const list = keys.split(' ')
  return !!x && typeof x === 'object' && Object.keys(x).length === list.length && list.every(k => Object.hasOwn(x, k))
}

type Selected = { ids: string[], text: string }
type Job = { requested: Map<string,string>, finish: (ok:boolean) => void }
export function connectReader(port:MessagePort, zh:boolean, ready:()=>void, expire:()=>void, offer:(item?:Selected)=>void) {
  let current:Selected|undefined, job:Job|undefined, alive=true, started=false
  const post=(type:string,id?:string)=>port.postMessage(id ? {type,id} : {type})
  const barrier = (ids:string[],done:()=>void,stale:()=>void) => {
    if (job || !alive) return
    const requested = new Map<string,string>()
    const timer = setTimeout(()=>job?.finish(false),3000)
    job = { requested, finish(ok) {
      clearTimeout(timer)
      job=undefined
      if (alive) {if (ok) done(); else stale()}
    }}
    for(const id of ids){
      const nonce=crypto.randomUUID()
      requested.set(id,nonce)
      port.postMessage({type:'check',id,nonce})
    }
  }
  const release=()=>{
    job?.finish(false)
    current?.ids.forEach(id=>post('release',id))
    current=undefined;offer()
  }
  port.onmessage=({data:m,ports})=>{
    if(!alive || ports.length || !m || typeof m!=='object')return
    if(exact(m,'type') && m.type==='end'){expire();return}
    if(!started){
      if(exact(m,'type') && m.type==='ready'){started=true;ready()}
      return
    }
    const id=m.id
    if(typeof id!=='string'||!uuid.test(id))return
    if(m.type==='expired'&&exact(m,'type id')){
      if(job?.requested.has(id))job.finish(false)
      if(current?.ids.includes(id))release()
      return
    }
    if(m.type==='valid'&&job&&exact(m,'type id nonce')&&typeof m.nonce==='string'&&job.requested.get(id)===m.nonce){
      job.requested.delete(id)
      if(!job.requested.size)job.finish(true)
      return
    }
    let text:string|undefined
    const ids=[id]
    if(m.type==='attach'&&exact(m,'type id value'))text=readerSummary(m.value,zh)
    else if(m.type==='pair'&&exact(m,'type id second left right clock')&&typeof m.second==='string'&&uuid.test(m.second)&&m.second!==id){
      ids.push(m.second);text=readerPair(m.left,m.right,m.clock,zh)
    }else return
    const reject=()=>ids.forEach(key=>post('rejected',key))
    if(!text || job || current)return reject()
    const selection={ids,text}
    barrier(ids,()=>{
      current=selection;ids.forEach(key=>post('ack',key));offer(selection)
    },reject)
  }
  post('start')
  return {
    release,
    review(done:(text:string)=>void){
      const data=current
      if(data)barrier(data.ids,()=>{if(data===current)done(data.text)},release)
    },
    close(){
      alive=false;job?.finish(false);post('end');port.close()
    },
  }
}

export function Companion({controller,zh,id,review}:{
 controller:NeuroViewerController;zh:boolean;id:Resource;review:(s?:string)=>void
}){
  const root=useRef<HTMLDivElement>(null)
  const bridge=useRef<ReturnType<typeof connectReader>|undefined>(undefined)
  const [phase,mark]=useState<'loading'|'ready'|'failed'>('loading')
  const [epoch,reload]=useState(0)
  const [selection,offer]=useState<Selected>()
  const t=(a:string,b:string)=>zh?a:b
  const local=id==='reader'
  useEffect(()=>{
    const outer=root.current!
    const ctrl=new AbortController()
    const frame=document.createElement('iframe')
    const nonce=crypto.randomUUID()
    mark('loading');offer(undefined)
    const timer=setTimeout(fail,30000)
    function stop(){
      clearTimeout(timer);ctrl.abort();bridge.current?.close();bridge.current=undefined;frame.remove()
    }
    function fail(){if(!ctrl.signal.aborted){stop();offer(undefined);review();mark('failed')}}
    function ready(){if(!ctrl.signal.aborted){clearTimeout(timer);mark('ready')}}
    function receive(e:MessageEvent){
      if(ctrl.signal.aborted||!frame.isConnected||!e.isTrusted||e.origin!=='null'||e.source!==frame.contentWindow||
        e.ports.length!==1||!exact(e.data,'type nonce')||e.data.type!=='local-port'||e.data.nonce!==nonce)return
      window.removeEventListener('message',receive)
      bridge.current=connectReader(e.ports[0]!,zh,ready,fail,item=>{
        if(!ctrl.signal.aborted){offer(item);if(!item)review()}
      })
    }
    void controller.companion(id,ctrl.signal).then(async({html})=>{
      if(ctrl.signal.aborted)return
      if(!await checkDocument(id,html))throw Error('Invalid resource')
      if(ctrl.signal.aborted)return
      frame.title=local?'BrainPilot · Local reader':'BrainPilot · Public maps'
      frame.referrerPolicy='no-referrer'
      frame.setAttribute('sandbox',local?'allow-scripts':'allow-scripts allow-downloads')
      if(local){
        frame.name=location.origin+'|'+nonce
        window.addEventListener('message',receive,{signal:ctrl.signal})
      }
      let seen=false
      frame.onload=()=>{if(seen)fail();else if(!local)ready();seen=true}
      frame.onerror=fail
      frame.srcdoc=html
      outer.replaceChildren(frame)
    }).catch(fail)
    const expiry=setTimeout(fail,30*60*1000)
    return ()=>{clearTimeout(expiry);stop()}
  },[controller,id,epoch,zh,review,local])
  return <div className="np-companion">
    <div className="np-resource" ref={root} hidden={phase!=='ready'}/>
    {phase==='loading'&&<div className="np-wait" role="status">{t('正在核对本地资源…','Verifying local resource…')}</div>}
    {phase==='failed'&&<div className="np-wait" role="alert">{t('资源无法核对或已过期，请重新打开。','Resource unavailable or expired. Reopen to continue.')} <button onClick={()=>reload(n=>n+1)}>{t('重试','Retry')}</button></div>}
    <footer>
     <span role="status">{selection?t('摘要已就绪，尚未发送。','Summary ready. Nothing sent.'):local?t('仅本机 · 30 分钟后关闭。「带回」只生成摘要，核对后自行粘贴到对话。','On-device · closes in 30 min. Review the note and paste it into chat yourself.'):
     t('在图库里按图号选图。外链和复制受限，请回研究台查证出处。','Search by ID here. Return to Lab for external links and copying.')}</span>
     {selection&&<><button onClick={()=>bridge.current?.release()}>{t('移除选区','Remove selection')}</button>
      <button className="np-primary" onClick={()=>bridge.current?.review(review)}>{t('核对选区','Review selection')}</button></>}
     <small>BrainPilot 0.4.1 · AGPL-3.0-only</small>
    </footer>
  </div>
}
