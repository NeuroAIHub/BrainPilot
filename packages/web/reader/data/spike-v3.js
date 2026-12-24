// Time is stored as integer nanoseconds. Seven days and all view arithmetic
// are inside the exact integer range of Number.
const SECOND = 1_000_000_000
const LIMIT = 604800 * SECOND
const PAGE = 16
const unitNames = ['unit_id', 'unit', 'unitid', 'cluster_id', 'cluster', 'clusterid', 'spike_clusters']
const timeName = /^(?:time|timestamp|spike_time|spike_times)_(s|sec|seconds|ms|us|ns)$/
const scales = {s: 9, sec: 9, seconds: 9, ms: 6, us: 3, ns: 0}

function nanoseconds(text, scale) {
  if (text.length > 40) return NaN
  const parts = /^\+?(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d{1,3}))?$/.exec(text)
  if (!parts || !(parts[1] || parts[2])) return NaN
  const frac = parts[2] || ''
  const digits = (parts[1] + frac).replace(/^0+/, '')
  if (!digits) return 0
  const shift = scale + Number(parts[3] || 0) - frac.length
  if (digits.length + shift > 15 || digits.length + shift <= 0) return NaN
  if (shift < 0 && /[1-9]/.test(digits.slice(shift))) return NaN
  return shift < 0 ? Number(digits.slice(0, shift)) : Number(digits) * 10 ** shift
}

function seconds(n) {
  const fraction = String(n % SECOND).padStart(9, '0').replace(/0+$/, '')
  return String(Math.floor(n / SECOND)) + (fraction ? '.' + fraction : '')
}

function cell(raw) {
  const s = raw.trim()
  if (!s.includes('"')) return s
  if (!/^"[^"]*"$/.test(s)) throw new Error('请使用简单表格，去掉单元格内的引号、分隔符或换行。')
  return s.slice(1, -1)
}

function summarize(groups, total) {
  let first = LIMIT, last = 0
  const units = []
  for (const [id, times] of groups) {
    times.sort((a,b) => a - b)
    first = Math.min(first, times[0])
    last = Math.max(last, times[times.length - 1])
    units.push({id, times})
  }
  if (!total) throw new Error('没有放电事件。请在表头下添加单元 ID 和放电时间。')
  // Padding is only for drawing. It never implies recording coverage.
  const pad = Math.min(SECOND, Math.max(1_000_000, Math.ceil((last - first) / 50)))
  return {units, total, first, last, start: Math.max(0, first - pad), end: Math.min(LIMIT, last + pad)}
}

async function readTable(file, signal) {
  if (!file || !file.size || file.size > 8 * 1024 ** 2)
    throw new Error('请选取非空、最大 8 MiB 的放电事件 CSV 或 TSV。')
  let text
  try {
    const bytes = await file.arrayBuffer()
    signal.throwIfAborted()
    text = new TextDecoder('utf-8', {fatal: true}).decode(bytes)
  } catch {
    signal.throwIfAborted()
    throw new Error('无法读取，请重新选择 UTF-8 编码的放电事件表。')
  }
  const lines = text.matchAll(/[^\n\r]+/g)
  let columns, separator, unit, time, scale, total = 0, rows = 0
  const groups = new Map()
  for (const [line] of lines) {
    if (++rows > 202000 || line.length > 4096)
      throw new Error('请精简表格，每行最多 4096 个字符，全表最多 202000 行。')
    if (rows % 4096 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0))
      signal.throwIfAborted()
    }
    if (!line.trim()) continue
    if (!columns) {
      separator = line.includes('\t') ? '\t' : ','
      columns = line.split(separator).map(s => cell(s).trim().toLowerCase())
      const times = columns.filter(s => timeName.test(s))
      if (columns.length > 32 || columns.includes('') || new Set(columns).size !== columns.length ||
          times.length !== 1 || columns.filter(s => unitNames.includes(s)).length !== 1)
        throw new Error('请用英文逗号或制表符分列，保留唯一的单元列和带单位的时间列，例如 unit_id,time_s。最多 32 列。')
      unit = columns.findIndex(s => unitNames.includes(s))
      time = columns.indexOf(times[0])
      scale = scales[timeName.exec(times[0])[1]]
      continue
    }
    if (++total > 200000) throw new Error('最多预览 200000 个事件，请先按时段拆分。')
    const fields = line.split(separator)
    if (fields.length !== columns.length || fields.some(s => s.includes('"') && !/^"[^"]*"$/.test(s.trim())))
      throw new Error('请检查第 ' + total + ' 条事件的分列和引号，确保列数与表头相同。')
    const id = cell(fields[unit])
    if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,63}$/u.test(id))
      throw new Error('请检查第 ' + total + ' 条事件的单元 ID，使用 1–64 位文字、数字、下划线、短横线或非首位小数点。')
    const stamp = nanoseconds(cell(fields[time]).trim(), scale)
    if (!(stamp >= 0 && stamp < LIMIT))
      throw new Error('请检查第 ' + total + ' 条事件的时间，需在 0 秒至 604800 秒之间（不含终点），精度最多到纳秒。')
    if (!groups.has(id)) {
      if (groups.size === 256) throw new Error('最多预览 256 个单元，请先按单元拆分。')
      groups.set(id, [])
    }
    groups.get(id).push(stamp)
  }
  return summarize(groups, total)
}

