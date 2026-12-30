import {describe,expect,it} from 'vitest'
import {blank,groups,prepare,training,wording} from '../src/client/tasks/input.js'
import {approved,call,history,taskRecord,type Submission} from '../src/client/tasks/service.js'
import {means} from '../src/brainpilot/tasks/paired.js'

const t=wording(true)
const sample=prepare(training(t),t)
const original:Submission={token:'example',input:sample,mode:'local'}
const initial={...original,id:'a',created:1,updated:1,status:'queued',events:[]}

describe('research input scope and confirmations',()=>{
  it('demonstrates five rows, leaving the missing follow-up absent',()=>{
    expect(sample.source).toBe('demo')
    expect(sample.rows[4]?.followup).toBeNull()
    expect(groups(sample)).toEqual([{name:'control',all:2,valid:2},{name:'treated',all:3,valid:2}])
    expect(means(sample.rows).map(g=>g.mean)).toEqual([.5,2.5])
  })
  it('plans omit any old table and its attribution',()=>{
    expect(prepare(training(t),t,'plan')).toEqual({kind:'plan',question:sample.question,rows:[]})
  })
  it('allows negative observations, 0 and missing entries',()=>{
    const draft={...blank('Compare x > 100 µV and p < 0.05'),cells:[['z','A','0','0.0001'],['y','B','-5.75','-4'],['x','B','NA','']]}
    const input=prepare(draft,t)
    expect(input.source).toBe('user')
    expect(means(input.rows).map(g=>g.mean)).toEqual([.0001,1.75])
    expect(input.rows[2]?.baseline).toBeNull()
  })
  for(const name of ['repeat','unpaired','hidden','range','decimal','single','link','path','empty','count']){
    it('rejects '+name+' before review',()=>{
      const d=training(t)
      if(name==='repeat')d.cells[1]![0]='A01'
      if(name==='unpaired')d.cells[0]![2]=d.cells[1]![2]=''
      if(name==='hidden')d.question='Example\u200b'
      if(name==='range')d.cells[2]![2]='1000001'
      if(name==='decimal')d.cells[1]![3]='0.00001'
      if(name==='single')d.cells=d.cells.slice(0,2)
      if(name==='link')d.question='https://example.org'
      if(name==='path')d.question='see /tmp/not-data.txt'
      if(name==='empty')d.question=' '
      if(name==='count')d.cells=Array(65).fill(d.cells[1])
      expect(()=>prepare(d,t)).toThrow()
    })
  }
})

describe('research task binding',()=>{
 it('rejects unrelated task, mode, proposal or input',async()=>{
   await expect(taskRecord(initial,undefined,original)).resolves.toEqual(initial)
   await expect(taskRecord(initial,'b')).rejects.toThrow()
   for(const changed of [{...initial,token:'x'},{...initial,mode:'agent'},{...initial,input:{...sample,question:'other'}}]){
     await expect(taskRecord(changed,undefined,original)).rejects.toThrow()
   }
 })
 it('does not infer success from text',async()=>{
   const raw={...initial,status:'complete',result:{report:'PASS',audit:{ok:true}}}
   await expect(taskRecord(raw,'a')).rejects.toThrow()
   const queued=await taskRecord(initial,'a')
   expect(approved(queued)).toBe(false)
 })
 it('ignores an old request even when its transport ignores abort',async()=>{
   const cancelled=new AbortController()
   await expect(call({task:async()=>{cancelled.abort();return initial}},{action:'get',id:'a'},cancelled.signal)).rejects.toThrow()
 })
 it('does not infer model availability when the provider is missing',async()=>{
   const f={task:async()=>({mode:'agent',items:[initial]})}
   expect((await history(f,new AbortController().signal)).mode).toBe('unavailable')
 })
})
