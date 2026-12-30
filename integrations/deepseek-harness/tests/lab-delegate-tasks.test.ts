import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { it, expect, afterEach } from 'vitest'
import { TaskStore } from '../src/dsh/tasks.js'
import type { Task } from '../src/brainpilot/tasks/contract.js'
import type { TaskBridge } from '../src/dsh/role-bridge.js'

const dirs:string[]=[]
const stores:TaskStore[]=[]
const makeDir=()=>{const p=realpathSync(mkdtempSync(join(tmpdir(),'bp-task-')));dirs.push(p);return p}
function service(p=makeDir(), engine?:TaskBridge, limit?:number) {
  const store=new TaskStore(p,()=>engine,limit)
  stores.push(store)
  return store
}
afterEach(async()=>{
  for(const store of stores.splice(0))await store.dispose()
  for(const root of dirs.splice(0))rmSync(root,{recursive:true,force:true})
})
const input={kind:'pairs',source:'user',question:'Compare the two paired samples.',rows:[
  {id:'1',group:'a',baseline:2,followup:8},{id:'2',group:'b',baseline:4,followup:3},
]}
const start=()=>({action:'start',token:randomUUID(),input,confirm:true,mode:'local'})
async function wait(store:TaskStore,id:string,status:string) {
  for(let i=0;i<160;i++){
    const t=await store.handle({action:'get',id}) as Task
    if(t.status===status)return t
    await sleep(15)
  }
  throw Error('Task did not reach '+status)
}
it('requires an explicit user action, fixed mode and request token',async()=>{
  const a=service()
  for(const fields of [{token:'x'},{confirm:false},{mode:'agent'},{url:'https://invalid.example'},{input:{kind:'plan',question:'Plan only',rows:[]}}]){
    await expect(a.handle({...start(),...fields})).rejects.toThrow()
  }
  expect(await a.handle({action:'list'})).toMatchObject({items:[]})
})
it('keeps reports separate from summaries and binds repeated requests to the same input',async()=>{
  const p=makeDir(),a=service(p),req=start()
  const [one,two]=await Promise.all([a.handle(req),a.handle(req)]) as Task[]
  expect(two!.id).toBe(one!.id)
  await expect(a.handle({...req,input:{...input,question:'Another question'}})).rejects.toThrow()
  const t=await wait(a,one!.id,'complete')
  expect(t.result?.report).toContain('+6')
  expect(t.result?.report).toContain('-1')
  expect(t.result?.audit?.ok).toBe(true)
  expect(t.result?.png).toMatch(/^iVBOR/)
  const summary=await a.handle({action:'list'})
  expect(JSON.stringify(summary)).not.toContain('iVBOR')
  await a.dispose()
  const reopened=service(p)
  expect(await reopened.handle({action:'get',id:one!.id})).toEqual(t)
  await expect(service().handle({action:'get',id:one!.id})).rejects.toThrow()
})
it('cancels an in-flight role, drains the worker and never starts the audit',async()=>{
  let stopped=false,count=0
  const a=service(makeDir(),{model:'mock/only',ask:async(_r,_p,signal)=>{
    count++
    try{await sleep(5000,undefined,{signal})}finally{stopped=true}
    throw Error()
  }})
  const req={...start(),mode:'agent',model:'mock/only'}
  await expect(a.handle({...req,model:'other'})).rejects.toThrow()
  const t=await a.handle(req) as Task
  await wait(a,t.id,'writing')
  while(!count)await sleep(20)
  expect(await a.handle({action:'cancel',id:t.id})).toMatchObject({status:'cancelled'})
  expect(stopped).toBe(true);expect(count).toBe(1)
  expect(await a.handle(req)).toMatchObject({id:t.id,status:'cancelled'})
})
it('keeps a pending-review draft on orderly shutdown and distinguishes timeout',async()=>{
  const p=makeDir(),a=service(p)
  const t=await a.handle(start()) as Task
  await wait(a,t.id,'audit')
  await a.dispose()
  const saved=await service(p).handle({action:'get',id:t.id}) as Task
  expect(saved.status).toBe('interrupted')
  expect(saved.result?.report).toBeTruthy()
  expect(saved.result?.audit).toBeUndefined()
  const b=service(makeDir(),undefined,10)
  const short=await b.handle(start()) as Task
  expect((await wait(b,short.id,'failed')).result).toBeUndefined()
})
it('paginates across 100 entries, flags one damaged record and allows creating another task',async()=>{
  const p=makeDir()
  await service(p).dispose()
  const db=new DatabaseSync(join(p,'tasks.sqlite'))
  const insert=db.prepare('INSERT INTO jobs VALUES (?,?,?,?,?)')
  db.exec('BEGIN')
  const ids=[]
  for(let i=0;i<108;i++){
    const id=randomUUID(),req=start()
    const body=JSON.stringify({...req,id,status:'cancelled',created:i,updated:i,events:[]})
    insert.run(id,req.token,body,i===103?'bad':createHash('sha256').update(body).digest('hex'),process.pid)
    ids.push(id)
  }
  db.exec('COMMIT');db.close()
  const a=service(p)
  const one=await a.handle({action:'list'}) as {next?:string;items?:unknown[];unavailable?:number}
  expect(one.unavailable).toBe(1)
  expect(one.items).toHaveLength(49)
  const two=await a.handle({action:'list',before:one.next}) as typeof one
  expect(two.items).toHaveLength(50)
  expect((await a.handle({action:'list',before:two.next})as typeof one).items).toHaveLength(8)
  await expect(a.handle({action:'get',id:ids[103]})).rejects.toThrow()
  expect(await a.handle({action:'get',id:ids[0]})).toMatchObject({id:ids[0]})
  expect(await a.handle(start())).toMatchObject({status:'queued'})
})
