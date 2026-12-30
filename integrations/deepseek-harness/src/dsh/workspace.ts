import { isAbsolute, relative, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-fs'
import type { NeuroWorkspaceSummary } from '../core/types.js'

/** A DSH project identifies its directory through an environment, not its title or ID. */
export function workspaceRoots(ctx: Context): NeuroWorkspaceSummary[] {
  // workspaceRegistry exists in Web but not in the stock headless preset.
  // Cordis requires get() for optional services. Never open an unscoped root.
  const registry = typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : ctx.workspaceRegistry
  if (!registry) return []
  return registry.list().flatMap(w => {
    // Older registries put the root directly on the workspace.
    const path = registry.environments?.mainDirectory(w.defaultEnvironmentId)
      ?? ('path' in w && typeof w.path === 'string' ? w.path : undefined)
    return path && isAbsolute(path) ? [{ id: w.id, title: w.title, path }] : []
  })
}

export function visibleRelative(root: string, path: string) {
  if (!isAbsolute(path)) return false
  const rel = relative(root, path)
  return !isAbsolute(rel) && !rel.split(sep).some(part => part.startsWith('.'))
}

export async function resolveInWorkspace(ctx: Context, folder: string, path: string, signal?: AbortSignal) {
  if (!visibleRelative(folder, path)) throw new Error('Requested path is outside the selected workspace')
  const options = signal ? { signal } : undefined
  const root = await ctx.fs.resolve(folder, options)
  const target = await ctx.fs.resolve(path, options)
  if (!ctx.fs.contains(root, target) ||
    (typeof ctx.fs.processPath === 'function' &&
      (!visibleRelative(folder, ctx.fs.processPath(target)) || ctx.fs.processPath(root) !== folder))) {
    throw new Error('Requested path is outside the selected workspace')
  }
  return { root, target }
}
