import { expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { Proposals } from '../src/dsh/study-proposal.js'

function fixture(){
  let tool!:ToolDefinition
  let allow=false,count=0,turn=1,time=100
  const session={id:'test-a'}
  const ctx={
    tools:{register(t:ToolDefinition){tool=t}},
    connection:{}, agents:{turnBoundaryOf:()=>({openTurnStartSeq:turn})},
    approval:{request:async()=>{count++;return allow?'allowed-once':'rejected'}},
    get:(s:string)=>Reflect.get(ctx,s),
  }
  const proposals=new Proposals(()=>time)
  proposals.register(ctx as unknown as Context)
  return {
    ask:(q:unknown)=>tool.execute(q,{agent:{session},signal:new AbortController().signal} as unknown as ToolRunContext),
    read:(sessionId='test-a')=>proposals.handle({action:'proposal',sessionId}),
    advance:()=>{time+=600001;turn++},count:()=>count,allow:()=>{allow=true;turn++},
    dismiss:(id:string,sessionId:string)=>proposals.handle({action:'dismiss',sessionId,id}),
  }
}

it('requires a single yes and limits retrieval, disposal and expiry to the originating conversation', async()=>{
  const f=fixture(),q={question:'Plan a quality check for EEG'}
  expect(await f.ask(q)).toContain('No proposal')
  expect(await f.ask(q)).toContain('No proposal')
  expect(f.count()).toBe(1)
  expect(f.read()).toEqual({})
  f.allow()
  expect(await f.ask(q)).toContain('No research task started')
  const item=f.read().proposal!
  expect(item.question).toBe(q.question)
  expect(f.read('test-b')).toEqual({})
  expect(f.dismiss(item.id,'test-b')).toEqual({dismissed:false})
  expect(f.dismiss('stale','test-a')).toEqual({dismissed:false})
  expect(f.read().proposal).toEqual(item)
  f.advance()
  expect(f.read()).toEqual({})
  expect(await f.ask(q)).toContain('held')
  expect(f.dismiss(f.read().proposal!.id,'test-a')).toEqual({dismissed:true})
  expect(f.read()).toEqual({})
})
it('never authorizes paths or extra options, even with a cooperative answerer',async()=>{
  const f=fixture()
  f.allow()
  for (const value of [{question:'open /etc/passwd'},{question:'https://invalid.example'},{question:'task',submit:true},{question:'cmd',model:'x'}]){
    expect(await f.ask(value)).toContain('No proposal')
  }
  expect(f.count()).toBe(0)
})
