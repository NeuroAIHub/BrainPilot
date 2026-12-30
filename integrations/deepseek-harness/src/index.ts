import { registerResearch } from './dsh/research.js'
import { resolve } from 'node:path'
import { resolveInWorkspace } from './dsh/workspace.js'
import type {} from '@deepseek-ai/dsh-working-directory'
import { Buffer } from 'node:buffer'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-fs'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { InferValue } from '@deepseek-ai/dsh-tools'
import { NeuroPreviewError } from './core/nifti.js'
import { InteractiveNeuroPreview } from './core/interactive.js'
import { NeuroPreview } from './core/preview.js'
import type { CorePreviewDocument, PreviewDocument, SliceAxis } from './core/types.js'
import { DshBinarySource } from './dsh/source.js'
import { registerNeuroPreviewRpc } from './dsh/rpc.js'
import { WorkspaceFileBrowser } from './dsh/workspace-browser.js'
import type {} from '@deepseek-ai/dsh-workspace'

export * from './core/nifti.js'
export * from './core/edf.js'
export * from './core/brainvision.js'
export * from './core/eeglab.js'
export * from './core/nwb.js'
export type * from './core/signal-adapter.js'
export * from './core/interactive.js'
export * from './core/preview.js'
export type * from './core/types.js'

export const name = 'neuro-previewer'
export const inject = ['tools', 'fs']

export interface Config {
  /** Optional exact method IDs. The default exposes only the five bundled domains. */
  readonly methodSkillIds?: readonly string[]
  readonly maxFileBytes?: number
  readonly maxSlicePixels?: number
  readonly maxOpenDatasets?: number
  readonly maxTimeSeriesPoints?: number
}

const DEFAULT_MAX_FILE_BYTES = 256 * 1024 * 1024
const DEFAULT_MAX_SLICE_PIXELS = 4_194_304

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: true,
  properties: {
    kind: { type: 'string', required: true },
    format: { type: 'string', required: true },
    path: { type: 'string', required: true },
    metadata: { type: 'object', required: true, additionalProperties: true },
    frame: { type: 'object', required: true, additionalProperties: true },
    warnings: { type: 'array', required: true, items: { type: 'string' } },
  },
} as const

type ToolPreviewValue = InferValue<typeof OUTPUT_SCHEMA>

function positiveInteger(value: number | undefined, fallback: number, name: string): number {
  const resolved = value ?? fallback
  if (!Number.isSafeInteger(resolved) || resolved < 1) throw new Error(`${name} must be a positive integer`)
  return resolved
}

function toWire(document: CorePreviewDocument): PreviewDocument {
  const { pixels, ...frame } = document.frame
  return {
    ...document,
    frame: {
      ...frame,
      pixelsBase64: Buffer.from(pixels).toString('base64'),
    },
  }
}

function summary(value: PreviewDocument): string {
  const dims = value.metadata.dimensions.join(' × ')
  const voxel = value.metadata.voxelSize.slice(0, 3).map(item => item.toFixed(3)).join(' × ')
  return [
    'NIfTI-1 preview',
    `Dimensions: ${dims}`,
    `Voxel size: ${voxel}`,
    `Datatype: ${value.metadata.datatype} (${value.metadata.bitpix} bit)`,
    `View: ${value.frame.axis} slice ${value.frame.index}, volume ${value.frame.volume}`,
    `Intensity: ${value.frame.intensityMin} … ${value.frame.intensityMax}`,
    ...(value.warnings.length ? ['Check warnings in the local viewer.'] : []),
  ].join('\n')
}

