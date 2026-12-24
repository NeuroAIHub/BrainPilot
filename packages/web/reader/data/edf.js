// Ranges are half-open. Read only format, timing, channel labels, calibration and strides.
function requireValid(condition, message = '文件头不完整或字段无效，请检查原文件。') {
  if (!condition) throw new Error(message)
}

async function bytes(file, begin, end) {
  requireValid(begin >= 0 && begin < end && end <= file.size, '文件已截断，请重新选择完整文件。')
  let data
  try {
    data = await file.slice(begin, end).arrayBuffer()
  } catch {
    throw new Error('无法读取，请检查文件权限，移除后重新选择。')
  }
  requireValid(data.byteLength === end - begin, '文件内容已变化，请移除后重新选择。')
  return new Uint8Array(data)
}

function text(data, offset, width) {
  const field = data.subarray(offset, offset + width)
  requireValid(field.length === width && field.every(byte => byte >= 32 && byte <= 126))
  return String.fromCharCode(...field).trim()
}

function numeric(data, offset, width = 8, integer = false) {
  const value = text(data, offset, width)
  const pattern = integer ? /^[+-]?\d+$/ : /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
  requireValid(pattern.test(value) && Number.isFinite(+value))
  return +value
}

export async function inspect(file,signal) {
  const bdf=/\.bdf$/i.test(file.name)
  const width=bdf?3:2
  requireValid(!/\.(vhdr|vmrk|eeg)$/i.test(file.name), 'BrainVision 通常需要 .vhdr、.vmrk 和 .eeg 配套文件。本页仅支持连续 EDF 和 EDF+C。')
  requireValid(bdf||/\.edf$/i.test(file.name), '仅支持连续 EDF、EDF+C、BDF 和 BDF+C。')
  requireValid(Number.isSafeInteger(file.size) && file.size <= 64 * 2 ** 30, '文件超过本页 64 GiB 的预览上限。')
  const version = await bytes(file, 0, 8)
  requireValid(String.fromCharCode(...version)===(bdf?'\xffBIOSEMI':'0       '),'文件签名与 EDF / BDF 类型不符。')
  // Never read patient/record identifiers or the recording date and time at [8, 184).
  const info = await bytes(file, 184, 256)
  const header = numeric(info, 0, 8, true)
  const format = text(info, 8, 44)
  requireValid(!/^EDF\+D/.test(format), '此记录有不连续时段，暂不支持预览。')
  const gap=bdf&&format.startsWith('BDF+D')
  const continuousPlus=gap||format.startsWith(bdf?'BDF+C':'EDF+C')
  requireValid(bdf?(/^(?:24BIT|BDF\+[CD])(?: |$)/.test(format)||!format):(!format||/^EDF\+C(?: |$)/.test(format)),'无法确认连续 EDF / BDF 格式。')
  const count = numeric(info, 52, 8, true)
  const duration = numeric(info, 60)
  const n = numeric(info, 68, 4, true)
  requireValid(n > 0 && n <= 512 && header === 256 * (n + 1), '通道数或文件头长度异常，最多支持 512 个通道。')
  requireValid(count > 0 && duration >= .01 && duration <= 86400 && count * duration <= 1e9, '记录数或时长超出可预览范围。')
  const labels = await bytes(file, 256, 256 + 16*n)
  const calibration = await bytes(file, 256 + 96*n, 256 + 136*n)
  const lengths = await bytes(file, 256 + 216*n, 256 + 224*n)
  const channels = []
  let stride = 0
  let annotations,status
  for (let i = 0; i < n; i++) {
    const label = text(labels, 16*i, 16)
    const samples = numeric(lengths, 8*i, 8, true)
    requireValid(label && samples > 0, '通道名或采样点数异常。')
    const offset = stride
    stride += width*samples
    requireValid(stride <= 4 * 2 ** 20, '单条数据记录超过本页 4 MiB 的预览上限。')
    if (/^(?:EDF|BDF) Annotations$/i.test(label)) {
      requireValid(label === (bdf?'BDF Annotations':'EDF Annotations') && continuousPlus, '标注通道与文件格式不一致。')
      annotations ??= {offset,bytes:width*samples}
      continue
    }
    if(bdf&&/^status$/i.test(label))status=status===undefined?{offset,samples,rate:samples/duration}:null
    if(bdf&&/^(?:status|trigger|triggers|event|stimulus|sti 014)$/i.test(label))continue
    const unit = text(calibration, 8*i, 8)
    const low = numeric(calibration, 8*(n+i))
    const high = numeric(calibration, 8*(2*n+i))
    const min = numeric(calibration, 8*(3*n+i), 8, true)
    const max = numeric(calibration, 8*(4*n+i), 8, true)
    const scale = (high - low)/(max - min)
    const rate = samples/duration
    requireValid(min >= (bdf?-8388608:-32768) && max <= (bdf?8388607:32767) && min < max && Number.isFinite(scale*65536) && scale !== 0 &&
      Math.max(Math.abs(low),Math.abs(high)) < 1e100 && Math.abs(scale) > 1e-100, '通道校准信息异常，无法可靠显示波形。')
    requireValid(rate >= .1 && rate <= 65536, '采样率超出本页预览范围（0.1–65536 Hz）。')
    channels.push({label, unit, samples, offset, low, min, max, scale, rate, number:i+1})
  }
  requireValid(!continuousPlus || annotations, '连续 +C 文件缺少标注通道。')
  requireValid(channels.length, '没有可显示的信号通道。')
  requireValid(header + count*stride === file.size, '文件已截断或记录长度不符，请检查完整性。')
  const meta={file, header, count, stride, duration, total: count*duration, channels,width,annotations,status}
  if(bdf&&annotations){
    meta.onset=await recordTime(meta,0)
    requireValid(meta.onset>=0&&meta.onset<1,'BDF+ 首个时钟未从首秒开始。')
    if(gap){
      requireValid(count<=4096,'当前不连续 BDF 预览最多核对 4096 条记录。')
      const records=new Map()
      for(let r=0;r<count;r++){
        signal?.throwIfAborted()
        const elapsed=(await recordTime(meta,r))-meta.onset
        const t=Math.round(elapsed/duration)
        requireValid(t>=0&&Math.abs(elapsed-t*duration)<1e-6&&elapsed+duration<=1e9&&(!r||t>meta.last),
          '不连续 BDF 时钟重叠或偏移未落在完整记录边界，无法对齐。')
        records.set(t,r)
        meta.last=t
      }
      meta.total=(meta.last+1)*duration
      meta.records=records
    }
  }
  return meta
}

