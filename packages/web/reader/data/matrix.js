// A filename is enough for the opt-in action. No text is read during selection.
const MAX_BYTES = 512 * 1024
const MAX_NODES = 128
const separator = file => /\.tsv$/i.test(file.name) ? '\t' : ','
export const isTable = file => /\.(csv|tsv)$/i.test(file.name)

export function checkTable(file) {
  if (!isTable(file) || !file.size || file.size > MAX_BYTES) throw Error('请选择非空、至多 512 KiB 的 CSV 或 TSV 方阵。')
}

function fields(line, delimiter) {
  const result = []
  for (let i = 0; i < line.length;) {
    if (result.length > MAX_NODES) throw Error('列数过多，最多支持 128 个节点。')
    let value = ''
    if (line[i]==='"') {
      i++
      while (i < line.length) {
        if (line[i] === '"') {
          if (i + 1 >= line.length || line[i+1] !== '"') break
          i++
        }
        value += line[i++]
      }
      if (i >= line.length) throw Error('引号未闭合或分隔符有误，请检查表格。')
      i++
      if (i < line.length && line[i] !== delimiter) throw Error('引号未闭合或分隔符有误，请检查表格。')
    } else {
      const start = i
      while (i<line.length && line[i]!==delimiter) i++
      value = line.slice(start,i)
      if (value.includes('"')) throw Error('引号格式有误，请检查表格。')
    }
    if (value.length>80 || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(value)) throw Error('名称或数值过长，或含不可见控制字符。')
    result.push(value.trim())
    if (i < line.length) i++
  }
  // A final separator represents an empty cell, including after a quoted field.
  if (line.length === 0 || line.endsWith(delimiter)) {
    if (result.length > MAX_NODES) throw Error('列数过多，最多支持 128 个节点。')
    result.push('')
  }
  return result
}

function validateNames(names,axis) {
  if (names.some(name=>!name) || new Set(names).size !== names.length) throw Error(axis+'名须完整且不重复。')
}

function cell(value) {
  if (/^(?:|NA|N\/A|NaN|null)$/i.test(value)) return null
  const number = Number(value)
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(number) ||
      (number===0 && /[1-9]/.test(value.split(/[eE]/)[0]))) throw Error('单元格须为有限数值。缺失请留空或填 NA。')
  return number
}

export function parseTable(text, delimiter) {
  const lines = text.replace(/^\uFEFF/,'').replace(/(?:\r\n|\n|\r)$/,'').split(/\r\n?|\n/,MAX_NODES+2)
  if (lines.length<3 || lines.length>MAX_NODES+1) throw Error('仅支持带行列名的 2–128 节点方阵，不能预览一般数据表。')
  const cols = fields(lines.shift(),delimiter).slice(1)
  if (cols.length!==lines.length) throw Error('请检查分隔符。首行和首列须为节点名，数值区须为方阵。')
  validateNames(cols,'列')
  const rows=[], values=[]
  let maxAbs = 0
  for (const line of lines) {
    const [row,...cells] = fields(line,delimiter)
    if (cells.length!==cols.length) throw Error('各行列数应相同。缺失请留空或填 NA。')
    rows.push(row)
    const rowValues = cells.map(cell)
    for (const value of rowValues) if (value!==null) maxAbs = Math.max(maxAbs, Math.abs(value))
    values.push(rowValues)
  }
  validateNames(rows,'行')
  if (!rows.every(name=>cols.includes(name))) throw Error('行列节点名称不一致，请核对大小写和分区。')
  if (!values.some(row=>row.some(v=>v!==null))) throw Error('整张表都缺少数值。')
  return {rows,cols,values,maxAbs}
}

export async function readTable(file,signal) {
  checkTable(file)
  signal?.throwIfAborted()
  let buffer
  try { buffer = await file.slice(0,file.size).arrayBuffer() }
  catch { throw Error('读取失败。请确认文件访问权限后重新选择。') }
  signal?.throwIfAborted()
  if (buffer.byteLength !== file.size) throw Error('文件内容已变化，请重新选择。')
  let text
  try { text = new TextDecoder('utf-8',{fatal:true}).decode(buffer) }
  catch { throw Error('请将表格另存为 UTF-8 编码的 CSV 或 TSV。') }
  return {...parseTable(text,separator(file)),demo:false}
}
function color(value,max) {
  if (value===null) return '#edf0ff'
  const t = max ? Math.abs(value)/max : 0
  const target = value<0 ? [23,29,44] : [81,72,236]
  return 'rgb('+[246,248,251].map((x,i)=>Math.round(x+(target[i]-x)*t)).join(',')+')'
}