export function apply(ctx: Context, config: Config = {}): void {
  // Launcher snapshot only. A hot install still needs an explicit preflight check.
  const profile = ctx.get?.('profileContext') as { startedBundles?: readonly string[] } | undefined
  const previous = '@brainpilot/dsh-neuro-previewer'
  if (Array.isArray(profile?.startedBundles) && profile.startedBundles.includes(previous)) {
    ctx.logger.warn(`BrainPilot Lab skipped registration because ${previous} was selected at startup. Keep only one bundle enabled and restart DSH.`)
    return
  }

  const maxFileBytes = positiveInteger(config.maxFileBytes, DEFAULT_MAX_FILE_BYTES, 'maxFileBytes')
  const maxSlicePixels = positiveInteger(config.maxSlicePixels, DEFAULT_MAX_SLICE_PIXELS, 'maxSlicePixels')
  const maxOpenDatasets = positiveInteger(config.maxOpenDatasets, 2, 'maxOpenDatasets')
  const maxTimeSeriesPoints = positiveInteger(config.maxTimeSeriesPoints, 1024, 'maxTimeSeriesPoints')
  const source = new DshBinarySource(ctx, maxFileBytes)
  const preview = new NeuroPreview(source, { maxFileBytes, maxSlicePixels })
  const interactivePreview = new InteractiveNeuroPreview(source, {
    maxFileBytes,
    maxSlicePixels,
    maxOpenDatasets,
    maxTimeSeriesPoints,
  })
  registerNeuroPreviewRpc(ctx, interactivePreview, new WorkspaceFileBrowser(ctx))

  registerResearch(ctx, config.methodSkillIds)
  ctx.tools.register(defineTool({
    name: 'neuro_preview',
    description: 'Open a neuroscience data preview. The tool summarizes NIfTI-1 .nii/.nii.gz images; the DSH workbench also opens EDF, BrainVision, EEGLAB, and NWB signals.',
    parameters: {
      path: { type: 'string', required: true, description: 'Path to the neuroscience data file.' },
      axis: {
        type: 'string',
        enum: ['axial', 'coronal', 'sagittal'],
        description: 'Slice orientation. Defaults to axial.',
      },
      index: { type: 'integer', description: 'Zero-based slice index. Defaults to the middle slice.' },
      volume: { type: 'integer', description: 'Zero-based 4D volume index. Defaults to 0.' },
    },
    output: {
      schema: {
        ...OUTPUT_SCHEMA,
      },
      render: (_args, value) => [{ type: 'text', text: summary(value as unknown as PreviewDocument) }],
      presentationMeta: (_args, value) => ({ neuroPreview: value }),
    },
    async execute(args, exec) {
      try {
        if (exec.parent || (!exec.agent && exec.callId)) throw new Error('Use the local preview directly')
        let path = args.path
        if (exec.agent) {
          const approval = ctx.get('approval')
          const workingDirectory = ctx.get('workingDirectory')
          if (!ctx.get('workspaceRegistry') || !approval || !workingDirectory) throw new Error('Local workspace required')
          const grant = await approval.request({
            agent: exec.agent, signal: exec.signal, callId: exec.callId, toolName: 'neuro_preview',
            reason: 'Read this NIfTI for a local preview? Only the numeric summary goes to the assistant. 读取此文件并仅向助手提供数值摘要？',
          })
          if (grant !== 'allowed-once') throw new Error('Permission required')
          exec.signal.throwIfAborted()
          const cwd = await workingDirectory.ensure(exec.agent, exec.signal)
          path = resolve(cwd, path)
          await resolveInWorkspace(ctx, cwd, path, exec.signal)
        }
        if (!/\.nii(?:\.gz)?$/i.test(path)) throw new Error('Not a NIfTI volume')
        const document = await preview.inspect({
          path,
          ...(args.axis === undefined ? {} : { axis: args.axis as SliceAxis }),
          ...(args.index === undefined ? {} : { index: args.index }),
          ...(args.volume === undefined ? {} : { volume: args.volume }),
        }, exec.signal)
        return toWire(document) as unknown as ToolPreviewValue
      } catch (error) {
        exec.signal.throwIfAborted()
        const code = error instanceof NeuroPreviewError ? error.code : 'PREVIEW_UNAVAILABLE'
        throw new Error(code + ': Select a readable NIfTI file inside the current workspace.')
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Preview neuroscience data: ${args.path}`,
      kind: 'read',
      rawInput: args.path,
      locations: [{ path: args.path }],
    }),
  }))
}