// The first TAL in each BDF+C record is its clock. Never decode annotation text.
async function recordTime(meta,index){
  const start=meta.header+index*meta.stride+meta.annotations.offset
  const raw=await bytes(meta.file,start,start+Math.min(48,meta.annotations.bytes))
  const end=raw.indexOf(20)
  const token=String.fromCharCode(...raw.slice(0,Math.max(0,end)))
  requireValid(end>0&&raw[end+1]===20&&raw[end+2]===0&&/^\+\d+(?:\.\d+)?$/.test(token)&&Number.isFinite(+token),'BDF+ 记录时间标记缺失或不明确。')
  return +token
}

// Each record stores channels consecutively. Never retrieve samples of adjacent channels.
export async function windowSamples(meta, index, start, end, signal) {
  const channel = meta.channels[index]
  requireValid(Number.isInteger(index) && channel && start >= 0 && start < end && end <= meta.total, '时间或通道无效。')
  const {samples, rate, offset, min, max, low, scale} = channel
  const first = Math.ceil(start * rate - 1e-7)
  const limit = Math.min((meta.records?meta.last+1:meta.count)*samples, Math.ceil(end * rate - 1e-7))
  requireValid(limit > first, '该时段没有采样点，请缩小图形或调整时间。')
  requireValid(limit-first <= 1048576 && Math.ceil(limit/samples)-Math.floor(first/samples) <= 2048,
    '这段数据过多，请放大波形以查看更短的时段。')
  const values = new Float64Array(limit-first)
  for (let i = first; i < limit;) {
    signal?.throwIfAborted()
    const timeline = Math.floor(i/samples)
    const record=meta.records?meta.records.get(timeline):timeline
    requireValid(record!==undefined,'所选时间窗含采集中断，请移到缺口前或后。')
    const size = Math.min(limit-i, samples - i%samples)
    const width=meta.width
    if(width===3&&meta.annotations){
      const t=await recordTime(meta,record)
      signal?.throwIfAborted()
      requireValid(Math.abs(t-meta.onset-timeline*meta.duration)<1e-6,'BDF+C 记录不连续，已停用该时间窗。')
    }
    const pos = meta.header + record*meta.stride + offset + width*(i%samples)
    const view = new DataView((await bytes(meta.file, pos, pos + size*width)).buffer)
    signal?.throwIfAborted()
    for (let j = 0; j < size; j++) {
      const digital=width===3?view.getUint16(j*3,true)+65536*view.getInt8(j*3+2):view.getInt16(j*2,true)
      requireValid(digital >= min && digital <= max, '该时段有超出通道校准范围的采样值，请检查原文件。')
      values[i++ - first] = low + (digital-min)*scale
    }
  }
  return {first, values}
}

