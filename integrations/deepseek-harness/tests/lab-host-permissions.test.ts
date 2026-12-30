import { describe, it, expect } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { loadMethodLibrary } from '../src/dsh/companion.js'
import { methodApproval, methodRoutes } from '../src/dsh/method-routes.js'

const eeg = '05_EEG_ERP/eeg-preprocessing-pipeline-guide'
describe('Explicit method shortcuts', () => {
  const data = loadMethodLibrary()
  it('keeps the baseline free of method-specific shortcuts', () => {
    expect(methodRoutes(data, undefined)).toEqual([])
    expect(methodRoutes(data, [])).toEqual([])
  })
  it('registers only the precise ID and never places its reference in an instruction', () => {
    const [one] = methodRoutes(data, [eeg])
    expect(one?.name).toBe('brainpilot-05-eeg-erp-eeg-preprocessing-pipeline-guide')
    expect(one?.content).toContain(eeg)
    expect(one?.content).toContain('brainpilot_read_method')
    expect(one?.content).not.toMatch(/(^---|^#|\.py|\.sh|https:)/m)
  })
  it('bounds the catalogue and distinguishes names across categories', () => {
    const all = (data as {methods:{id:string}[]}).methods.map(x=>x.id)
    const names = all.flatMap(id=>methodRoutes(data,[id])).map(x=>x.name)
    expect(new Set(names).size).toBe(all.length)
    expect(names.every(x=>x.length<=64 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(x))).toBe(true)
    for (const wrong of [null, eeg, ['../'+eeg], [eeg,eeg], all.slice(0,6), ['neural-decoding-analysis'], [true]]) {
      expect(()=>methodRoutes(data, wrong)).toThrow()
    }
  })
})

describe('One approval per open DSH turn', () => {
  function fixture() {
    let turn: number | null = 14
    let count = 0
    let decide = async ()=>'rejected'
    const ctx = {
      get: (s:string) => s==='agents' ? {turnBoundaryOf:()=>({openTurnStartSeq:turn})}
        : {request:()=>{count++;return decide()}},
    }
    const session = {}
    const exec = (s:object=session) => ({agent:{session:s}, signal: new AbortController().signal}) as unknown as ToolRunContext
    return {
      exec, ask:methodApproval(ctx as unknown as Context), count:()=>count,
      set:(x:number|null)=>{turn=x}, allow:()=>{decide=async()=>'allowed-once'},
      delay:()=>{decide=async()=>{turn=19;return 'allowed-once'}},
    }
  }
  it('denies simultaneous and later attempts for every alternative, without a new prompt', async () => {
    const h=fixture()
    expect(await Promise.all([h.ask(eeg,h.exec()),h.ask('another',h.exec())])).toEqual([false,false])
    h.allow()
    expect(await h.ask(eeg,h.exec())).toBe(false)
    expect(await h.ask('another',h.exec())).toBe(false)
    expect(h.count()).toBe(1)
    h.set(15)
    expect(await h.ask(eeg,h.exec())).toBe(true)
    expect(await h.ask(eeg,h.exec())).toBe(false)
    expect(await h.ask(eeg,h.exec({}))).toBe(true)
    expect(h.count()).toBe(3)
  })
  it('does not use a late approval in another turn or ask while idle', async () => {
    const h=fixture()
    h.delay()
    expect(await h.ask(eeg,h.exec())).toBe(false)
    h.set(null)
    expect(await h.ask(eeg,h.exec())).toBe(false)
    expect(h.count()).toBe(1)
  })
})
