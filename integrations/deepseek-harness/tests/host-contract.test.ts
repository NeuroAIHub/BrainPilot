import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { ConnectionRpcHandler } from '@deepseek-ai/dsh-client-connection'
import { createHash } from 'node:crypto'
import { apply } from '../src/index.js'
import { niftiInt16Fixture } from './fixture.js'

function host() {
  let rpc!: ConnectionRpcHandler
  const tools = new Map<string, ToolDefinition>()
  const skills = new Map<string, unknown>()
  const reads: string[] = []
  let active = true
  let grant = false
  const ctx = {
    tools: { register(t: ToolDefinition) { tools.set(t.name, t) } },
    skills: { register(s: { name: string }) { skills.set(s.name, s) } },
    connection: { rpc: { handle(channel: string, fn: ConnectionRpcHandler) { expect(channel).toBe('/neuro-preview'); rpc = fn } } },
    workspaceRegistry: {
      list: () => active ? [{ title: 'Demo', id: 'demo', defaultEnvironmentId: 'dir1' }] : [],
      environments: { mainDirectory(id: string) { expect(id).toBe('dir1'); return '/fixture' } },
    },
    workingDirectory: { ensure: () => '/fixture' },
    approval: { request: async () => grant ? 'allowed-once' : 'rejected' },
    fs: {
      resolve: async (displayPath: string) => ({ displayPath, targetKey: displayPath.replace('/fixture/link/', '/other/') }),
      contains: (root: { targetKey: string }, target: { targetKey: string }) => target.targetKey.startsWith(root.targetKey + '/') || target.targetKey === root.targetKey,
      processPath: (t: { targetKey: string }) => t.targetKey,
      stat: async () => ({ type: 'file', size: 800 }),
      readBytes: async (t: { targetKey: string }) => { reads.push(t.targetKey); return niftiInt16Fixture() },
    },
    inject: (_deps: string[], fn: (c: unknown) => void) => fn(ctx),
    get: (name: string) => Reflect.get(ctx, name),
  }
  apply(ctx as unknown as Context)
  const env = { agent: {}, signal: new AbortController().signal, callId: 'local' } as unknown as ToolRunContext
  return {
    tools, skills, reads, env, deactivate() { active = false }, allow(enable = true) { grant = enable },
    call(endpoint: string, payload: unknown, kind = 'owner') {
      return rpc(endpoint, payload, env.signal, { principal: { kind } } as Parameters<ConnectionRpcHandler>[3])
    },
  }
}

describe('BrainPilot Lab DSH integration', () => {
  it('keeps public workflows accessible without a project and rejects non-owner RPC', async () => {
    const h = host()
    expect(await h.call('workspaces', {})).toMatchObject({ ok: true, value: [{ id: 'demo', path: '/fixture' }] })
    h.deactivate()
    expect(h.skills.size).toBe(5)
    expect(h.tools.has('brainpilot_compare_maps')).toBe(true)
    expect(await h.call('workspaces', {})).toEqual({ ok: true, value: [] })
    for (const endpoint of ['demo', 'companion', 'browse', 'open', 'skills', 'method']) {
      expect(await h.call(endpoint, {}, 'visitor')).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    }
    expect(await h.call('open', { path: '/fixture/a.nii' })).toMatchObject({ ok: false })
    expect(await h.call('demo', { path: '/fixture/a.nii' })).toMatchObject({ ok: false })
    const opened = await h.call('demo', { path: 'synthetic-eeg.edf' })
    expect(opened).toMatchObject({ ok: true, value: { kind: 'signals' } })
    if (!opened.ok) throw new Error('demo')
    const { datasetId } = opened.value as { datasetId: string }
    expect(await h.call('close', { datasetId })).toEqual({ ok: true, value: { closed: true } })
    expect(h.reads).toEqual([])
  })

  it('does not resolve arbitrary URLs or paths as documents', async () => {
    const h = host()
    for (const id of ['../atlas.html', 'https://example.invalid', '__proto__', null]) {
      expect(await h.call('companion', { id })).toMatchObject({ ok: false })
    }
    for (const [id, expected] of [['reader', '902f2928'], ['atlas', 'b47ae0b4']]) {
      const res = await h.call('companion', { id })
      if (!res.ok) throw new Error('document')
      expect(createHash('sha256').update((res.value as { html: string }).html).digest('hex').slice(0, 8)).toBe(expected)
    }
    expect(h.reads).toEqual([])
  })

  it('rejects traversal and link escapes, then reads only the selected file', async () => {
    const h = host()
    for (const path of ['/fixture/.hidden/file.nii','/other/a.nii','/fixture/link/a.nii','/fixture/../other/a.nii','/fixture/document.txt']) {
      expect(await h.call('open', { path })).toMatchObject({ ok: false })
    }
    expect(await h.call('open', { path: '/fixture/a.nii' })).toMatchObject({ ok: true })
    expect(h.reads).toEqual(['/fixture/a.nii'])
  })

  it('requires one-time approval for local agent tools and does not render paths or pixels for the model', async () => {
    const h = host()
    const tool = h.tools.get('neuro_preview')!
    const args = { path: 'study.nii' }
    await expect(tool.execute(args, h.env)).rejects.toThrow('PREVIEW_UNAVAILABLE')
    expect(h.reads).toEqual([])
    h.allow()
    const value = await tool.execute(args, h.env)
    const rendered = JSON.stringify(tool.output.render(args, value as Parameters<typeof tool.output.render>[1]))
    expect(rendered).toContain('Dimensions:')
    expect(rendered).not.toMatch(/fixture|study|pixels|base64/i)
    expect(h.reads).toEqual(['/fixture/study.nii'])
  })

  it('only shares a specific public method after approval; a later refusal still wins', async () => {
    const h = host()
    const tool = h.tools.get('brainpilot_read_method')!
    const args = { id: '05_EEG_ERP/eeg-preprocessing-pipeline-guide' }
    expect(await tool.execute(args, h.env)).toContain('not shared')
    h.allow()
    expect(await tool.execute(args, h.env)).toContain('AGPL-3.0-only')
    h.allow(false)
    expect(await tool.execute(args, h.env)).toContain('not shared')
    expect(await tool.execute({ id: '../SKILL.md' }, h.env)).toContain('exact method ID')
    expect(h.reads).toEqual([])
  })
})
