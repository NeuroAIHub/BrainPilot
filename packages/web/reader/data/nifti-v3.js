// NIfTI-1 single-file preview. The only coordinate system exposed is the voxel grid.
const MiB = 1024 * 1024
const LIMIT = 128 * MiB
const limits = '仅支持单文件 NIfTI-1（.nii 或 .nii.gz），原文件和解压后各不超过 128 MiB。'
const bad = message => { throw new Error(message) }
const types = new Map([
  [2, [1, 'getUint8']], [256, [1, 'getInt8']],
  [4, [2, 'getInt16']], [512, [2, 'getUint16']],
  [8, [4, 'getInt32']], [768, [4, 'getUint32']],
  [16, [4, 'getFloat32']], [64, [8, 'getFloat64']]
])

function parse(h) {
  const le = h.getInt32(0, true) === 348
  if (h.getInt32(0, le) !== 348 || h.getUint32(344) !== 0x6e2b3100) bad(limits)
  const i16 = p => h.getInt16(p, le)
  const f32 = p => h.getFloat32(p, le)
  const rank = i16(40)
  const dim = [i16(42), i16(44), i16(46)]
  const frames = rank === 4 ? i16(48) : 1
  if (![3, 4].includes(rank) || dim.some(n => n < 1 || n > 512) || frames < 1 || frames > 4096) {
    bad('请选用三维或四维影像，每个空间轴为 1–512 个体素，最多 4096 帧。')
  }
  const [bytes, getter] = types.get(i16(70)) || []
  if (!bytes || bytes * 8 !== i16(72)) bad('请使用位深匹配的标量影像（8、16、32 位整数或 32、64 位浮点数）。')
  const offset = f32(108)
  if (!Number.isSafeInteger(offset) || offset < 352) bad('影像数据起点无效，请检查文件或重新导出。')
  const size = dim[0] * dim[1] * dim[2] * frames * bytes
  if (offset + size > LIMIT) bad(limits)
  const slope = f32(112)
  const intercept = slope === 0 ? 0 : f32(116)
  if (!Number.isFinite(slope) || !Number.isFinite(intercept)) bad('强度缩放参数无效，请检查文件。')
  const units = h.getUint8(123)
  const step = f32(92)
  const unit = ({8:'s', 16:'ms', 24:'μs'})[units & 56]
  const spacing = [f32(80), f32(84), f32(88)]
  const space = ({1:'m', 2:'mm', 3:'μm'})[units & 7]
  return {
    dim, frames, offset, size, bytes, getter, le, slope:slope || 1, intercept,
    time:unit && Number.isFinite(step) && step > 0 ? {step, unit} : null,
    spacing:spacing.every(v => Number.isFinite(v) && v > 0) ? spacing : null,
    space:space || '单位未知'
  }
}

const truncated = '影像数据不完整，请重新选择完整的单文件影像。'

