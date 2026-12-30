import { declined, methodApproval, methodRoutes } from './method-routes.js'
import type {} from '@deepseek-ai/dsh-user-approval'
import { lookupMethod, methodTools } from '../brainpilot/methods.js'
import { loadMethodLibrary } from './companion.js'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-tools'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { brainpilotTools } from '../brainpilot/tools.js'

export const skillNames = ['maps', 'mri', 'eeg', 'nwb', 'review'].map(key => 'brainpilot-' + key)

export function packagedSkill(name: string) {
  if (!skillNames.includes(name)) throw new Error('Unknown packaged workflow')
  const dir = import.meta.url.includes('/src/dsh/') ? '../../skills/' : '../skills/'
  const raw = readFileSync(new URL(dir + name + '/SKILL.md', import.meta.url), 'utf8')
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(raw)
  if (!front?.[1]) throw new Error('Missing skill metadata')
  const fields = parse(front[1]) as Record<string, unknown>
  if (fields.name !== name || typeof fields.description !== 'string' || !fields.description.trim()) {
    throw new Error('Invalid workflow identity')
  }
  const content = raw.slice(front[0].length).trim()
  if (!content) throw new Error('Missing workflow instructions')
  return { name, description: fields.description, content, source: 'bundled', provider: 'brainpilot' }
}

export function registerResearch(ctx: Context, ids?: readonly string[]) {
  const data = loadMethodLibrary()
  const shortcuts = methodRoutes(data, ids)
  const ask = methodApproval(ctx)
  for (const tool of [...brainpilotTools, ...(data ? methodTools(data) : [])]) {
    ctx.tools.register({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      output: { schema: { type: 'string' }, render: (_args, result) => [{ type: 'text', text: String(result) }] },
      async execute(input, exec) {
        exec.signal.throwIfAborted()
        if (tool.name === 'brainpilot_read_method') {
          const id = input && typeof input === 'object' && 'id' in input ? input.id : undefined
          if (typeof id !== 'string' || !lookupMethod(data, id)) return 'Select an exact method ID from the catalogue.'
          if (!await ask(id, exec)) return declined
          exec.signal.throwIfAborted()
        }
        return tool.execute(input)
      },
      isConcurrencySafe: () => tool.name !== 'brainpilot_read_method',
    })
  }
  ctx.inject(['skills'], scoped => {
    for (const skill of [...skillNames.map(packagedSkill), ...shortcuts]) scoped.skills.register(skill)
  })
}
