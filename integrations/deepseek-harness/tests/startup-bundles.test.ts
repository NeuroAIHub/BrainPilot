import type { Context } from '@deepseek-ai/cordis'
import { describe, it, expect, vi } from 'vitest'
import { apply } from '../src/index.js'

const old = '@brainpilot/dsh-neuro-previewer'
const lab = '@brainpilot/dsh-lab'
function start(bundles?: string[]) {
  const registration = vi.fn()
  const warn = vi.fn()
  const ctx = {
    get: (name: string) => name === 'profileContext' && bundles ? { startedBundles: bundles } : undefined,
    logger: { warn },
    inject: registration,
    tools: { register: registration },
  }
  apply(ctx as unknown as Context)
  return { registration, warn }
}

describe('DSH startup bundle selection', () => {
  it('declines to register anything when the old bundle also started in either order', () => {
    for (const bundles of [[old, lab], [lab, old]]) {
      const {registration, warn} = start(bundles)
      expect(registration).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0]![0]).toContain(old)
    }
  })
  it('allows standalone use and normal startup after the old bundle is deselected and the host restarted', () => {
    for (const bundles of [undefined, [], [lab], [old + '-other', lab]]) {
      const {registration, warn} = start(bundles)
      expect(registration).toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
    }
  })
})