function example() {
  let seed = 217, total = 0
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return (seed + 0.5) / 4294967296
  }
  const groups = new Map()
  for (let i = 0; i < PAGE; i++) {
    const times = []
    for (let t = 0; t < 12; t += 0.002 + random() * 0.02) {
      const peak = i < 8 ? 3 + i * .17 : 7 + (i - 8) * .23
      const rate = 2 + i % 4 + 27 * Math.exp(-((t - peak) ** 2) / .48)
      if ((t < 5.5 || t >= 6.2) && random() < rate * .012)
        times.push(Math.round(t * 1e6) * 1000)
    }
    groups.set('U' + (i + 1), times)
    total += times.length
  }
  return {...summarize(groups, total), start: 0, end: 12 * SECOND}
}

function lowerBound(times, t) {
  let lo = 0, hi = times.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (times[mid] < t) lo = mid + 1
    else hi = mid
  }
  return lo
}

function inView(units, start, end) {
  return units.map(({times}) => {
    const from = lowerBound(times, start)
    const to = lowerBound(times, end)
    return {from, to, count: to - from}
  })
}

function element(tag, parent, text, id) {
  const item = document.createElement(tag)
  if (id) item.id = 'spike-' + id
  if (text) item.textContent = text
  parent.append(item)
  return item
}

function row(root) {
  const line = element('div', root)
  line.className = 'spike-row'
  return line
}

function action(root, id, text, run) {
  const button = element('button', root, text, id)
  button.type = 'button'
  button.addEventListener('click', run)
  return button
}

function timeInput(root, id, title) {
  const label = element('label', root, title)
  const input = element('input', label, '', id)
  input.type = 'text'
  input.inputMode = 'decimal'
  input.autocomplete = 'off'
  input.maxLength = 40
  input.setAttribute('aria-label', title + '（秒）')
  return input
}

const left = 54, right = 64, top = 30
function paint(target, width, view, band) {
  const {data, source, start, end, selected, ranges, total, offset} = view
  const rows = Math.min(PAGE, data.units.length - offset)
  const pitch = rows < 8 ? 28 : 19
  const bottom = top + pitch * rows
  const height = bottom + 48
  const span = width - left - right
  if (target.width !== width * 2) target.width = width * 2
  if (target.height !== height * 2) target.height = height * 2
  const ctx = target.getContext('2d')
  if (!ctx) throw new Error('当前浏览器无法绘图，请用支持 Canvas 的浏览器重新打开。')
  ctx.setTransform(2,0,0,2,0,0)
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, width, height)
  const muted = '#596783', blue = '#5148ec', ink = '#171d2c', edge = '#dfe5ef'
  function label(text, x, y, align = 'left', color = muted, bold = false) {
    ctx.font = (bold ? '600 ' : '') + '12px system-ui, sans-serif'
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    ctx.fillStyle = color
    ctx.fillText(text, x, y)
  }
  label('序号', left - 12, 15, 'right')
  label(source + '  ·  放电栅格', left, 15, 'left', ink, true)
  label('窗内共 ' + total + ' 次', width - right, 15, 'right')
  label('次数', width - 10, 15, 'right')
  for (let i = 0; i < rows; i++) {
    const index = offset + i
    const active = index === selected
    const y = top + pitch * i
    ctx.fillStyle = active ? '#edf0ff' : i % 2 ? '#f6f8fb' : 'white'
    ctx.fillRect(0, y, width, pitch)
    if (active) {
      ctx.fillStyle = blue
      ctx.fillRect(0, y, 4, pitch)
    }
    label('#' + (index + 1), left - 12, y + pitch / 2, 'right', active ? blue : muted, active)
    label(String(ranges[index].count), width - 10, y + pitch / 2, 'right', active ? blue : ink, active)
  }
  const ticks = Math.min(Math.max(2, Math.floor(span / 128)), end - start)
  for (let i = 0; i <= ticks; i++) {
    const time = start + Math.round((end - start) * i / ticks)
    const x = left + (time - start) / (end - start) * span
    ctx.fillStyle = edge
    ctx.fillRect(x, top, 1, bottom - top)
    if (i === 0 || i === ticks || (span / ticks >= 125 && (end - start) / ticks >= 2))
      label(seconds(time), x, bottom + 13, 'center')
  }
  label('时间（秒） · 含起点，不含终点', width / 2, bottom + 34, 'center')
  for (let i = 0; i < rows; i++) {
    const index = offset + i
    const {from, to} = ranges[index]
    const {times} = data.units[index]
    const stroke = index === selected ? 2 : 1
    ctx.fillStyle = index === selected ? blue : ink
    let lastX = -1
    for (let j = from; j < to; j++) {
      const x = Math.floor((times[j] - start) / (end - start) * (span - stroke))
      if (x !== lastX) ctx.fillRect(left + x, top + pitch * i + 3, stroke, pitch - 6)
      lastX = x
    }
  }
  if (band) {
    ctx.fillStyle = blue
    ctx.globalAlpha = .16
    ctx.fillRect(Math.min(...band), top, Math.abs(band[1] - band[0]), bottom - top)
    ctx.globalAlpha = 1
  }
  return {width, span, bottom, pitch}
}

