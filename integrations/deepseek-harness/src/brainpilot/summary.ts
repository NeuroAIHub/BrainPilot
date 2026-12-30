// Only the hash-verified local reader may supply records, over its own nonce-bound port.
// Validate the public wire format independently. Never stringify input objects or arbitrary labels.
type Row = Record<string, unknown>
const fields: Record<string, string> = {
  signal: 'modality channel start end count p2p rms unit',
  event: 'version channel event side rate onset count overlap p2p rms',
  nifti: 'i j k frame frames value min max',
  calcium: 'cell first last valid missing mean peak',
  matrix: 'row col value other row2 col2 value2',
  spike: 'unit start end count',
}

function plain(input: unknown, names: string): input is Row {
  if (!input || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype) return false
  const keys = names.split(' ')
  return Reflect.ownKeys(input).length === keys.length && keys.every(k => {
    const d = Object.getOwnPropertyDescriptor(input, k)
    return d?.enumerable && Object.hasOwn(d, 'value')
  })
}
function num(v: unknown, low = -1e100, high = 1e100): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= low && v <= high
}
function int(v: unknown, max: number, min = 0): v is number {
  return num(v, min, max) && Number.isSafeInteger(v)
}
function amplitude(r: Row, max: number): boolean {
  return num(r.p2p, 0, max) && num(r.rms, 0, r.p2p) && (r.count !== 1 || r.p2p === 0)
}
function summary(input: unknown, zh: boolean): string | undefined {
  const k = input && typeof input === 'object' ? Object.getOwnPropertyDescriptor(input, 'kind')?.value : null
  if (typeof k !== 'string' || !Object.hasOwn(fields, k)
      || !plain(input, 'kind source ' + fields[k]) || input.source !== 'local') return
  const v = input
  const t = (cn: string, en: string) => zh ? cn : en
  const lead = t('本机选区 · ', 'Local selection · ')
  const display = (x: unknown) => x === null ? t('缺失', 'missing') : String(x)
  if (k === 'nifti') {
    if (![v.i, v.j, v.k].every(x => int(x, 511)) || !int(v.frames, 4096, 1) || !int(v.frame, v.frames, 1)
      || !num(v.min) || !num(v.max) || !num(v.value, v.min, v.max) || (v.frames === 1 && v.min !== v.max)) return
    return lead + 'NIfTI · IJK ' + t('从 0 起', 'zero-based') + ' (' + [v.i, v.j, v.k].join(', ') + ') · '
      + t('帧 ', 'frame ') + v.frame + '/' + v.frames + t('，强度 ', ', intensity ') + v.value
      + t('，范围 ', ', range ') + v.min + ' … ' + v.max + t('（单位未知）', ' (unknown units)')
  }
  if (k === 'signal' || k === 'event') {
    const event = k === 'event'
    if (!int(v.channel, event ? 128 : 512, 1) || !int(v.count, event ? 16001 : 1048576, 1)
        || !amplitude(v, event ? 2e12 : 1e100)) return
    let detail: string
    let unit = 'µV'
    if (event) {
      if (v.version !== 1 || !int(v.event, 20000, 1) || !int(v.overlap, 19999)
        || !num(v.onset, 0, 1e7) || !num(v.rate, 2, 32000) || (v.side !== 'before' && v.side !== 'after')) return
      const before = v.side === 'before'
      const start = Math.round((v.onset - (before ? .5 : 0)) * v.rate)
      const end = Math.round((v.onset + (before ? 0 : .5)) * v.rate)
      if (start < 0 || end - start !== v.count) return
      detail = 'ECoG · ' + t('事件 ', 'event ') + v.event + ' @ ' + v.onset + ' s · ' + v.rate
        + ' Hz · ' + (before ? '[−0.5, 0)' : '[0, 0.5)') + ' s · ' + t('其他事件重叠 ', 'other overlaps ') + v.overlap
    } else {
      if (typeof v.modality !== 'string' || !['eeg', 'meg', 'seeg', 'ecog', 'signal'].includes(v.modality)
        || typeof v.unit !== 'string' || !['uV', 'mV', 'V', 'nV', 'pT', 'fT', 'T', 'unknown'].includes(v.unit)
        || !num(v.start, 0, 1e9) || !num(v.end, 0, 1e9) || v.end <= v.start) return
      unit = v.unit === 'unknown' ? t('（单位未知）', '(unknown units)') : v.unit === 'uV' ? 'µV' : v.unit
      detail = v.modality.toUpperCase() + ' · [' + v.start + ', ' + v.end + ') s'
    }
    return lead + detail + ' · ' + t('通道 ', 'channel ') + v.channel + ' · ' + v.count + t(' 点，峰峰值 ', ' samples, peak-to-peak ')
      + v.p2p + ' ' + unit + t('，去均值 RMS ', ', demeaned RMS ') + v.rms + ' ' + unit
  }
  if (k === 'matrix') {
    if (!int(v.row, 128, 1) || !int(v.col, 128, 1) || (v.value !== null && !num(v.value))) return
    const first = lead + t('矩阵（行，列）', 'matrix (row, column) ') + '(' + v.row + ', ' + v.col + ') = ' + display(v.value)
    if (v.other === null) return [v.row2, v.col2, v.value2].every(x => x === null) ? first : undefined
    if (v.other !== 'local' || !int(v.row2, 128, 1) || !int(v.col2, 128, 1) || (v.value2 !== null && !num(v.value2))) return
    return first + t('，按名称对齐另一矩阵 ', ', name-aligned second matrix ') + '(' + v.row2 + ', ' + v.col2 + ') = ' + display(v.value2)
  }
  if (k === 'calcium') {
    if (!int(v.cell, 64, 1) || !int(v.first, 1e9) || !int(v.last, 1e9, v.first) || !int(v.valid, 10000)
       || !int(v.missing, 1e9 + 1) || v.valid + v.missing !== v.last - v.first + 1) return
    if (v.valid === 0 ? (v.mean !== null || v.peak !== null)
      : (!num(v.peak, -1e30, 1e30) || !num(v.mean, -1e30, v.peak) || (v.valid === 1 && v.mean !== v.peak))) return
    return lead + t('荧光轨迹 ', 'fluorescence trace ') + v.cell + t('，帧 ', ', frames ') + v.first + '–' + v.last
      + t('，有效 ', ', valid ') + v.valid + t('，缺失 ', ', missing ') + v.missing + t('，均值 ', ', mean ')
      + display(v.mean) + t('，峰值 ', ', peak ') + display(v.peak) + t('（原表单位）', ' (table units)')
  }
  if (k === 'spike' && int(v.unit, 256, 1) && int(v.count, 200000) && num(v.start, 0, 604800)
     && num(v.end, 0, 604800) && v.end > v.start && [v.start, v.end].every(x => Math.round(x * 1e9) / 1e9 === x)) {
    return lead + t('放电单元 ', 'spike unit ') + v.unit + ' · [' + v.start + ', ' + v.end + ') s · ' + v.count + t(' 次', ' events')
  }
}

