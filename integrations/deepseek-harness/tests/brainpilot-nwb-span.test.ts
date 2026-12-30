import { describe, expect, it, vi } from 'vitest'
import { openNwb } from '../src/core/nwb.js'

// Replace only HDF5 I/O. Run the actual slice, duration, window and count logic.
const units = vi.hoisted(() => new Map<string, number[]>())
vi.mock('jsfive', () => ({
  File: class {
    get(key: string) { return { value: units.get(key) } }
  },
}))

function preview(times: number[], ends: number[]) {
  units.set('units/spike_times', times)
  units.set('units/spike_times_index', ends)
  return openNwb(new Uint8Array(0))
}

function windowCounts(a: ReturnType<typeof preview>, startSample = 0, maxPoints = 1000) {
  const view = a.view({ startSample, windowSamples: 1000, channelStart: 0, channelCount: 8, maxPoints })
  return view.traces.map(t => [...t.samples])
}

describe('NWB Units preview span at 10 bins/s', () => {
  it('retains late spikes from an earlier unit even when the last unit ends sooner', () => {
    const a = preview([0.1, 1.2, 1.29, 0.02, 0.12], [3, 5])
    expect(a.metadata.sampleCount).toBe(13)
    expect(a.metadata.durationSeconds).toBe(1.3)
    expect(windowCounts(a, 12)).toEqual([[2], [0]])
    expect(windowCounts(a, 0, 2).map(t => t.reduce((s, n) => s + n, 0))).toEqual([3, 2])
  })

  it('counts a spike on a bin boundary once and preserves the last bin', () => {
    const a = preview([0, 0.099, 0.1, 0.2, 0.2, 0.3], [6])
    expect(windowCounts(a)).toEqual([[2, 1, 2, 1]])
    expect(windowCounts(a, 3)).toEqual([[1]])
  })

  it('retains empty middle and final units without changing the duration', () => {
    const a = preview([0.3, 0.1], [1, 1, 2, 2])
    expect(windowCounts(a)).toEqual([[0, 0, 0, 1], [0, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 0]])
  })

  it('rejects unrepresentable clocks and malformed unit boundaries instead of dropping spikes', () => {
    expect(() => preview([-0.1, 0.2], [2])).toThrow(/Negative NWB/)
    expect(() => preview([0.1, 0.2], [1])).toThrow(/Incomplete/)
    for (const ends of [[2, 1], [3], [0.5, 2]]) expect(() => preview([0.1, 0.2], ends)).toThrow(/Invalid/)
  })

  it('bins non-monotonic times per unit without changing the source arrays or discarding ties', () => {
    const times = [0.3, 0.1, 0.1, 0.2, 0]
    const ends = [3, 3, 5]
    const a = preview(times, ends)
    expect(a.warnings.join(' ')).toContain('Unsorted spike times were ordered within each unit')
    expect(windowCounts(a)).toEqual([[0, 2, 0, 1], [0, 0, 0, 0], [1, 0, 1, 0]])
    expect(windowCounts(a, 0, 2)).toEqual([[2, 1], [0, 0], [1, 1]])
    expect(windowCounts(a, 3)).toEqual([[1], [0], [0]])
    expect(times).toEqual([0.3, 0.1, 0.1, 0.2, 0])
    expect(ends).toEqual([3, 3, 5])
    expect(preview([0.2, 0.1], [1, 2]).warnings.join(' ')).not.toContain('Unsorted')
  })

  it('supplies a single empty bin for all-empty units', () => {
    expect(windowCounts(preview([], [0, 0]))).toEqual([[0], [0]])
  })
})
