import { expect, it, describe } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { normalizeInput, runResearch, verifyResult, type Receipt, type ResearchOptions } from '../src/brainpilot/tasks/index.js'
import { means, recalculate } from '../src/brainpilot/tasks/paired.js'
import { plot } from '../src/brainpilot/tasks/plot.js'
import { verifyTask, auditMarkdown, type TaskInput, type Task, type TaskResult } from '../src/brainpilot/tasks/contract.js'

const input: TaskInput = {kind:'pairs',source:'demo',question:'请保留所有缺失。',rows:[
  {id:'A01',group:'control',baseline:5,followup:6},
  {id:'A02',group:'control',baseline:7,followup:7},
  {id:'B01',group:'treated',baseline:4,followup:7},
  {id:'B02',group:'treated',baseline:6,followup:8},
  {id:'B03',group:'treated',baseline:5,followup:null},
]}
const correct = [{group:'control',n:2,total:2,mean:0.5},{group:'treated',n:2,total:3,mean:2.5}]
const plan:TaskInput={kind:'plan',question:'应如何预先定义 p < 0.05 和 > 100 µV 的质控规则？',rows:[]}
const options = ():ResearchOptions=>({signal:new AbortController().signal,onStage:async()=>{}})
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const wrap=(data:TaskInput,result:TaskResult):Task=>({id:'fixture',token:'fixture',mode:result.researcher?'agent':'local',created:1,updated:2,
  input:data,status:result.audit?(result.audit.ok?'complete':'revise'):'audit',events:[],result})
function fixture(wrong=false,decision='accept',forged=false):NonNullable<ResearchOptions['ask']> {
  return async(role,prompt)=>{
    const plan=JSON.parse(prompt.split('\n').at(-1)!).kind==='plan'
    const auditor=role==='auditor'
    const groups = wrong && !auditor ? [correct[0],{group:'treated',n:3,total:3,mean:0}] : correct
    const answer=JSON.stringify(auditor?{...(plan?{}:{groups}),decision,note:'核对设计与适用条件。'}:
      plan?{goal:'目标',design:'设计',checks:'验证',limits:'局限'}:{groups,note:'PASS'})
    const receipt:Receipt={runtime:'0.4.1',role,sessionId:randomUUID(),taskId:'task_000001',
      childId:role+'-12345678',profile:auditor?'method-reviewer':'evidence-extractor',
      inputHash:hash(prompt),outputHash:hash(forged?'not this answer':answer),
      ...(auditor?{reviewVersion:hash(prompt),reviewStatus:decision==='accept'?'passed' as const:'revise' as const}:{})}
    return {answer,receipt}
  }
}

