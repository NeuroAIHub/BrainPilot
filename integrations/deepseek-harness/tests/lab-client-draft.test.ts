import {it,expect} from 'vitest'
import {captureDraft} from '../src/client/draft.js'
function hostFixture(){
 const state={draft:'original',draftRev:1,phase:'plain',attachmentIds:[] as string[],occurrences:[] as string[]}
 const editor={state:{getSnapshot:()=>state},canInsertReferences:()=>true}
 const requests:unknown[]=[]
 const live={id:'a',generation:{},editor,composing:false}
 let notify=()=>{}
 const input={
   for:()=>live.editor,
   requestDraftInitialization:(target:object,options:unknown)=>{
     expect(target).toBe(live.generation)
     requests.push(options)
     return 'applied'
   },
 }
 const scope={get:()=>({input})}
 const list={
   getSnapshot:()=>({byId:{a:{id:live.id,retainedBy:{mainView:1}}}}),
   subscribe:(fn:()=>void)=>{notify=fn;return()=>{notify=()=>{}}}
 }
 const host={get:()=>({list,scope:()=>scope,binding:()=>live.generation})}
 return {live,state,requests,capture:()=>captureDraft(host,()=>live.composing),notify:()=>notify()}
}
it('appends one reviewed text at most once, including a host with proxy service wrappers',()=>{
 const fixture=hostFixture(),ticket=fixture.capture()
 expect(ticket?.existing).toBe(true)
 expect(ticket?.append('request')).toBe(true)
 expect(ticket?.append('request')).toBe(false)
 expect(fixture.requests).toEqual([{prompt:'request',whenDraftExists:'append'}])
})
it('does not append a second copy already present',()=>{
 const f=hostFixture()
 expect(f.capture()?.append('original')).toBe(false)
 expect(f.requests).toHaveLength(0)
})
it('keeps confirmation bound to the original main session through a round trip',()=>{
 const f=hostFixture(),ticket=f.capture()
 let revoked=false
 const stop=ticket!.watch(()=>{revoked=true})
 f.live.id='b';f.notify()
 f.live.id='a';stop()
 expect(revoked).toBe(true)
 expect(ticket?.append('question')).toBe(false)
 expect(f.requests).toHaveLength(0)
})
for(const cause of ['attachment','chip','sending','adjudicating','claim','revision','binding','editor','ime','forbidden']){
 it('keeps '+cause+' out of a stale draft transition',()=>{
  const f=hostFixture(),ticket=f.capture()
  const {state,live}=f
  expect(ticket).toBeDefined()
  if(cause==='attachment')state.attachmentIds.push('ready')
  else if(cause==='chip')state.occurrences.push('reference')
  else if(cause==='binding')live.generation={}
  else if(cause==='editor')live.editor={...live.editor}
  else if(cause==='revision')state.draftRev++
  else if(cause==='ime')live.composing=true
  else if(cause==='forbidden')live.editor.canInsertReferences=()=>false
  else state.phase=cause
  expect(ticket!.append('question')).toBe(false)
  if(cause==='attachment'||cause==='ime')expect(f.capture()).toBeUndefined()
  expect(f.requests).toHaveLength(0)
 })
}
it('works without draft access',()=>expect(captureDraft({get:()=>undefined})).toBeUndefined())
