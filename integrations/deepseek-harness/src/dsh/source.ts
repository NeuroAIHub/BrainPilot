import { workspaceRoots, resolveInWorkspace, visibleRelative } from './workspace.js'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-fs'
import type { BinarySource } from '../core/types.js'

export class DshBinarySource implements BinarySource {
  constructor(
    private readonly ctx: Context,
    private readonly maxFileBytes: number,
  ) {}

  async read(path: string, signal?: AbortSignal): Promise<Uint8Array> {
    // The full host injects workspaceRegistry. A standalone adapter can
    // instead supply its own restricted filesystem, with no directory API.
    const roots = typeof this.ctx.get === 'function' || this.ctx.workspaceRegistry
      ? workspaceRoots(this.ctx) : undefined
    const workspace = roots?.find(root => visibleRelative(root.path, path))
    if (roots && !workspace) throw new Error('Select a file from an available workspace')
    const target = workspace
      ? (await resolveInWorkspace(this.ctx, workspace.path, path, signal)).target
      : await this.ctx.fs.resolve(path, signal ? { signal } : undefined)
    const info = await this.ctx.fs.stat(target, signal)
    if (info === undefined) throw new Error(`File not found: ${path}`)
    if (info.type !== 'file') throw new Error(`Not a regular file: ${path}`)
    if (info.size !== undefined && info.size > this.maxFileBytes) {
      throw new Error(`File is ${info.size} bytes; limit is ${this.maxFileBytes} bytes`)
    }
    return this.ctx.fs.readBytes(target, signal, this.maxFileBytes)
  }
}
