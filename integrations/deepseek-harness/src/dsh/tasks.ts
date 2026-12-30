import { Proposals } from './study-proposal.js'
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, realpathSync, mkdirSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { normalizeInput, runResearch, verifyResult } from '../brainpilot/tasks/index.js'
import type { Task, TaskEvent, TaskStatus } from '../brainpilot/tasks/contract.js'
import { taskBridge } from './role-bridge.js'
import type { TaskBridge } from './role-bridge.js'
import { NeuroPreviewError } from '../core/nifti.js'

const inflight = new Set<TaskStatus>(['queued','analysis','writing','audit'])
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
function requireValid(x: unknown, reason = 'Invalid task request'): asserts x {
  if (!x) throw new NeuroPreviewError(reason, 'INVALID_REQUEST')
}
const sha = (s:string)=>createHash('sha256').update(s).digest('hex')
const notice = (zh:string,en:string): TaskEvent=>({role:'system',at:Date.now(),zh,en})
const interrupted = () => notice('工作台已重启，任务中断。请核对草稿后重新提交。','Host restarted. Review the draft before resubmitting.')
type Stored = Task & { model?: string }
type Row = {id:string, body:string, hash:string, pid:number}
type Job = { cancel:AbortController, finished:Promise<void> }

function safeDirectory(dir:string) {
  const s=lstatSync(dir)
  requireValid(s.isDirectory() && (process.getuid===undefined || (s.uid===process.getuid() && !(s.mode&0o077))))
}