export async function openPreview({root, file, order, demo, signal, bind, moved, resume}) {
  signal.throwIfAborted()
  const data = demo ? example() : await readTable(file, signal)
  signal.throwIfAborted()
  const source = demo ? '合成示例' : '本地文件' + (Number.isSafeInteger(order) ? ' #' + order : '')
  const panel = element('div', root)
  const heading = row(panel)
  element('strong', heading, data.units.length + ' 个单元 · ' + data.total + ' 次放电')
  element('span', heading, '首末事件 ' + seconds(data.first) + ' – ' + seconds(data.last) + ' 秒')
  const controls = row(panel)
  const picker = element('select', controls, '', 'unit')
  picker.setAttribute('aria-label', '单元序号与原始 ID')
  element('option', picker, '所有单元').value = '-1'
  data.units.forEach(({id}, i) => {
    element('option', picker, '#' + (i + 1) + '  ·  ID ' + id).value = String(i)
  })
  const back = action(controls, 'back', '← 前移', () => pan(-1))
  const next = action(controls, 'next', '后移 →', () => pan(1))
  const plus = action(controls, 'in', '放大', () => zoom(.5))
  const minus = action(controls, 'out', '缩小', () => zoom(2))
  action(controls, 'reset', '清除选择', reset)
  const canvas = element('canvas', panel, '', 'raster')
  canvas.tabIndex = 0
  canvas.setAttribute('role', 'group')
  canvas.setAttribute('aria-label', '放电栅格，上下键选单元，左右键平移，加减键缩放，Esc 清除选择')
  const readout = element('div', panel, '', 'counts')
  readout.setAttribute('aria-live', 'polite')
  const range = row(panel)
  const from = timeInput(range, 'start', '起点')
  const to = timeInput(range, 'end', '终点')
  element('span', range, '秒')
  action(range, 'apply', '查看时段', apply).className = 'primary'
  const error = element('div', panel, '', 'error')
  error.setAttribute('role', 'alert')
  element('p', panel, '点行选单元，横拖放大时段。聚焦图后，↑↓ 选单元，←→ 平移，± 缩放，Esc 复位。')
  element('p', panel, '序号按 ID 首次出现顺序排列。密集标记可能重叠，次数按表中事件逐条计算。' +
    (demo ? '合成事件用于演示。' : '首末事件不代表录制边界，空窗仅表示表中没有事件。'))

  let start = data.start, end = data.end, selected = -1
  let view, geometry, drag, frame, stopped = false
  function redraw(band) {
    if (stopped || signal.aborted) return
    const width = Math.min(1600, Math.max(390, Math.round(canvas.getBoundingClientRect().width)))
    geometry = paint(canvas, width, view, band)
  }
  function update() {
    moved?.()
    drag = null
    error.textContent = ''
    const offset = Math.floor(Math.max(0, selected) / PAGE) * PAGE
    const ranges = inView(data.units, start, end)
    const total = ranges.reduce((n, r) => n + r.count, 0)
    view = {data, source, start, end, selected, ranges, total, offset}
    picker.value = String(selected)
    const page = data.units.length > PAGE ? ' · 显示 #' + (offset + 1) + '–#' + Math.min(offset + PAGE, data.units.length) : ''
    readout.textContent = '[' + seconds(start) + ', ' + seconds(end) + ') 秒' +
      (selected < 0 ? '' : ' · #' + (selected + 1) + ' 为 ' + ranges[selected].count + ' 次') +
      ' · 全部 ' + total + ' 次' + page
    canvas.setAttribute('aria-description', readout.textContent)
    from.value = seconds(start)
    to.value = seconds(end)
    back.disabled = start === 0
    next.disabled = end === LIMIT
    plus.disabled = end - start === 1
    minus.disabled = end - start === LIMIT
    redraw()
  }
  function reset() {
    selected = -1
    start = data.start
    end = data.end
    update()
  }
  function select(index) {
    selected = Math.max(0, Math.min(data.units.length - 1, index))
    update()
  }
  function apply() {
    const a = nanoseconds(from.value.trim(), 9), b = nanoseconds(to.value.trim(), 9)
    if (!(a >= 0 && b <= LIMIT && a < b)) {
      error.textContent = '请输入 0 至 604800 秒内的时段，起点须早于终点，精度最多到纳秒。当前图未改变。'
      return
    }
    start = a
    end = b
    update()
  }
  function move(a, size) {
    start = Math.max(0, Math.min(LIMIT - size, a))
    end = start + size
    update()
  }
  function pan(direction) {
    move(start + direction * Math.ceil((end - start) / 2), end - start)
  }
  function zoom(factor) {
    const size = Math.min(LIMIT, Math.max(1, Math.floor((end - start) * factor)))
    move(Math.floor((start + end - size) / 2), size)
  }
  picker.addEventListener('change', () => {
    selected = Number(picker.value)
    update()
  })
  panel.addEventListener('keydown', event => {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
    const key = event.key
    if (key === 'Escape') reset()
    else if (key === 'Enter' && (event.target === from || event.target === to)) apply()
    else if (event.target !== canvas) return
    else if (key === 'ArrowUp' || key === 'ArrowDown') select(selected + (key === 'ArrowUp' ? -1 : 1))
    else if (key === 'ArrowLeft' || key === 'ArrowRight') pan(key === 'ArrowLeft' ? -1 : 1)
    else if (key === '+' || key === '=' || key === '-') zoom(key === '-' ? 2 : .5)
    else return
    event.preventDefault()
    event.stopPropagation()
  })
  function pointer(e) {
    const rect = canvas.getBoundingClientRect()
    const x = (e.clientX - rect.left) * geometry.width / rect.width
    const y = (e.clientY - rect.top) * geometry.width / rect.width
    return {x: Math.max(left, Math.min(left + geometry.span, x)), y}
  }
  canvas.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return
    const {x,y} = pointer(e)
    if (y < top || y >= geometry.bottom) return
    canvas.focus({preventScroll:true})
    canvas.setPointerCapture(e.pointerId)
    drag = {id: e.pointerId, x, index: view.offset + Math.floor((y - top) / geometry.pitch)}
  })
  canvas.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return
    drag.to = pointer(e).x
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0
      if (drag?.to != null) redraw([drag.x, drag.to])
    })
  })
  canvas.addEventListener('pointerup', e => {
    if (drag?.id !== e.pointerId) return
    const x = pointer(e).x
    if (Math.abs(x - drag.x) < 5) return select(drag.index)
    const timeAt = p => start + Math.round((p - left) / geometry.span * (end - start))
    const a = timeAt(Math.min(drag.x, x)), b = timeAt(Math.max(drag.x, x))
    if (a < b) { start = a; end = b }
    update()
  })
  canvas.addEventListener('lostpointercapture', e => {
    if (drag?.id === e.pointerId) { drag = null; redraw() }
  })
  if (resume) ({start,end,selected}=resume)
  for (const input of [from,to]) input.addEventListener('input',()=>moved?.(),{signal})
  bind?.(()=>{
    if (selected<0) throw Error('请先在栅格中选一个放电单元。')
    if (nanoseconds(from.value.trim(),9)!==start || nanoseconds(to.value.trim(),9)!==end) throw Error('请先点「查看时段」更新图中的时间范围。')
    return {state:{start,end,selected},stats:{unit:selected+1,start:start/SECOND,end:end/SECOND,count:view.ranges[selected].count}}
  })
  update()
  const observer = new ResizeObserver(() => {
    drag = null
    redraw()
  })
  observer.observe(panel)
  function dispose() {
    if (stopped) return
    stopped = true
    if (frame) cancelAnimationFrame(frame)
    observer.disconnect()
    panel.remove()
    signal.removeEventListener('abort', dispose)
  }
  signal.addEventListener('abort', dispose, {once:true})
  return dispose
}