async function inflate(file, signal) {
  if (typeof DecompressionStream === 'undefined') bad('当前浏览器无法解压，请先在本地解压后打开 .nii 文件。')
  // Limit input per pull as well as total output. A single native inflate call
  // must not be given a whole highly compressible file before the size check.
  let read = 0, input, cursor = 0
  const chunks = new ReadableStream({
    async pull(controller) {
      signal.throwIfAborted()
      if (!input || cursor >= input.length) {
        if (read === file.size) return controller.close()
        input = new Uint8Array(await file.slice(read, read + MiB).arrayBuffer())
        signal.throwIfAborted()
        if (!input.length) bad(truncated)
        read += input.length
        cursor = 0
      }
      controller.enqueue(input.subarray(cursor, cursor + 4096))
      cursor += 4096
    }
  })
  const reader = chunks.pipeThrough(new DecompressionStream('gzip'), {signal}).getReader()
  const header = new Uint8Array(348)
  let meta, data, total = 0, complete = false
  try {
    while (true) {
      signal.throwIfAborted()
      const {value, done} = await reader.read().catch(() => {
        signal.throwIfAborted()
        bad('压缩文件损坏或不完整，请在本地检查并解压后重试。')
      })
      signal.throwIfAborted()
      if (done) { complete = true; break }
      const end = total + value.length
      if (end > LIMIT) bad(limits)
      if (!meta) {
        header.set(value.subarray(0, header.length - total), total)
        if (end >= header.length) {
          meta = parse(new DataView(header.buffer))
          data = new Uint8Array(meta.size)
        }
      }
      if (meta && end > meta.offset) {
        if (end > meta.offset + meta.size) bad('解压数据超出影像声明的大小，请检查文件。')
        data.set(value.subarray(Math.max(0, meta.offset - total)), Math.max(0, total - meta.offset))
      }
      total = end
    }
    if (!meta || total < meta.offset + meta.size) bad(truncated)
    return {meta, data}
  } finally {
    if (!complete) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

async function plain(file, signal) {
  if (file.size < 352) bad(truncated)
  const header = await file.slice(0, 348).arrayBuffer()
  signal.throwIfAborted()
  const meta = parse(new DataView(header))
  if (file.size < meta.offset + meta.size) bad(truncated)
  const data = new Uint8Array(meta.size)
  for (let pos = 0; pos < meta.size; pos += 2 * MiB) {
    signal.throwIfAborted()
    const end = Math.min(meta.size, pos + 2 * MiB)
    const bytes = await file.slice(meta.offset + pos, meta.offset + end).arrayBuffer()
    signal.throwIfAborted()
    if (bytes.byteLength !== end - pos) bad(truncated)
    data.set(new Uint8Array(bytes), pos)
  }
  return {meta, data}
}

const pause = () => new Promise(resolve => setTimeout(resolve, 0))

export async function readVolume(file, signal) {
  signal.throwIfAborted()
  if (!file || file.size > LIMIT || !/\.nii(?:\.gz)?$/i.test(file.name)) bad(limits)
  const {meta, data} = await (/\.gz$/i.test(file.name) ? inflate : plain)(file, signal)
  signal.throwIfAborted()
  const view = new DataView(data.buffer)
  const {dim:[nx,ny,nz], bytes, le, getter, slope, intercept} = meta
  const raw = view[getter].bind(view)
  const at = p => raw(p, le) * slope + intercept
  // One grayscale scale across frames. Yield between bounded batches.
  let low = Infinity, high = -Infinity
  for (let start = 0; start < data.length; start += 2 * MiB) {
    if (start) await pause()
    signal.throwIfAborted()
    const end = Math.min(start + 2 * MiB, data.length)
    for (let p = start; p < end; p += bytes) {
      const v = at(p)
      if (!Number.isFinite(v)) bad('影像包含缺失值、无限值或缩放溢出，请先在本地检查数据。')
      low = Math.min(low, v)
      high = Math.max(high, v)
    }
  }
  if (!Number.isFinite(high - low)) bad('影像强度范围过大，请检查缩放参数。')
  return {...meta, low, high, value:(i,j,k,t) => at(bytes * (i + nx * (j + ny * (k + nz * t))))}
}

async function synthetic(signal) {
  // A procedural bilateral phantom with two time-varying sources.
  const dim = [81, 93, 65], frames = 48
  const n = dim[0] * dim[1] * dim[2]
  const base = new Float32Array(n), activity = new Float32Array(n)
  const wave = Array.from({length:frames}, (_,t) => Math.sin(t * .31) + .3 * Math.sin(t * .85))
  let p = 0
  for (let k = 0; k < dim[2]; k++) {
    if (k % 16 === 0) await pause()
    signal.throwIfAborted()
    for (let j = 0; j < dim[1]; j++) for (let i = 0; i < dim[0]; i++, p++) {
      const x = (i-40)/39, y = (j-46)/45, z = (k-32)/31
      const r = (Math.abs(x)-.07)**2 * 1.18 + y*y + z*z
      const fold = Math.sin(24 * x + 3 * Math.sin(9*y+z)) * Math.cos(20*y+12*z)
      if (r > .96 + .04 * fold) continue
      const cavity = ((Math.abs(x)-.15)/.085)**2 + ((y+.06)/.36)**2 + (z/.18)**2
      base[p] = cavity < 1 ? 28 : 150 - 48*r + (r > .57 ? 40 : 9)*fold + 8*Math.sin(18*z+7*x)
      activity[p] = 8 + 43 * Math.exp(-12*((Math.abs(x)-.46)**2 + (y-.15)**2 + z*z)) * Math.sign(x)
    }
  }
  return {
    dim, frames, time:{step:1.5,unit:'s'}, spacing:[2,2,2], space:'mm', low:0, high:240,
    value(i,j,k,t) {
      const pos = i + dim[0] * (j + dim[1] * k)
      return base[pos] + activity[pos] * wave[t]
    }
  }
}

const fmt = n => String(Number(n.toPrecision(7)))
const axes = 'IJK'
const planes = [[0,1,2], [0,2,1], [1,2,0]]
const label = p => axes[p[0]] + axes[p[1]]
const edge = 600
const clamp = (num, n) => Math.min(n - 1, Math.max(0, num))
const clickPoint = (canvas, event) => {
  const box = canvas.getBoundingClientRect()
  return [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height]
}

function sliceView(canvas, plane, volume) {
  const [a,b] = plane
  const width = volume.dim[a], height = volume.dim[b]
  const source = canvas.ownerDocument.createElement('canvas')
  source.width = width
  source.height = height
  const ctx = source.getContext('2d')
  const pixels = ctx.createImageData(width,height)
  const target = canvas.getContext('2d')
  // Each plane has the same index scale on its two axes. Letterbox outside the data.
  const size = edge / Math.max(width,height)
  const left = (edge - width*size)/2, top = (edge - height*size)/2
  const {low, high} = volume
  return {
    locate(event) {
      const [x,y] = clickPoint(canvas, event)
      const u = Math.floor((x*edge-left)/size), v = Math.floor((y*edge-top)/size)
      if (u < 0 || u >= width || v < 0 || v >= height) return null
      return [u, height-1-v]
    },
    paint(pos, frame, selected) {
      const ijk = pos.slice()
      let p = 0
      for (let row=height-1; row>=0; row--) {
        ijk[b] = row
        for (let col=0; col<width; col++) {
          ijk[a] = col
          const v = volume.value(ijk[0], ijk[1], ijk[2], frame)
          const gray = high === low ? 128 : 255 * ((v - low) / (high - low))
          pixels.data[p++] = gray
          pixels.data[p++] = gray
          pixels.data[p++] = gray
          pixels.data[p++] = 255
        }
      }
      ctx.putImageData(pixels,0,0)
      target.fillStyle = '#171d2c'
      target.fillRect(0,0,edge,edge)
      target.imageSmoothingEnabled = false
      target.drawImage(source,left,top,width*size,height*size)
      if (!selected) return
      const x = left+(pos[a]+.5)*size, y = top+(height-pos[b]-.5)*size
      target.beginPath()
      target.moveTo(left,y); target.lineTo(x-6,y)
      target.moveTo(x+6,y); target.lineTo(edge-left,y)
      target.moveTo(x,top); target.lineTo(x,y-6)
      target.moveTo(x,y+6); target.lineTo(x,edge-top)
      for (const [color, line] of [['#171d2c', 6], ['#edf0ff', 3]]) {
        target.strokeStyle = color
        target.lineWidth = line
        target.stroke()
      }
    }
  }
}

function trace(canvas, volume, point, frame) {
  const ctx = canvas.getContext('2d')
  const samples = Array.from({length:volume.frames}, (_,i) => volume.value(...point,i))
  const min = Math.min(...samples), max = Math.max(...samples)
  const x = i => 12 + i * (canvas.width-24) / (samples.length-1)
  const y = v => max === min ? canvas.height/2 : 16 + ((max-v)/(max-min)) * (canvas.height-32)
  ctx.fillStyle = '#f6f8fb'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle = '#596783'
  ctx.fillRect(x(frame)-1.5,0,3,canvas.height)
  ctx.beginPath()
  samples.forEach((v,i) => ctx.lineTo(x(i),y(v)))
  ctx.strokeStyle = '#5148ec'
  ctx.lineWidth = 4
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(x(frame), y(samples[frame]), 8, 0, 2*Math.PI)
  ctx.fillStyle = '#5148ec'
  ctx.fill()
  return '此点各帧强度 ' + fmt(min) + ' 至 ' + fmt(max)
}

export async function openPreview({root, file, order, demo, signal, bind, moved, resume}) {
  signal.throwIfAborted()
  root.textContent = demo ? '正在生成合成影像…' : '正在本地读取影像并检查强度范围…'
  let volume
  try {
    volume = await (demo ? synthetic(signal) : readVolume(file, signal))
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof Error && error.constructor === Error) throw error
    bad('无法读取影像，请检查文件是否可用。' + limits)
  }
  signal.throwIfAborted()
  root.replaceChildren()
  const {dim, frames, time, spacing, space} = volume
  const source = demo ? '合成演示' : '本地影像 ' + order
  const unit = demo ? '任意单位' : '单位未知'
  const position = dim.map(n => Math.floor(n/2))
  let frame = 0, selected = true
  const make = (parent, tag, id, text) => {
    const el = root.ownerDocument.createElement(tag)
    if (id) el.id = 'nifti-' + id
    if (text) el.textContent = text
    if (tag === 'button') el.type = 'button'
    parent.append(el)
    return el
  }
  const bar = make(root,'div','bar')
  const value = make(bar,'output','value')
  const reset = make(bar,'button','reset','回中心')
  const clear = make(bar,'button','clear','清除选点')
  const grid = make(root,'div','grid')
  const views = planes.map(plane => {
    const card = make(grid,'div')
    const caption = make(card,'div')
    const canvas = make(card,'canvas',label(plane).toLowerCase())
    canvas.width = canvas.height = edge
    canvas.tabIndex = 0
    const {paint, locate} = sliceView(canvas,plane,volume)
    const [a,b,c] = plane
    canvas.addEventListener('click',event => {
      const point = locate(event)
      if (!point) return
      position[a] = point[0]
      position[b] = point[1]
      selected = true
      render()
    }, {signal})
    canvas.addEventListener('keydown',event => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const move = {ArrowLeft:[a,-1], ArrowRight:[a,1], ArrowUp:[b,1], ArrowDown:[b,-1],
        PageUp:[c,1], PageDown:[c,-1], Enter:[c,0]}[event.key]
      if (!move) return
      event.preventDefault()
      const [axis, delta] = move
      position[axis] = clamp(position[axis]+delta,dim[axis])
      selected = true
      render()
    }, {signal})
    return {canvas,caption,plane,paint}
  })
  const timeline = make(root,'div','timeline')
  const frameLabel = make(timeline,'label','time')
  frameLabel.htmlFor = 'nifti-frame'
  const slider = make(timeline,'input','frame')
  slider.type = 'range'
  slider.min = 1
  slider.max = frames
  slider.step = 1
  slider.value = 1
  slider.hidden = frames < 2
  const trend = make(root,'div','trend')
  const range = make(trend,'div','range')
  const chart = make(trend,'canvas','trace')
  chart.width = 1600
  chart.height = 152
  chart.setAttribute('aria-label','选中体素按帧排列的强度曲线，点击换帧，或用上方滑块逐帧查看')
  const geometry = dim.join(' × ') + ' 体素 · ' + (spacing ? '间距 ' + spacing.map(fmt).join(' × ') + ' ' + space : '间距未知')
  const gray = '灰度 ' + fmt(volume.low) + ' 至 ' + fmt(volume.high)
  const basis = '按体素网格显示，I/J/K 从 0 起，不标注解剖方向'
  make(root,'p','help','点击切面或用方向键选点，Page Up / Down 翻层，Esc 清除。' + (frames>1 ? '拖动滑块或点击曲线换帧。' : ''))
  make(root,'p','meta',geometry + ' · ' + gray + '。' + basis + '。')
  function render() {
    moved?.()
    if (signal.aborted) return
    const ijk = position.map((p,i) => axes[i]+'='+p).join('  ')
    value.textContent = selected ? ijk + '  ·  强度 ' + fmt(volume.value(...position,frame)) + '（' + unit + '）' : '点击任一切面重新选点'
    clear.disabled = !selected
    for (const {canvas,caption,plane,paint} of views) {
      const [a,b,c] = plane
      caption.textContent = axes[a]+' →  '+axes[b]+' ↑   ·   '+axes[c]+'='+position[c]
      canvas.setAttribute('aria-label',label(plane)+' 切面，'+caption.textContent+'，方向键选点，Page Up 或 Page Down 翻层')
      paint(position,frame,selected)
    }
    slider.value = frame+1
    frameLabel.textContent = '第 ' + (frame+1) + ' / ' + frames + ' 帧' + (frames < 2 ? '' :
      time ? ' · 距首帧 ' + fmt(frame*time.step) + ' ' + time.unit : ' · 时间间隔未知')
    trend.hidden = frames < 2 || !selected
    if (!trend.hidden) range.textContent = trace(chart,volume,position,frame) + '（' + unit + '） · 第 1 至 ' + frames + ' 帧'
  }
  function deselect() { selected = false; render() }
  root.addEventListener('keydown',event => {
    if (event.key === 'Escape' && selected) {
      event.preventDefault()
      event.stopPropagation()
      deselect()
    }
  },{signal})
  clear.addEventListener('click',deselect,{signal})
  reset.addEventListener('click',() => {
    dim.forEach((n,i) => { position[i] = Math.floor(n/2) })
    selected = true
    render()
  },{signal})
  slider.addEventListener('input',() => {
    frame = clamp(Math.round(Number(slider.value))-1,frames)
    render()
  },{signal})
  chart.addEventListener('click',event => {
    const x = clickPoint(chart,event)[0] * chart.width
    frame = clamp(Math.round((x-12)/(chart.width-24)*(frames-1)),frames)
    render()
  },{signal})
  if (resume) {
    position.splice(0,3,...resume.position)
    frame=resume.frame
    selected=true
  }
  bind?.(()=>{
    if (!selected) throw Error('请先点击切面选择体素。')
    let min=Infinity,max=-Infinity
    for (let t=0;t<frames;t++) {
      const v=volume.value(...position,t)
      min=Math.min(min,v)
      max=Math.max(max,v)
    }
    const [i,j,k]=position
    return {state:{position:[...position],frame},stats:{i,j,k,frame:frame+1,frames,value:+volume.value(...position,frame).toPrecision(9),min:+min.toPrecision(9),max:+max.toPrecision(9)}}
  })
  render()
}