/** Only profile-local storage is used. Neither task IDs nor request fields become paths. */
export class TaskStore {
  private readonly db:DatabaseSync
  private readonly jobs=new Map<string,Job>()
  private closed=false
  constructor(private readonly root:string, private readonly provider:()=>TaskBridge|undefined,
    private readonly deadlineMs=240_000) {
    requireValid(isAbsolute(root) && realpathSync(root)===root)
    safeDirectory(root)
    const file=join(root,'tasks.sqlite')
    for (const suffix of ['', '-journal','-wal','-shm']) {
      const f=file+suffix
      if (existsSync(f)) {
        const stat=lstatSync(f)
        requireValid(stat.isFile() && stat.nlink===1 && (process.getuid===undefined || stat.uid===process.getuid()))
      }
    }
    this.db=new DatabaseSync(file,{allowExtension:false})
    this.db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000; CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, body TEXT NOT NULL, hash TEXT NOT NULL, pid INTEGER NOT NULL)')
    const stale=this.db.prepare("SELECT id FROM jobs WHERE CASE WHEN json_valid(body) THEN json_extract(body,'$.status') IN ('queued','analysis','writing','audit') ELSE 0 END").all()
    for (const {id} of stale) {
      if(typeof id!=='string')continue
      const r=this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) as Row
      let t:Stored
      try { t=this.parse(r) } catch { continue }
      if (!Number.isSafeInteger(r.pid)||r.pid<=1) continue
      if (!inflight.has(t.status)) continue
      try { process.kill(r.pid,0) } catch (err) {
        if ((err as NodeJS.ErrnoException).code==='ESRCH') this.save({...t,status:'interrupted',events:[...t.events,interrupted()]},r.hash)
      }
    }
  }
  private list(before:unknown) {
    requireValid(before===undefined || (typeof before==='string' && /^[1-9][0-9]{0,14}$/.test(before)))
    const rows=this.db.prepare('SELECT rowid AS pos, * FROM jobs WHERE rowid<? ORDER BY rowid DESC LIMIT 51')
      .iterate(before===undefined ? Number.MAX_SAFE_INTEGER : Number(before))
    let unavailable=0, next:string|undefined, last=0
    const items:Omit<Stored,'result'>[]=[]
    for(const record of rows){
      if(items.length+unavailable===50){next=String(last);break}
      last=Number(record.pos)
      try {
        const {result:_, ...summary}=this.parse(record as Row, false)
        items.push(summary)
      } catch { unavailable++ }
    }
    return {items, unavailable,...(next?{next}:{})}
  }
  private parse(r:Row,verify=true) {
    requireValid(r && sha(r.body)===r.hash,'Saved task failed its integrity check.')
    const t=JSON.parse(r.body) as Stored
    requireValid(t.id===r.id && uuid.test(t.id))
    requireValid(uuid.test(t.token) && ['local','agent'].includes(t.mode) && Array.isArray(t.events)
      && ['queued','analysis','writing','audit','complete','revise','cancelled','failed','interrupted'].includes(t.status))
    if(verify && t.result) requireValid(verifyResult(t.input,t.result),'Invalid or outdated draft')
    if (t.status==='complete'||t.status==='revise') {
      requireValid(t.result?.audit && t.result.audit.ok===(t.status==='complete')
        && (t.mode==='local'||(t.result.researcher && t.result.auditor)), 'Invalid report or review.')
    }
    return t
  }
  private get(id:unknown) {
    requireValid(typeof id==='string' && uuid.test(id))
    const r=this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) as Row|undefined
    requireValid(r,'Unknown or expired task')
    return this.parse(r)
  }
  private save(t:Stored, previous?:string) {
    t.updated=Date.now()
    const body=JSON.stringify(t)
    requireValid(body.length<=1_500_000)
    const result=previous
      ? this.db.prepare('UPDATE jobs SET body=?,hash=?,pid=? WHERE id=? AND hash=?').run(body,sha(body),process.pid,t.id,previous)
      : this.db.prepare('INSERT INTO jobs VALUES(?,?,?,?,?)').run(t.id,t.token,body,sha(body),process.pid)
    requireValid(result.changes===1,'Task changed. Refresh the list.')
  }
  private step(id:string,status:TaskStatus,event:TaskEvent,draft?:Task['result']){
    const t=this.get(id)
    requireValid(inflight.has(t.status))
    const previous=sha(JSON.stringify(t))
    t.events.push(event)
    t.status=status
    if (draft) t.result=draft
    this.save(t,previous)
  }
  async handle(p:Record<string,unknown>) {
    requireValid(!this.closed)
    const bridge=this.provider()
    const info=bridge ? {mode:'agent',model:bridge.model} : {mode:'local'}
    switch (p.action) {
      case 'info': return info
      case 'list': return {...info,...this.list(p.before)}
      case 'get': return this.get(p.id)
      case 'cancel': {
        const t=this.get(p.id)
        if (!inflight.has(t.status)) return t
        const job=this.jobs.get(t.id)
        requireValid(job,'Task belongs to another running host.')
        job.cancel.abort()
        await job.finished
        return this.get(t.id)
      }
      case 'start': {
        requireValid(p.confirm===true && typeof p.token==='string' && uuid.test(p.token) &&
          (p.mode==='local'||p.mode==='agent') && Object.keys(p).every(k=>['action','mode','input','token','confirm','model'].includes(k)))
        const input=normalizeInput(p.input)
        requireValid(input.kind!=='plan'||p.mode==='agent','Research plans require a connected assistant.')
        const existing=this.db.prepare('SELECT * FROM jobs WHERE token=?').get(p.token) as Row|undefined
        if(existing){
          const t=this.parse(existing)
          requireValid(t.mode===p.mode && (t.mode==='local'||t.model===p.model) && JSON.stringify(input)===JSON.stringify(t.input),'Conflicting request token')
          return t
        }
        requireValid(this.jobs.size<2,'Task limit reached.')
        requireValid(p.mode==='local'||(bridge && bridge.model===p.model),'Connection changed. Review again.')
        const t:Stored={id:randomUUID(),token:p.token,created:Date.now(),updated:Date.now(),events:[],input,mode:p.mode,status:'queued',
          ...(p.mode==='agent'&&bridge ? {model:bridge.model} : {})}
        this.save(t)
        const cancel=new AbortController()
        const finished=this.execute(t,cancel.signal,p.mode==='agent'?bridge:undefined)
          .finally(()=>this.jobs.delete(t.id))
        this.jobs.set(t.id,{cancel,finished})
        void finished.catch(()=>{}) // A failed persistence check must never report completion.
        return t
      }
      default: throw new NeuroPreviewError('Unknown task action','INVALID_REQUEST')
    }
  }
  private async execute(t:Stored,cancel:AbortSignal,bridge?:TaskBridge) {
    const signal=AbortSignal.any([cancel,AbortSignal.timeout(this.deadlineMs)])
    try {
      await new Promise(resolve=>setImmediate(resolve))
      signal.throwIfAborted()
      const r=await runResearch(t.input,{
        signal,
        ...(bridge?{ask:bridge.ask}:{}),
        onStage:async(status,event,draft)=>{
          signal.throwIfAborted()
          this.step(t.id,status,event,draft)
        },
      })
      signal.throwIfAborted()
      requireValid(verifyResult(t.input,r) && r.audit && (t.mode==='local'||(r.researcher && r.auditor)))
      const ok=r.audit.ok
      this.step(t.id,ok?'complete':'revise',ok?notice('已复核','Review complete'):notice('需要修改','Revision needed'),r)
    } catch {
      const state=cancel.aborted ? (this.closed?'interrupted':'cancelled') : 'failed'
      const message=state==='interrupted'?interrupted():state==='cancelled'?notice('已停止后续处理','Further work stopped'):
        signal.aborted?notice('任务超时','Task timed out'):notice('未能完成研究或复核，请检查引擎与模型。','Check the research engine and model.')
      this.step(t.id,state,message)
    }
  }
  async dispose(){
    if(this.closed)return
    this.closed=true
    const jobs=[...this.jobs.values()]
    for(const job of jobs)job.cancel.abort()
    await Promise.allSettled(jobs.map(j=>j.finished))
    this.db.close()
  }
}

export function taskEndpoint(ctx:Context) {
  const proposals=new Proposals()
  proposals.register(ctx)
  let store:TaskStore|undefined
  return async(p:Record<string,unknown>)=>{
    if(p.action==='proposal'||p.action==='dismiss')return proposals.handle(p)
    try {
      if(!store){
        const profile=ctx.get('profileContext') as {dir?:unknown}|undefined
        requireValid(typeof profile?.dir==='string' && isAbsolute(profile.dir))
        const root=join(realpathSync(profile.dir),'.brainpilot-tasks')
        if(!existsSync(root))mkdirSync(root,{mode:0o700})
        safeDirectory(root)
        store=new TaskStore(root,()=>taskBridge(ctx,root))
        ctx.effect(()=>()=>store?.dispose(),'BrainPilot Lab tasks')
      }
      return await store.handle(p)
    } catch (err) {
      if(p.action==='info'||p.action==='list')return {mode:'unavailable',items:[]}
      throw err
    }
  }
}