export function readerSummary(input: unknown, zh = true): string | undefined {
  try { return summary(input, zh) } catch { return undefined }
}

export function readerPair(left: unknown, right: unknown, clock: unknown, zh = true): string | undefined {
  try {
    const a = summary(left, zh), b = summary(right, zh)
    if (!a || !b || !plain(clock, 'event onset rate beforeOverlap afterOverlap')) return
    const { event, onset, rate, beforeOverlap, afterOverlap } = clock
    if (!int(event, 20000, 1) || !num(onset, 0, 1e7) || !num(rate, 2, 131072)
      || !int(beforeOverlap, 19999) || !int(afterOverlap, 19999)) return
    const x = left as Row, y = right as Row
    const start = Math.round((onset - .5) * rate), mid = Math.round(onset * rate), end = Math.round((onset + .5) * rate)
    if (start < 0 || x.kind !== y.kind || x.channel !== y.channel || x.count !== mid - start || y.count !== end - mid) return
    if (x.kind === 'signal') {
      if (x.modality !== y.modality || x.unit !== y.unit || x.unit === 'unknown'
        || x.start !== start / rate || x.end !== mid / rate || y.start !== x.end || y.end !== end / rate) return
    } else if (x.kind !== 'event' || x.side !== 'before' || y.side !== 'after'
      || x.overlap !== beforeOverlap || y.overlap !== afterOverlap
      || [x,y].some(r => r.event !== event || r.onset !== onset || r.rate !== rate)) return
    return (zh ? '同一通道，事件 ' : 'Same channel, event ') + event + ' @ ' + onset + ' s · ' + rate
      + ' Hz · ' + (zh ? '前后窗各 0.5 秒，其他事件重叠数 ' : '0.5 s before and after, other overlaps ')
      + beforeOverlap + ' / ' + afterOverlap + '\nA · ' + a + '\nB · ' + b
  } catch { return undefined }
}
