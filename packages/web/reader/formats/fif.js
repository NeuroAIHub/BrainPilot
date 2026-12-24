// Sequential FIFF. Each part owns its buffer index. Only explicit references in the selected directory are followed.
const formats = new Map([
  [2, [2, 'getInt16']], [16, [2, 'getInt16']], // SHORT and DAU_PACK16
  [3, [4, 'getInt32']], [4, [4, 'getFloat32']], [5, [8, 'getFloat64']]
])
const malformed = 'FIF 结构不完整或标签顺序异常，请重新选择完整的连续原始记录。'
function requireValid(ok, message = malformed) {
  if (!ok) throw Error(message)
}
async function bytes(file, offset, size, signal) {
  signal?.throwIfAborted()
  requireValid(offset >= 0 && size >= 0 && offset + size <= file.size)
  let buffer
  try { buffer = await file.slice(offset, offset + size).arrayBuffer() }
  catch { throw Error('无法读取 FIF，请重新选择原文件。') }
  signal?.throwIfAborted()
  requireValid(buffer.byteLength === size)
  return new DataView(buffer)
}
function label(data) {
  let name
  try { name = new TextDecoder('utf-8', {fatal: true}).decode(data) }
  catch { throw Error('无法识别 FIF 通道名，请转换为 UTF-8。') }
  requireValid(name && name.trim() === name && !/[\x00-\x1f\x7f]/.test(name), 'FIF 通道名为空或包含无法识别的字符。')
  return name
}
function parseChannel(view, number) {
  const kind = view.getInt32(8), coil = view.getUint32(20)
  const gain = view.getFloat32(12) * view.getFloat32(16)
  const code = view.getInt32(72), multiplier = view.getInt32(76)
  const field = new Uint8Array(view.buffer, 80, 16)
  const name = label(field.includes(0) ? field.subarray(0, field.indexOf(0)) : field)
  // Only identify Vectorview coil families whose physical dimension we can check.
  const planar = coil >= 3011 && coil <= 3015, magnetometer = coil >= 3021 && coil <= 3025
  const type = kind === 2 ? 'EEG' : kind === 1 ? (planar ? 'MEGGRAD' : magnetometer ? 'MEGMAG' : 'OTHER') :
    kind === 3 ? 'STIM' : kind === 202 ? 'EOG' : 'OTHER'
  requireValid(kind !== 1 || (coil >>> 16) === 0, '此 FIF 含 MEG 补偿等级，请先在原软件中导出无补偿的记录。')
  const unit = kind === 2 && code === 107 ? 'V' :
    type === 'MEGMAG' && code === 112 ? 'T' : type === 'MEGGRAD' && code === 201 ? 'T/m' : 'unknown'
  const disabled = kind !== 1 && kind !== 2 ? '仅支持 EEG 和 MEG' :
    multiplier !== 0 || unit === 'unknown' ? 'FIF 单位或倍率不支持' :
    !Number.isFinite(gain) || gain === 0 ? 'FIF 增益无效' : ''
  return {name, number, type, gain, unit, rawUnit: unit, disabled, canLocate: kind === 2}
}
async function part(file, signal) {
  const refs = new Map(), sensors = [], annotation = new Map()
  let ref, hasAnnotations = false, skip = 0, measId, date

  requireValid(Number.isSafeInteger(file.size) && file.size > 0 && file.size <= 8 * 2**30, 'FIF 为空或超过 8 GiB。')
  const stack = [], channels = [], blocks = [], notes = [], bads = new Set()
  let measurement = false, info = false, raw = false, projs = 0, badList = false
  let count, rate, first, last, declared, format, n = 0, pos = 0, tags = 0
  while (pos < file.size) {
    requireValid(++tags <= 65536, 'FIF 标签过多，请先导出较短的连续记录。')
    const h = await bytes(file, pos, 16, signal)
    const kind = h.getInt32(0), t = h.getInt32(4), size = h.getInt32(8), next = h.getInt32(12)
    const start = pos + 16
    pos = start + size
    if (tags === 1) {
      requireValid(h.getUint16(0) !== 0x1f8b, '请先解压压缩的 FIF 文件。')
      requireValid(kind === 100 && t === 31 && size === 20, '无法识别 FIF 文件头。')
    } else requireValid(kind !== 100, '不支持拼接的 FIF 文件。')
    requireValid(size >= 0 && pos <= file.size)
    requireValid(next === 0 || (next === -1 && pos === file.size), 'FIF 含跳转或隐藏的后续数据，无法确认连续性。')
    const parent = stack.at(-1), inRaw = parent === 102 || parent === 112
    const value = async () => {
      requireValid(t === 3 && size === 4)
      return (await bytes(file, start, 4, signal)).getInt32(0)
    }
    if (kind === 104 || kind === 105) {
      const block = await value()
      if (kind === 105) {
        requireValid(parent === block, parent === 118 ? 'FIF 分卷引用不完整。' : malformed)
        if (block === 118) {
          requireValid((ref.role === 1 || ref.role === 2) && !refs.has(ref.role) &&
            Number.isInteger(ref.num) && ref.num >= 0 && ref.num < 64 && (ref.role === 1 ? !n : n > 0), 'FIF 分卷编号、位置或方向异常。')
          refs.set(ref.role,ref)
        }
        stack.pop()
        continue
      }
      requireValid(stack.length < 32)
      requireValid(parent !== 118 && parent !== 3810)
      if (block === 118) {
        requireValid(inRaw, 'FIF 分卷引用不在原始记录中。')
        ref = {}
      }
      requireValid(block !== 113, '此 FIF 含扩展通道名，无法安全匹配电极。')
      requireValid(block !== 119, '不支持 IAS 或加密 FIF。')
      if (block === 3810) {
        requireValid(!hasAnnotations && !raw && parent === 100,'FIF 注释位置或数量异常。')
        hasAnnotations = true
      }
      requireValid(![370,371,502,503,504,505].includes(block), '此 FIF 含补偿或空间滤波信息，请用原软件检查。')
      requireValid(!inRaw || block === 118, '不支持带子分段的 FIF。')
      if (block === 100) {
        requireValid(!measurement && !parent, '仅支持单次测量的 FIF。')
        measurement = true
      } else if (block === 101) {
        requireValid(parent === 100 && !info && !raw)
        info = true
      } else if (block === 102 || block === 112) {
        requireValid(!raw, '仅支持单段连续 FIF。')
        requireValid(parent === 100 && info && count === channels.length && rate)
        raw = true
      } else if (block === 314) projs++
      stack.push(block)
    } else if (parent === 118) {
      if (kind === 115 && ref.role === undefined) ref.role = await value()
      else if (kind === 117 && ref.num === undefined) ref.num = await value()
      else if (kind === 116 && ref.id === undefined && t === 31 && size === 20)
        ref.id = new Uint8Array((await bytes(file,start,size,signal)).buffer).join(',')
      else if (kind === 118 && ref.name === undefined && t === 10 && size <= 512) {
        ref.name = label((await bytes(file,start,size,signal)).buffer)
        // MNE writes the old absolute location as a reverse hint. It cannot
        // select a file. Retain only its basename to check an already opened part.
        if (ref.role===1 && /^(?:\/[^/]|[a-z]:[\\/])/i.test(ref.name)) {
          const components=ref.name.replace(/^[a-z]:/i,'').slice(1).split(/[\\/]/)
          requireValid(components.every(s=>s && s!=='.' && s!=='..' && !/[:?#%\u202a-\u202e\u2066-\u2069]/u.test(s)), 'FIF 上一卷路径无效。')
          ref.name=components.at(-1)
          ref.reverseHint=true
        }
        requireValid(safeName(ref.name) && /\.fif(?:\.gz)?$/i.test(ref.name),'FIF 引用只能使用同目录文件名，不能包含路径。')
      } else throw Error('FIF 分卷引用字段异常。')
    } else if (parent === 3810) {
      requireValid(!annotation.has(kind) && size > 0 &&
        ([3568,3569].includes(kind) && t === 4 && size <= 80000 && !(size % 4) ||
         [106,206].includes(kind) && t === 10 && size <= 1048576 || kind === 204 && t === 5 && size === 16),
        'FIF 注释格式不支持，请单独导出事件表。')
      annotation.set(kind,await bytes(file,start,size,signal))
    } else if (kind === 110 && (parent === 100 || parent === 101)) {
      requireValid(t === 31 && size === 20)
      const id = new Uint8Array((await bytes(file,start,size,signal)).buffer).join(',')
      requireValid(measId === undefined || measId === id,'FIF 测量标识不一致。')
      measId = id
    } else if (kind === 204 && parent === 101) {
      requireValid(!date && t === 3 && (size === 4 || size === 8))
      const stamp = await bytes(file,start,size,signal)
      date = [stamp.getInt32(0),size === 8 ? stamp.getInt32(4) : 0]
    } else if (kind === 301 && inRaw && !n && !skip && t === 3 && size === 4) {
      skip = await value()
      requireValid(skip > 0,'FIF 前置跳段计数异常。')
    } else if (kind === 301 || kind === 303 || kind === 3563) {
      throw Error('FIF 有前置跳段或采集缺口，无法确认事件时钟。请先导出连续段。')
    } else if (kind === 3560) {
      requireValid(parent === 314 && await value() === 0, 'FIF 已启用投影，请在原软件中核实后导出。')
    } else if (kind === 220) {
      throw Error('无法识别旧版 FIF 的坏道列表。')
    } else if (parent === 359) {
      requireValid(kind === 3507, '无法识别 FIF 坏道标记。')
      requireValid(!badList && size > 0 && size <= 16384 && t === 10)
      badList = true
      const names = label((await bytes(file, start, size, signal)).buffer)
      for (const name of names.split(':')) bads.add(name)
    } else if (parent === 101 && kind === 200) {
      requireValid(count === undefined)
      count = await value()
      requireValid(count > 0 && count <= 512, 'FIF 仅支持 1–512 道。')
    } else if (parent === 101 && kind === 201) {
      requireValid(rate === undefined && (t === 4 && size === 4 || t === 5 && size === 8))
      const field = await bytes(file, start, size, signal)
      rate = size === 4 ? field.getFloat32(0) : field.getFloat64(0)
      requireValid(rate >= 2 && rate <= 32000, 'FIF 采样率必须在 2–32000 Hz。')
    } else if (parent === 101 && kind === 203) {
      requireValid(t === 30 && size === 96 && channels.length < 512)
      const sensor = await bytes(file,start,size,signal)
      sensors.push(new Uint8Array(sensor.buffer).join(','))
      channels.push(parseChannel(sensor,channels.length+1))
    } else if (inRaw && kind === 208) {
      requireValid(!n && !skip && first === undefined)
      first = await value()
    } else if (inRaw && kind === 209) {
      requireValid(last === undefined)
      last = await value()
    } else if (inRaw && kind === 228) {
      requireValid(declared === undefined)
      declared = await value()
    } else if (kind === 300) {
      requireValid(inRaw, '此 FIF 不是连续原始记录。')
      requireValid(formats.has(t) && (!format || format === t), 'FIF 缓冲区使用复数、混合或不支持的编码。')
      format = t
      const samples = size / (count * formats.get(t)[0])
      requireValid(Number.isSafeInteger(samples) && samples > 0, 'FIF 缓冲区中样点不完整。')
      requireValid(!refs.has(2),'FIF 分卷引用后仍有波形。')
      if (!n && skip) {
        first = (first ?? 0) + samples * skip
        requireValid(Number.isSafeInteger(first) && first <= 2147483647,'FIF 前置跳段计数超限。')
        notes.push('已跳过开头未记录的缓冲区，时间从首个实存样点计。')
      }
      blocks.push({start, index: n, end: n + samples})
      n += samples
    } else if (inRaw) requireValid([103,108,110].includes(kind), 'FIF 原始记录含无法识别的分段信息。')
  }
  requireValid(!stack.length)
  requireValid(raw && n > 0, '未找到可读取的单段 FIF 原始波形。')
  const firstSample = first ?? 0
  requireValid(n / rate <= 1e7 && (last === undefined || last === firstSample + n - 1) &&
    (declared === undefined || declared === n), 'FIF 首末样点或时长与记录不符。')
  const names = new Set(channels.map(c => c.name))
  requireValid(names.size === count && [...bads].every(name => names.has(name)), 'FIF 通道重名或坏道表无法匹配。')
  for (const c of channels) {
    c.rate = rate
    c.n = n
    if (bads.has(c.name)) c.disabled = '坏道'
    if (c.disabled) c.canLocate = false
  }
  if (projs) notes.push('仅显示原始读数，未应用文件中的未启用投影。')
  if (firstSample) notes.push('事件从文件首个存储样点计时。仪器首样点编号为 ' + firstSample + '。')
  const [width, getter] = formats.get(format), stride = count * width
  const gains = channels.map(c => c.disabled ? null : c.gain)
  const events = []
  if (hasAnnotations) {
    const a = annotation.get(3568), b = annotation.get(3569), names = annotation.get(206), origin = annotation.get(204)
    requireValid(a && b && names && a.byteLength === b.byteLength && (!origin || date &&
      origin.getFloat64(0) === date[0] && origin.getFloat64(8) === date[1]),'FIF 注释时钟无法确认。')
    const extras=annotation.get(106)
    if(extras)requireValid(/^\[\s*\{\s*\}(?:\s*,\s*\{\s*\})*\s*\]$/.test(label(extras.buffer)),'FIF 注释含扩展信息，请先导出单独的事件表。')
    const descriptions = label(names.buffer).split(':')
    requireValid(descriptions.length === a.byteLength/4,'FIF 注释数量不匹配。')
    descriptions.forEach((name,j)=>{
      const onset = a.getFloat32(j*4), duration = b.getFloat32(j*4)-onset
      requireValid(name && !/bad|edge|boundary|skip|gap|discontinu|segment|&#/i.test(name) &&
        Number.isFinite(onset) && duration >= 0 && duration <= 1e7,'FIF 注释包含坏段、缺口或无法识别的标记，请先导出连续段。')
      events.push({name:name.slice(0,60),number:j+1,onset,duration})
    })
  }
  const signature = JSON.stringify([sensors,rate,format,date,measId,[...bads].sort(),projs])
  return {channels, firstSample, notes, refs, signature, events, measId, n, skip, tags, async read(i, a, b, cancel) {
    cancel?.throwIfAborted()
    requireValid(Number.isInteger(i) && i >= 0 && i < count && gains[i] !== null, '此 FIF 通道不可用。')
    requireValid(Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 0 && b <= n &&
      b > a && b - a <= 65536 && (b-a)*count <= 16777216, 'FIF 时间窗越界或过长。')
    const values = new Float64Array(b - a)
    const chunk = Math.floor(2**20 / stride)
    for (const block of blocks) {
      if (block.end <= a) continue
      if (block.index >= b) break
      for (let j = Math.max(a, block.index); j < Math.min(b, block.end); j += chunk) {
        const take = Math.min(b, block.end, j + chunk) - j
        const view = await bytes(file, block.start + (j-block.index)*stride, take*stride, cancel)
        for (let k = 0; k < take; k++) {
          const value = view[getter](k*stride + i*width) * gains[i]
          requireValid(Number.isFinite(value), 'FIF 时间窗含无效读数。')
          values[j+k-a] = value
        }
      }
    }
    return values
  }}
}
export {readFif as fif}

// Limit both compressed input chunks and total native decompressor output.
// A small input chunk bounds the output queued before the next pull.
export async function unpack(blob, codec, budget, signal) {
  requireValid(typeof DecompressionStream === 'function','浏览器不支持本机解压，请使用新版浏览器。')
  let offset = 0
  const input = new ReadableStream({async pull(controller) {
    signal?.throwIfAborted()
    if (offset >= blob.size) return controller.close()
    const end = Math.min(offset+4096,blob.size)
    const chunk = new Uint8Array(await blob.slice(offset,end).arrayBuffer())
    requireValid(chunk.length === end-offset)
    controller.enqueue(chunk)
    offset = end
  }})
  const reader = input.pipeThrough(new DecompressionStream(codec)).getReader()
  const chunks = []
  try {
    for (;;) {
      signal?.throwIfAborted()
      const {value,done} = await reader.read()
      if (done) break
      budget.left -= value.length
      if (budget.left < 0) break
      chunks.push(value)
    }
  } catch {
    signal?.throwIfAborted()
    throw Error('本机解压失败，请核实文件是否完整。')
  } finally { await reader.cancel().catch(()=>{}) }
  signal?.throwIfAborted()
  requireValid(budget.left >= 0,'解压内容累计超过 96 MiB，请先用原软件另存为较小的文件。')
  return new Blob(chunks)
}

function safeName(s) {
  return typeof s === 'string' && s.length <= 512 && !/^[.]|[\\/:?#%\0-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(s)
}
export function companion(all,e,name,ext) {
  requireValid(e && all && safeName(name) && !e.duplicate && !e.clash,'请在同一目录选择文件和配套数据，不支持路径或链接。')
  const matches = all.filter(x=>x.dir===e.dir && x.file.name===name)
  requireValid(matches.length===1,'缺少同目录的 '+ext+' 文件，或存在同名冲突。请重新选择完整目录。')
  const x=matches[0]
  requireValid(!x.clash && !x.duplicate && x.root===e.root &&
    Object.keys(x.keys||{}).every(k=>k==='split'||x.keys[k]===e.keys?.[k]),'配套文件标识与采集不一致。')
  return x
}
const splitError = 'FIF 分卷断裂、卷号不符或缺少关联。请选完整目录，从第一卷打开。'
export async function readFif(file,signal,all,e) {
  const parts=[], sources=[], names=new Set(), budget={left:96*2**20}
  requireValid(!e || e.file===file && !e.duplicate && !e.clash,splitError)
  const initial=file.name||''
  const split=initial.match(/(^|_)split-(\d+)(?=_)/)
  const bidsName=index=>initial.replace(/(^|_)split-(\d+)(?=_)/,(_,sep,s)=>sep+'split-'+String(index+1).padStart(s.length,'0'))
  requireValid(!split || (+split[2]===1 && initial.match(/(^|_)split-\d+(?=_)/g).length===1),splitError)
  let n=0, total=0, tagCount=0
  for (;;) {
    const j=parts.length, name=file.name||''
    requireValid(j<64 && !names.has(name) && (!split || bidsName(j)===name),splitError)
    names.add(name)
    let local=file
    if (/\.fif\.gz$/i.test(name)) {
      requireValid(file.size<=96*2**20,'压缩文件超过 96 MiB。')
      local=await unpack(file,'gzip',budget,signal)
    }
    total+=local.size
    requireValid(total<=8*2**30,'FIF 合计超过 8 GiB。')
    const p=await part(local,signal), prev=p.refs.get(1), next=p.refs.get(2)
    tagCount+=p.tags
    requireValid(tagCount<=131072,'FIF 分卷标签合计过多。')
    // MNE's BIDS writer renames the first part after it has saved its
    // unsplit basename for the reverse hint in part 2. Reject any ambiguity.
    const oldName=initial.replace(/(^|_)split-\d+_/,'$1')
    const renamed=j===1 && split && prev?.reverseHint && prev.name===oldName &&
      !all.some(x=>x.dir===e.dir && x.file.name===oldName)
    requireValid(j ? prev && prev.num===j-1 && (prev.name ? prev.name===parts[j-1].name || renamed : !!split) : !prev,splitError)
    if (j) {
      const first=parts[0]
      requireValid(!p.skip && p.firstSample===first.firstSample+n,'FIF 分卷首样点不连续，无法跨卷读取。')
      requireValid(first.signature===p.signature,'FIF 分卷的传感器、标定、时钟、测量或坏道不一致。')
      requireValid(JSON.stringify(first.events)===JSON.stringify(p.events),'FIF 各卷内嵌注释不一致。')
    }
    for (const ref of p.refs.values()) requireValid(!ref.id || ref.id===p.measId,'FIF 分卷的测量标识不符。')
    parts.push({...p,name,start:n})
    n+=p.n
    if (!next) break
    requireValid(next.num===j+1 && (next.name || split),splitError)
    const target=next.name||bidsName(j+1)
    requireValid(!split || target===bidsName(j+1),splitError)
    const x=companion(all,e,target,'FIF 分卷')
    sources.push(x)
    file=x.file
  }
  if (split) {
    requireValid(parts.length>1,splitError)
    const key=s=>s.replace(/(^|_)split-\d+(?=_)/,'$1split-*')
    requireValid(all.filter(x=>x.dir===e.dir && key(x.file.name)===key(initial)).length===parts.length,splitError)
  }
  const {channels,notes,firstSample,events}=parts[0],rate=channels[0].rate
  requireValid(n/rate<=1e7,malformed)
  for(const c of channels)c.n=n
  for(const ev of events) {
    ev.onset-=firstSample/rate
    requireValid(ev.onset>=-1e-5 && ev.onset<n/rate,'FIF 注释超出记录时间。')
    ev.onset=Math.max(0,ev.onset)
  }
  if (parts.length>1) notes.push('已核对同目录 '+parts.length+' 卷的通道、时钟和连续样点。')
  if (budget.left<96*2**20) notes.push('已在本机解压 FIF。')
  return {channels,notes,events,sources,firstSample,async read(i,a,b,cancel) {
    cancel?.throwIfAborted()
    requireValid(Number.isInteger(i)&&channels[i]&&!channels[i].disabled,'此 FIF 通道不可用。')
    requireValid(Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a>=0&&a<b&&b<=n&&b-a<=65536&&
      (b-a)*channels.length<=16777216,'FIF 时间窗越界或过长。')
    const out=new Float64Array(b-a)
    for(const p of parts) {
      const left=Math.max(a,p.start), right=Math.min(b,p.start+p.n)
      if(left<right)out.set(await p.read(i,left-p.start,right-p.start,cancel),left-a)
    }
    return out
  }}
}