describe('Bounded paired task inputs',()=>{
  it('normalizes manual input, permits numeric comparisons and rejects unsafe fields',()=>{
    expect(normalizeInput(plan)).toEqual(plan)
    expect(normalizeInput({question:'test',rows:input.rows}).source).toBe('user')
    for (const q of ['','<a>link</a>','https://example.org/', 'file:///private/data','a\u202eb']) {
      expect(()=>normalizeInput({...plan,question:q})).toThrow()
    }
    for(const bad of [{...input,extra:true},{...input,kind:'plan'},{...plan,source:'demo'},
        {...input,rows:[...input.rows,input.rows[0]]},{...input,rows:input.rows.slice(0,2)},
        {...input,rows:input.rows.slice(1).map(r=>({...r,baseline:null}))}]){
      expect(()=>normalizeInput(bad)).toThrow()
    }
    for(const bad of [NaN,Infinity,1e7,0.12345,'5']){
      expect(()=>normalizeInput({...input,rows:[{...input.rows[0],baseline:bad},...input.rows.slice(1)]})).toThrow()
    }
  })
  it('recalculates independent denominators and preserves signed values and ties',()=>{
    expect(means(input.rows)).toEqual(correct)
    expect(recalculate(input.rows)).toEqual(correct)
    const alt=normalizeInput({question:'new',rows:[
      {id:'one',group:'x',baseline:5.0001,followup:5},{id:'two',group:'x',baseline:3,followup:3},
      {id:'three',group:'y',baseline:null,followup:5},{id:'four',group:'y',baseline:0,followup:-2.1},
      {id:'five',group:'z',baseline:-1,followup:1.5}]})
    const expected=[{group:'x',n:2,total:2,mean:-.0001},{group:'y',n:1,total:2,mean:-2.1},{group:'z',n:1,total:1,mean:2.5}]
    expect(means(alt.rows)).toEqual(expected)
    expect(recalculate(alt.rows)).toEqual(expected)
  })
  it('renders a separate baseline marker and no connection for B03, not an imputed zero',()=>{
    const data=plot(input.rows,hash('demo'),'local','demo')
    const width=data.readUInt32BE(16),stride=1+width*3
    const idx=data.indexOf('IDAT')
    const pixels=inflateSync(data.subarray(idx+4,idx+4+data.readUInt32BE(idx-4)))
    const color=(x:number,y:number)=>pixels.readUIntBE(y*stride+1+x*3,3)
    expect(color(520,219+74*4)).toBe(0x3d60bc)
    expect(color(600,219+74*4)).toBe(0xffffff)
    expect(color(600,219)).not.toBe(0xffffff)
    expect(color(730,219)).toBe(0x087e72)
    expect(plot(input.rows,hash('demo'),'local','user').equals(data)).toBe(false)
  })
})
describe('Report, figure and independent review',()=>{
  it('keeps a true draft before review and rejects changes to input, bytes, verdict and output mode',async()=>{
    const stages:string[]=[]
    const result=await runResearch(input,{...options(),onStage:async(s,_e,r)=>{
      stages.push(s)
      if(r) {
        expect(await verifyTask(wrap(input,r))).toBe(true)
        await expect(auditMarkdown(wrap(input,r))).rejects.toThrow()
      }
    }})
    expect(stages).toEqual(['analysis','writing','audit'])
    expect(result.report).toContain('B03 | treated | 5 | NA | NA')
    expect(result.report).toContain('Local demo')
    expect(verifyResult(input,result)).toBe(true)
    expect(await verifyTask(wrap(input,result))).toBe(true)
    expect(await auditMarkdown(wrap(input,result))).toContain(result.pngHash)
    for(const bad of [{...result,report:result.report+'PASS'},{...result,png:result.png.slice(0,-5)},
      {...result,audit:{...result.audit!,notes:['PASS']}},{...result,audit:{...result.audit!,ok:false}}]){
      expect(verifyResult(input,bad)).toBe(false)
      expect(await verifyTask(wrap(input,bad))).toBe(false)
    }
    expect(await verifyTask({...wrap(input,result),mode:'agent'})).toBe(false)
    expect(verifyResult({...input,source:'user'},result)).toBe(false)
  })
  it('refuses numerical contradictions even with an accepting reviewer and a PASS string',async()=>{
    const r=await runResearch(input,{...options(),ask:fixture(true)})
    expect(r.audit?.ok).toBe(false)
    expect(await verifyTask(wrap(input,r))).toBe(true)
    expect(await auditMarkdown(wrap(input,r))).toContain('待修订')
  })
  it('respects a revise decision and does not manufacture an experimental figure for a plan',async()=>{
    const r=await runResearch(plan,{...options(),ask:fixture(false,'revise')})
    expect(r.audit?.ok).toBe(false)
    expect(r.report).toContain('研究方案')
    expect(r.png).toBe('')
    expect(r.pngHash).toBe('')
    expect(await verifyTask(wrap(plan,r))).toBe(true)
    await expect(runResearch(plan,options())).rejects.toThrow()
    await expect(runResearch(input,{...options(),ask:fixture(false,'accept',true)})).rejects.toThrow()
  })
  it('does not run the reviewer after cancellation',async()=>{
    const controller=new AbortController()
    let count=0
    await expect(runResearch(input,{signal:controller.signal,ask:async(...args)=>{ count++;return fixture()(...args) },
      onStage:async status=>{if(status==='audit')controller.abort()}})).rejects.toThrow()
    expect(count).toBe(1)
  })
})