// Status words are digital, not voltage. Do not interpret the high hardware
// flags, infer a stimulus duration, or create an edge at a discontinuity.
export async function statusEvents(meta,signal){
  const s=meta.status
  requireValid(s,'无可确认的单一 Status 通道，请手选时间。')
  requireValid(meta.count<=8192&&meta.count*s.samples<=4*1024**2,'Status 超出本地检查范围，请提供 events.tsv 或手选时间。')
  const events=[]
  let previous,prevRecord=-1
  for(const [timeline,record] of meta.records||Array.from({length:meta.count},(_,r)=>[r,r])){
    signal.throwIfAborted()
    if(meta.annotations){
      const t=await recordTime(meta,record)
      requireValid(Math.abs(t-meta.onset-timeline*meta.duration)<1e-6,'BDF+ 标记时钟不一致。')
    }
    if(prevRecord!==timeline-1)previous=undefined
    const begin=meta.header+record*meta.stride+s.offset
    const data=await bytes(meta.file,begin,begin+s.samples*3)
    signal.throwIfAborted()
    for(let i=0;i<s.samples;i++){
      const value=data[i*3]+(data[i*3+1]<<8)
      if(value&&previous===0){
        requireValid(events.length<20000,'Status 边沿过多，请核对触发编码并提供 events.tsv。')
        events.push({onset:timeline*meta.duration+i/s.rate,duration:0,name:'触发 '+value,number:events.length+1})
      }
      previous=value
    }
    prevRecord=timeline
  }
  requireValid(events.length,'未发现从零跳至非零的 Status 触发，请手选时间。')
  return events
}

// Compare only explicitly encoded point markers. Other event labels may refer
// to task conditions whose IDs are unrelated to the BioSemi trigger word.
export async function triggerConflict(meta,rows,signal){
  const s=meta.status
  if(!s||rows.length>256||rows.some(x=>!/^\d+$/.test(x.sample)||!/^\d+$/.test(x.value)||+x.value<1||+x.value>65535))return false
  for(const row of rows){
    signal.throwIfAborted()
    const sample=Math.round(+row.onset*s.rate)
    if(!Number.isSafeInteger(sample)||sample<=0)continue
    const r=Math.floor(sample/s.samples)
    const i=meta.records?meta.records.get(r):r
    if(i===undefined||i>=meta.count)return true
    const begin=meta.header+i*meta.stride+s.offset+sample%s.samples*3
    const word=await bytes(meta.file,begin,begin+2)
    signal.throwIfAborted()
    if(word[0]+word[1]*256!==+row.value)return true
  }
  return false
}