export function geometry(size,n) {
  const margin = Math.round(size*.178)
  const area = size - margin - 5
  return {margin,area,step:area/n}
}

export function paint(canvas,table,selected,anonymous=false) {
  const size = anonymous ? 1000 : canvas.getBoundingClientRect().width
  if (!size) return
  const ctx = canvas.getContext('2d')
  if (!anonymous) {
    const ratio = window.devicePixelRatio || 1
    canvas.width = canvas.height = Math.round(size*ratio)
    ctx.scale(ratio,ratio)
  }
  const n = table.rows.length
  const {margin,area,step} = geometry(size,n)
  const typeSize = anonymous ? 24 : 12
  const skip = Math.max(1,Math.ceil((typeSize+3)/step))
  ctx.textAlign='right'
  ctx.textBaseline='middle'
  ctx.font=typeSize+'px system-ui,sans-serif'
  const short = name=> Array.from(name).length>7 ? Array.from(name).slice(0,6).join('')+'…' : name
  for (let i=0;i<n;i++) {
    const top = margin+i*step
    for (let j=0;j<n;j++) {
      const left = margin+j*step
      const value=table.values[i][j]
      ctx.fillStyle=color(value,table.maxAbs)
      ctx.fillRect(left,top,step+.4,step+.4)
      if (step>=10) {
        ctx.lineWidth = .8
        ctx.strokeStyle='#ffffff'
        ctx.strokeRect(left,top,step,step)
      }
      if (value===null) {
        ctx.strokeStyle='#596783'
        ctx.lineWidth=Math.max(1,step/30)
        ctx.beginPath()
        for (const f of [.25,.75]) {
          ctx.moveTo(left+f*step,top+.25*step)
          ctx.lineTo(left+(1-f)*step,top+.75*step)
        }
        ctx.stroke()
      }
    }
    const tick=top+step/2
    const rowSelected=selected?.r===i, colSelected=selected?.c===i
    if (rowSelected || (i%skip===0 && (!selected || Math.abs(selected.r-i)>=skip))) {
      ctx.fillStyle=rowSelected ? '#5148ec' : '#171d2c'
      ctx.fillText(anonymous ? 'R'+(i+1) : short(table.rows[i]),margin-6,tick,margin-9)
    }
    if (colSelected || (i%skip===0 && (!selected || Math.abs(selected.c-i)>=skip))) {
      ctx.save()
      ctx.translate(tick,margin-6)
      ctx.rotate(Math.PI/2)
      ctx.fillStyle=colSelected ? '#5148ec' : '#171d2c'
      ctx.fillText(anonymous ? 'C'+(i+1) : short(table.cols[i]),0,0,margin-9)
      ctx.restore()
    }
  }
  ctx.strokeStyle='#dfe5ef'
  ctx.lineWidth=1
  ctx.strokeRect(margin,margin,area,area)
  if (!selected) return
  const x=margin+selected.c*step, y=margin+selected.r*step
  ctx.strokeStyle='#5148ec'
  ctx.lineWidth=anonymous ? 4 : 1
  ctx.strokeRect(margin,y,area,step)
  ctx.strokeRect(x,margin,step,area)
  if (step<10) {
    // Large matrices need a marker that remains visible even when a cell is only two pixels.
    ctx.beginPath()
    ctx.arc(x+step/2,y+step/2,anonymous ? 15 : 7,0,Math.PI*2)
    ctx.strokeStyle='#ffffff'
    ctx.lineWidth=5
    ctx.stroke()
    ctx.strokeStyle='#171d2c'
    ctx.lineWidth=2
    ctx.stroke()
    return
  }
  for (const [tone,lineWidth] of [['white',5],['#171d2c',2]]) {
    ctx.lineWidth=anonymous ? lineWidth*2 : lineWidth
    ctx.strokeStyle=tone
    ctx.strokeRect(x,y,step,step)
  }
}
