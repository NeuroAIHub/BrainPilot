import { expect, it } from 'vitest'
import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import type { WireInteractiveDataset, SignalInteractiveDataset } from '../src/core/types.js'
import { NeuroViewerController } from '../src/client/controller.js'
import { checkDocument, connectReader } from '../src/client/companion.js'
import { viewText } from '../src/client/review.js'
import { demoFile } from '../src/client/demo.js'
import { InteractiveNeuroPreview } from '../src/core/interactive.js'

it('waits for a workspace action and invalidates late arrivals on close', async () => {
  const calls:string[]=[]
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{ release=resolve })
  const rpc={async call(_channel:string, endpoint:string){
    calls.push(endpoint)
    await gate
    return {ok:true,value:{datasetId:'stale'}}
  }} as unknown as ClientConnectionRpc
  const controller=new NeuroViewerController(rpc)
  controller.show()
  expect(calls).toEqual([])
  const loading=controller.open('synthetic-eeg.edf',true)
  controller.hide()
  release()
  await loading
  expect(calls).toEqual(['demo','close'])
  expect(controller.getSnapshot()).toEqual({visible:false,loading:false})
})

it('reads numeric values from the parsed signal without sharing path or trace data', async () => {
  const preview=new InteractiveNeuroPreview({read:async()=>demoFile('synthetic-eeg.edf')!})
  const dataset=await preview.open('private.edf') as SignalInteractiveDataset
  const view={...dataset.view,traces:dataset.view.traces.map(x=>({...x,label:'personal',unit:'secret'}))}
  const active={visible:true,loading:false,dataset,view}
  expect(viewText(active,false)).toContain('160 Hz')
  expect(viewText(active,false)).not.toMatch(/personal|private|secret|samples:/)
  expect(viewText({...active,loading:true},true)).toBeUndefined()
  expect(viewText({...active,error:'access denied'},true)).toBeUndefined()
})

it('keeps numeric image data distinct from grayscale pixels',()=>{
  const dataset={kind:'volume',metadata:{dimensions:[2,3,4,5]}} as unknown as WireInteractiveDataset
  const view={frames:{} as never,cursor:{x:1,y:2,z:3,volume:4},cursorValue:-34.5,timeSeries:{min:-90,max:130,values:[-90,130,-34.5],indices:[0,2,4]}}
  const text=viewText({visible:true,loading:false,dataset,view},true)
  expect(text).toContain('缩放后体素值 -34.5')
  expect(text).toContain('3 / 5')
  expect(text).toContain('单位未核实')
})

it('refuses substituted documents and a sample path outside the fixed pair',async()=>{
  expect(await checkDocument('atlas','<html></html>')).toBe(false)
  expect(await checkDocument('reader','<html></html>')).toBe(false)
  expect(demoFile('../synthetic-eeg.edf')).toBeUndefined()
})

it('requires a matching port reply before selection and rechecks on review',()=>{
  const sent:Array<Record<string,string>>=[]
  let offered=false,visible=false
  const transport={postMessage:(x:Record<string,string>)=>sent.push(x),close:()=>{}}
  const port=transport as unknown as MessagePort
  const bridge=connectReader(port,true,()=>{},()=>{},item=>{offered=!!item})
  const receive=(data:unknown)=>port.onmessage!(new MessageEvent('message',{data}))
  const id=crypto.randomUUID()
  receive({type:'ready'})
  receive({type:'attach',id,value:{source:'local',kind:'spike',unit:1,start:0,end:1,count:3}})
  expect(sent.at(-1)?.type).toBe('check')
  receive({type:'valid',id,nonce:crypto.randomUUID()})
  expect(offered).toBe(false)
  const nonce=sent.at(-1)?.nonce
  receive({type:'valid',id,nonce})
  expect(offered).toBe(true)
  bridge.review(()=>{visible=true})
  receive({type:'valid',id,nonce})
  expect(visible).toBe(false)
  receive({type:'expired',id})
  expect(offered).toBe(false)
  bridge.close()
})
