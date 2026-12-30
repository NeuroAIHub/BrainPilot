import { File } from 'jsfive'
import { NeuroPreviewError } from './nifti.js'
import { boundedSignalView, finiteRange, type SignalAdapter, type SignalViewOptions } from './signal-adapter.js'

function numbers(value: unknown, name: string): number[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'number' || !Number.isFinite(item))) throw new NeuroPreviewError(`NWB ${name} is missing or unsupported`, 'UNSUPPORTED_FORMAT')
  return value as number[]
}

function lowerBound(values: readonly number[], target: number): number {
  let low = 0, high = values.length
  while (low < high) { const middle = (low + high) >>> 1; if ((values[middle] ?? 0) < target) low = middle + 1; else high = middle }
  return low
}

/** Opens the common NWB Units table as per-unit spike-count timelines. */
export function openNwb(bytes: Uint8Array): SignalAdapter {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  let file: File
  try { file = new File(buffer, 'dataset.nwb') } catch (error) { throw new NeuroPreviewError(`Cannot read NWB/HDF5 file: ${error instanceof Error ? error.message : String(error)}`, 'INVALID_FORMAT') }
  const spikeTimes = numbers(file.get('units/spike_times')?.value, 'units/spike_times')
  const spikeIndices = numbers(file.get('units/spike_times_index')?.value, 'units/spike_times_index')
  if (spikeIndices.length < 1) throw new NeuroPreviewError('NWB file has no units to preview', 'UNSUPPORTED_FORMAT')
  // Counts need a chronological lookup. Never reorder the original ragged table or other columns.
  let reordered = false
  let start = 0
  let latest = 0
  const unitSpikes = spikeIndices.map(end => {
    if (!Number.isSafeInteger(end) || end < start || end > spikeTimes.length) {
      throw new NeuroPreviewError('Invalid NWB spike_times_index', 'INVALID_FORMAT')
    }
    const spikes = spikeTimes.slice(start, end)
    if (spikes.some(time => time < 0)) {
      throw new NeuroPreviewError('Negative NWB spike times are not supported in this preview', 'UNSUPPORTED_FORMAT')
    }
    if (spikes.some((time, i) => i > 0 && time < spikes[i - 1]!)) {
      spikes.sort((a, b) => a - b)
      reordered = true
    }
    latest = Math.max(latest, spikes.at(-1) ?? 0)
    start = end
    return spikes
  })
  if (start !== spikeTimes.length) throw new NeuroPreviewError('Incomplete NWB spike_times_index', 'INVALID_FORMAT')
  const sampleRate = 10
  // [start, end) bins must extend strictly past a spike at the final boundary.
  const lastBin = Math.floor(latest * sampleRate)
  const sampleCount = lastBin + 1
  if (!Number.isSafeInteger(sampleCount)) throw new NeuroPreviewError('NWB spike span is too large', 'UNSUPPORTED_FORMAT')
  const durationSeconds = sampleCount / sampleRate
  const identifierValue = file.get('identifier')?.value
  const identifier = Array.isArray(identifierValue) && typeof identifierValue[0] === 'string' ? identifierValue[0] : undefined
  const channels = unitSpikes.map((_, index) => ({ label: `Unit ${index + 1}`, unit: 'spikes/bin', sampleRate }))
  return {
    metadata: { format: 'nwb', channelCount: channels.length, sampleRate, sampleCount, durationSeconds, channels, ...(identifier === undefined ? {} : { recording: identifier }) },
    warnings: [
      ...(reordered ? ['Unsorted spike times were ordered within each unit for this preview only. Original data unchanged.'] : []),
      'NWB preview currently renders the Units table as binned spike counts; the time window runs from zero through the last spike bin, not the full recording. Other groups are not rendered.',
    ],
    view(rawOptions: SignalViewOptions) {
      const options = boundedSignalView(rawOptions, this.metadata)
      const pointCount = Math.min(options.windowSamples, options.maxPoints)
      const traces = Array.from({ length: options.channelCount }, (_, relative) => {
        const channel = options.channelStart + relative
        const spikes = unitSpikes[channel]!
        const samples = Array.from({ length: pointCount }, (_, point) => {
          const startSample = options.startSample + point * options.windowSamples / pointCount
          const endSample = options.startSample + (point + 1) * options.windowSamples / pointCount
          return lowerBound(spikes, endSample / sampleRate) - lowerBound(spikes, startSample / sampleRate)
        })
        return { channel, ...channels[channel]!, ...finiteRange(samples), samples }
      })
      return { kind: 'signals', startSample: options.startSample, windowSamples: options.windowSamples, timeStart: options.startSample / sampleRate, timeEnd: (options.startSample + options.windowSamples) / sampleRate, traces }
    },
  }
}
