import { createHash } from 'node:crypto'
import { constants, readFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { NeuroPreviewError } from '../core/nifti.js'

// Published 0.4.1 files remain separate documents. Never resolve a path from RPC input.
const assets = {
  atlas: { file: 'atlas.html', bytes: 4583274, sha256: 'b47ae0b4cd4461ef335f94d23f2e1ccdf3751bf7b13173670f6f8e5bbe47259f' },
  reader: { file: 'reader.json', bytes: 180957, sha256: '28670aa8cee4f806ce037bd75e940400776f56575baf426d338a78a6f065c531' },
} as const

export function packageAsset(path: string) {
  return new URL((import.meta.url.includes('/src/dsh/') ? '../../' : '../') + path, import.meta.url)
}

export async function companion(id: unknown, signal: AbortSignal) {
  if (id !== 'atlas' && id !== 'reader') throw new NeuroPreviewError('Unknown viewer', 'INVALID_REQUEST')
  const { file, bytes, sha256 } = assets[id]
  signal.throwIfAborted()
  try {
    const fd = await open(packageAsset('brainpilot-assets/' + file), constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const stat = await fd.stat()
      if (!stat.isFile() || stat.size !== bytes) throw new Error()
      const content = await fd.readFile({signal})
      if (createHash('sha256').update(content).digest('hex') !== sha256) throw new Error()
      const text = content.toString('utf8')
      const html: unknown = id === 'reader' ? JSON.parse(text) : text
      if (typeof html !== 'string') throw new Error()
      return { html, sha256 }
    } finally {
      await fd.close()
    }
  } catch {
    throw new NeuroPreviewError('The bundled viewer is missing or has changed. Reinstall BrainPilot Lab.', 'INVALID_REQUEST')
  }
}

let methods: unknown
export function loadMethodLibrary(): unknown {
  if (methods !== undefined) return methods
  try {
    const file = packageAsset('brainpilot-assets/methods.json')
    const buf = readFileSync(file, { flag: constants.O_RDONLY | constants.O_NOFOLLOW })
    if (buf.length === 1145440 &&
      createHash('sha256').update(buf).digest('hex') === 'c2dd85ee16b02213da3f0aa784f0450f8de08d4736fb559138fcd60eba69448b') {
      methods = JSON.parse(buf.toString('utf8'))
    }
  } catch {
    // A missing optional reference pack must not disable the map or file viewer.
  }
  return methods
}
