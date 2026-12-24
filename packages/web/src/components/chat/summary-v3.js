// The exact same formatter runs in both pages. Only literals, typed numbers and fixed enums leave this function.
const requireValue = pass => { if (!pass) throw new Error('选区摘要无效，请重新核对。') }
function fields(data, names) {
  const keys = Reflect.ownKeys(data)
  requireValue(keys.length===names.length && names.every(k=>Object.hasOwn(data,k) && Object.getOwnPropertyDescriptor(data,k).enumerable && Object.hasOwn(Object.getOwnPropertyDescriptor(data,k),'value')))
}
const number = (v,min=-1e100,max=1e100) => requireValue(Number.isFinite(v) && v>=min && v<=max)
function integer(v,min,max) {
  number(v,min,max)
  requireValue(Number.isSafeInteger(v))
}
const display = v => v===null ? '缺失' : String(v)
const sourceLabel = s => s==='demo'?'合成示例':s==='local'?'本地文件':'公开示例'
export function describe(v) {
  requireValue(v && typeof v==='object' && Object.getPrototypeOf(v)===Object.prototype)
  const form = {
    signal:'modality channel start end count p2p rms unit',
    nifti:'i j k frame frames value min max',
    calcium:'cell first last valid missing mean peak',
    spike:'unit start end count',
    matrix:'row col value other row2 col2 value2'
  }
  const kind = Object.getOwnPropertyDescriptor(v,'kind')?.value
  requireValue(typeof kind==='string' && Object.hasOwn(form,kind))
  fields(v,['kind','source',...form[kind].split(' ')])
  requireValue(['local','demo'].includes(v.source) || (kind==='signal' && v.source==='public'))
  const lead='【'+sourceLabel(v.source)+' · 本机计算】'
  if (kind==='signal') {
    const labels={eeg:'头皮脑电',meg:'脑磁信号',seeg:'SEEG',ecog:'ECoG',signal:'连续信号'}
    const units={uV:'µV',mV:'mV',V:'V',nV:'nV',pT:'pT',fT:'fT',T:'T',unknown:'（单位未知）'}
    requireValue(typeof v.modality==='string' && Object.hasOwn(labels,v.modality) && typeof v.unit==='string' && Object.hasOwn(units,v.unit))
    integer(v.channel,1,512)
    number(v.start,0,1e9); number(v.end,0,1e9)
    requireValue(v.end>v.start)
    integer(v.count,1,1048576)
    number(v.p2p,0); number(v.rms,0)
    requireValue(v.rms<=v.p2p && (v.count>1 || (v.p2p===0 && v.rms===0)))
    return lead+labels[v.modality]+'第 '+v.channel+' 通道，['+v.start+', '+v.end+') 秒，'+v.count+' 个采样点。峰峰值 '+v.p2p+' '+units[v.unit]+'，去均值 RMS '+v.rms+' '+units[v.unit]+'。'
  }
  if (kind==='nifti') {
    for (const x of [v.i,v.j,v.k]) integer(x,0,511)
    integer(v.frames,1,4096); integer(v.frame,1,v.frames)
    number(v.min);number(v.max);number(v.value,v.min,v.max)
    requireValue(v.frames>1 || (v.min===v.max && v.value===v.min))
    return lead+'NIfTI 体素（I、J、K 从 0 起）为 ('+v.i+', '+v.j+', '+v.k+')，第 '+v.frame+' 帧，共 '+v.frames+' 帧。强度 '+v.value+(v.source==='demo'?'（任意单位）':'（单位未知）')+(v.frames>1?'，该体素跨帧最小值 '+v.min+'，最大值 '+v.max:'')+'。'
  }
  if (kind==='calcium') {
    integer(v.cell,1,64); integer(v.first,0,1e9); integer(v.last,v.first,1e9)
    integer(v.valid,0,10000); integer(v.missing,0,1e9+1)
    requireValue(v.missing+v.valid===v.last-v.first+1)
    if (!v.valid) requireValue(v.mean===null && v.peak===null)
    else {
      number(v.peak,-1e30,1e30);number(v.mean,-1e30,v.peak)
      requireValue(v.valid!==1 || v.mean===v.peak)
    }
    return lead+'钙成像第 '+v.cell+(v.source==='demo'?' 个细胞':' 条荧光轨迹')+'，帧号 '+v.first+' 至 '+v.last+'（含两端），有效 '+v.valid+' 帧，缺帧或缺值 '+v.missing+' 帧。'+(v.valid?'有效帧荧光均值 '+v.mean+'，最大值 '+v.peak+(v.source==='demo'?'（任意单位）。':'（沿用原表单位）。'):'没有可计算的荧光值。')
  }
  if (kind==='spike') {
    integer(v.unit,1,256);integer(v.count,0,200000)
    number(v.start,0,604800); number(v.end,0,604800)
    for (const t of [v.start,v.end]) requireValue(Math.round(t*1e9)/1e9===t)
    requireValue(v.end>v.start)
    return lead+'已分选放电单元 #'+v.unit+'，['+v.start+', '+v.end+') 秒，表内事件 '+v.count+' 次。'
  }
  integer(v.row,1,128);integer(v.col,1,128)
  if (v.value!==null) number(v.value)
  requireValue([null,'demo','local'].includes(v.other))
  if (v.other===null) requireValue(v.row2===null && v.col2===null && v.value2===null)
  else {
    integer(v.row2,1,128);integer(v.col2,1,128)
    if (v.value2!==null) number(v.value2)
  }
  return lead+'矩阵第 '+v.row+' 行第 '+v.col+' 列，值为'+display(v.value)+'。'+(v.other===null?'':'已确认指标和分区可比，按名称对齐至另一份'+sourceLabel(v.other)+'的第 '+v.row2+' 行第 '+v.col2+' 列，值为'+display(v.value2)+'。')
}
