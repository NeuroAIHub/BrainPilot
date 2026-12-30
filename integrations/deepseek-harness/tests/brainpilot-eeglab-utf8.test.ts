import { describe, expect, it } from 'vitest'
import { Buffer } from 'node:buffer'
import { parseMatV5 } from '../src/core/mat-v5.js'
import { parseEeglabHeader } from '../src/core/eeglab.js'
import { InteractiveNeuroPreview } from '../src/core/interactive.js'

function ints(...n: number[]) {
  const b = Buffer.alloc(n.length * 4)
  n.forEach((x, i) => b.writeUInt32LE(x, 4 * i))
  return b
}
function element(type: number, body: Buffer, small = false) {
  if (small) return Buffer.concat([ints(type + body.length * 65536), body, Buffer.alloc(4 - body.length)])
  return Buffer.concat([ints(type, body.length), body, Buffer.alloc((8 - body.length % 8) % 8)])
}
function matrix(name: string, kind: number, count: number, ...data: Buffer[]) {
  return element(14, Buffer.concat([element(6, ints(kind, 0)), element(5, ints(1, count)),
    element(1, Buffer.from(name)), ...data]))
}
function file(entry: Buffer) {
  const header = Buffer.alloc(128)
  header.write('MATLAB 5.0 MAT-file')
  header.writeUInt16LE(0x100, 124)
  header.write('IM', 126)
  return Buffer.concat([header, entry])
}
function eeglab(name: string) {
  const fields = ['nbchan', 'pnts', 'trials', 'srate', 'data']
  const names = Buffer.from(fields.map(f => f.padEnd(8, '\0')).join(''))
  return file(matrix('EEG', 2, 1, element(5, ints(8), true), element(1, names),
    ...[2, 3, 1, 200].map(n => matrix('', 13, 1, element(6, ints(n)))),
    matrix('', 4, Array.from(name).length, element(16, Buffer.from(name)))))
}

describe('MATLAB v5 EEGLAB miUTF8 character arrays', () => {
  it('reads small tags and standard UTF-8 strings without changing non-ASCII filenames', () => {
    expect(parseMatV5(file(matrix('key', 4, 1, element(16, Buffer.from('脑'), true)))).key).toBe('脑')
    const header = parseEeglabHeader(eeglab('练习.fdt'))
    expect(header.dataFile).toBe('练习.fdt')
    const bytes = Buffer.alloc(24)
    ;[1, -2, 3, -4, 5, -6].forEach((x, i) => bytes.writeFloatLE(x, 4 * i))
    const view = header.open(bytes).view({ startSample: 0, windowSamples: 3, channelStart: 0, channelCount: 2, maxPoints: 3 })
    expect(view.traces.map(t => t.samples)).toEqual([[1, 3, 5], [-2, -4, -6]])
    expect(() => header.open(bytes.subarray(0, 23))).toThrow(/truncated/)
  })

  it('rejects malformed UTF-8 and never treats character tags as numbers', () => {
    for (const bad of [[0xc0, 0x80], [0xe4, 0xb8], [0xff], [0xed, 0xa0, 0x80]]) {
      expect(() => parseMatV5(file(matrix('key', 4, 1, element(16, Buffer.from(bad), true))))).toThrow(/UTF-8/)
    }
    expect(() => parseMatV5(file(matrix('key', 6, 1, element(16, Buffer.from('9')))))).toThrow(/numeric type 16/)
  })

  it('retains the existing companion directory guard before any second read', async () => {
    const reads: string[] = []
    const preview = new InteractiveNeuroPreview({
      async read(path) { reads.push(path); return eeglab('../outside.fdt') },
    })
    await expect(preview.open('/lab/data/demo.set')).rejects.toThrow(/escapes the header directory/)
    expect(reads).toEqual(['/lab/data/demo.set'])
  })
})
