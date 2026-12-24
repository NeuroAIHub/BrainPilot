// A frame table is treated as fluorescence supplied by the user. Never infer cell masks or spikes.
function check(ok,message) {
  if (!ok) throw Error(message)
}
function number(text) {
  const n=Number(text)
  check(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) && Number.isFinite(n) &&
    Math.abs(n)<=1e30 && (n!==0 || !/[1-9]/.test(text.split(/[eE]/)[0])),'荧光和时间列只能填有限数值。荧光缺失请留空或填 NA。')
  return n
}
function parts(line,sep) {
  const fields=line.split(sep,67)
  check(fields.length<=66,'最多支持 64 个细胞。')
  return fields.map(field=>{
    let v=field.trim()
    if (v.length>=2 && v.startsWith('"') && v.endsWith('"')) v=v.slice(1,-1).trim()
    check(v.length<=64 && !/["\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(v),'列名和数据每格最多 64 个字符，请去掉嵌套引号和控制字符。')
    return v
  })
}
export async function readFluorescence(file,signal) {
  signal.throwIfAborted()
  check(file && /\.(csv|tsv)$/i.test(file.name) && file.size>0 && file.size<=8*1024*1024,'请选择至多 8 MiB 的非空 CSV 或 TSV 荧光表。')
  let bytes
  try { bytes=await file.slice(0,file.size).arrayBuffer() }
  catch { throw Error('文件读取失败，请检查权限后重新选择。') }
  signal.throwIfAborted()
  check(bytes.byteLength===file.size,'文件已变化，请重新选择。')
  let text
  try { text=new TextDecoder('utf-8',{fatal:true}).decode(bytes) }
  catch { throw Error('请将荧光表另存为 UTF-8 编码。') }
  const sep=/\.tsv$/i.test(file.name)?'\t':','
  const lines=text.replace(/(?:\r\n|\n|\r)$/,'').split(/\r\n?|\n/,10002)
  check(lines.length>=3 && lines.length<=10001,'请选择 2 到 10,000 帧的荧光表。')
  const header=parts(lines.shift(),sep)
  check(header[0]==='frame','首列须为 frame，其后可选 time_s，再为各细胞的荧光值。')
  const timed=header[1]==='time_s', offset=timed?2:1
  const ids=header.slice(offset)
  check(ids.length>0 && ids.length<=64 && !ids.includes('time_s') && ids.every(id=>id && !/^[=+@]/.test(id)) &&
    new Set(header).size===header.length,'细胞 ID 必须完整且不重复。请使用 1–64 列，并将可选的 time_s 放在第二列。')
  const frames=[], times=timed?[]:null
  const traces=ids.map(()=>[])
  for (let i=0;i<lines.length;i++) {
    if (i && i%1000===0) {
      await new Promise(resolve=>setTimeout(resolve,0))
      signal.throwIfAborted()
    }
    const row=parts(lines[i],sep)
    check(row.length===header.length,'列数不一致，请检查分隔符和空值。')
    const frame=Number(row[0])
    check(/^\d+$/.test(row[0]) && Number.isSafeInteger(frame) && frame<=1e9 && (!i || frame>frames[i-1]),'帧号须为 0–10 亿的递增整数，不可重复。')
    frames.push(frame)
    if (timed) {
      const time=number(row[1])
      check(!i || time>times[i-1],'time_s 须以秒为单位，且严格递增。')
      times.push(time)
    }
    for (let c=0;c<ids.length;c++) {
      const v=row[offset+c]
      traces[c].push(/^(?:|NA|N\/A|NaN|null)$/i.test(v)?null:number(v))
    }
  }
  check(traces.some(trace=>trace.some(v=>v!==null)),'整张表都缺少荧光值。')
  return {ids,frames,times,traces}
}

export function example() {
  const ids=[37,5,42,16,81,4,23,9,70,11,26,13,48,32,97,21,62,15].map(n=>'ROI-'+n)
  const frames=Array.from({length:240},(_,i)=>i)
  const times=frames.map(i=>i/10)
  const traces=ids.map((_,c)=>frames.map(i=>{
    if (c===0 && i>=92 && i<97) return null
    let value=112+c*2+2*Math.sin(i*.6+c)+2.6*Math.sin(i*.23+c*4)
    for (const start of [16+7*c%25,67+5*c%16,119+3*c%20,185+7*c%21]) {
      const t=i-start
      if (t>=0) value+=(c%4*8+38)*(1-Math.exp(-t/1.7))*Math.exp(-t/(9+c%5))
    }
    return +value.toFixed(2)
  }))
  const centers=ids.map((_,i)=>[.09+(i%6)*.162+.023*Math.sin(i*7),.17+Math.floor(i/6)*.32+.07*Math.sin(i*1.6)])
  return {ids,frames,times,traces,centers}
}
const clamp=(n,hi)=>Math.max(0,Math.min(hi,n))
const compact=n=>String(+n.toPrecision(5))
function setup(canvas,w,h) {
  const scale=window.devicePixelRatio||1
  canvas.width=Math.round(w*scale)
  canvas.height=Math.round(h*scale)
  const ctx=canvas.getContext('2d')
  ctx.scale(scale,scale)
  return ctx
}
export function nearest(frames,frame) {
  let lo=0,hi=frames.length-1
  while (lo<hi) {
    const mid=Math.floor((lo+hi)/2)
    if (frames[mid]<frame) lo=mid+1
    else hi=mid
  }
  return lo && frame-frames[lo-1]<frames[lo]-frame ? lo-1 : lo
}

export async function openPreview({root,file,order,demo,signal,bind,moved,resume}) {
  const data=demo?example():await readFluorescence(file,signal)
  signal.throwIfAborted()
  const {ids,frames,times,traces,centers}=data
  const last=frames.length-1
  let cell=0,frame=0,range=null,drag=null
  const add=(parent,tag,id,text='')=>{
    const n=document.createElement(tag)
    n.textContent=text
    if (id) n.id='calcium-'+id
    parent.append(n)
    return n
  }
  const controls=add(root,'div','controls')
  const label=add(controls,'label',null,demo?'细胞 ':'轨迹 ')
  const select=add(label,'select','cell')
  ids.forEach((id,i)=>select.add(new Option(id,String(i))))
  add(controls,'span','count',ids.length+(demo?' 个细胞 · ':' 条轨迹 · ')+frames.length+' 帧')
  const clear=add(controls,'button','clear','清除选段')
  const plots=add(root,'div','plots')
  const field=demo ? add(plots,'canvas','field') : null
  const trace=add(plots,'canvas','trace')
  trace.tabIndex=0
  trace.setAttribute('role','application')
  trace.setAttribute('aria-label','荧光轨迹。左右键移动，按住 Shift 选段，Esc 清除。')
  const slider=add(root,'input','frame')
  slider.type='range'
  slider.min='0'
  slider.max=String(last)
  slider.value='0'
  slider.setAttribute('aria-label','浏览已记录的帧')
  const value=add(root,'output','value')
  value.setAttribute('aria-live','polite')
  add(root,'p','help',(demo?'左侧为合成视野，点击细胞切换轨迹。':'未提供细胞掩膜，仅显示荧光轨迹。')+'点击曲线定位，拖动或按 Shift 和方向键选段。横轴为帧号，缺帧或缺值处断开。')
  const unit=demo?'a.u.':'原表单位'
  const readout=()=>{
    const v=traces[cell][frame]
    return '帧 '+frames[frame]+(times?' · '+times[frame]+' 秒':'')+' · 荧光 '+(v===null?'缺失':v+' '+unit)
  }
  const selection=()=>range?'选段 '+frames[range[0]]+'–'+frames[range[1]]+' 帧（含两端）':''
  function drawTrace(ctx,w,h) {
    const t=traces[cell], left=62,right=w-12
    const base=h-32, top=20
    let lo=Infinity, hi=-Infinity
    for (const v of t) if (v!==null) { lo=Math.min(lo,v); hi=Math.max(hi,v) }
    if (!Number.isFinite(lo)) { lo=0; hi=1 }
    if (hi===lo) {
      const pad=Math.max(1,Math.abs(lo)*.05)
      hi+=pad;lo-=pad
    }
    const x=i=>left+(frames[i]-frames[0])/(frames[last]-frames[0])*(right-left)
    const y=n=>base-(n-lo)/(hi-lo)*(base-top)
    ctx.font='12px system-ui,sans-serif'
    ctx.textAlign='right'
    for (let k=0;k<3;k++) {
      const n=lo+(hi-lo)*k/2
      ctx.fillStyle='#dfe5ef'
      ctx.fillRect(left,y(n),right-left,1)
      ctx.fillStyle='#596783'
      ctx.fillText(compact(n),left-6,y(n)+4,left-9)
    }
    ctx.fillText(String(frames[last]),right,h-9)
    ctx.textAlign='left'
    ctx.fillText(String(frames[0]),left,h-9)
    ctx.textAlign='center'
    ctx.fillText('帧号',(right+left)/2,h-9)
    if (range) {
      ctx.fillStyle='#edf0ff'
      ctx.fillRect(x(range[0]),top,Math.max(1,x(range[1])-x(range[0])),base-top)
    }
    ctx.lineWidth=1.6
    ctx.strokeStyle='#5148ec'
    ctx.fillStyle='#5148ec'
    ctx.beginPath()
    for (let i=0;i<=last;i++) {
      if (t[i]===null) continue
      if (!i || t[i-1]===null || frames[i]-frames[i-1]!==1) {
        ctx.moveTo(x(i),y(t[i]))
        ctx.fillRect(x(i)-1.5,y(t[i])-1.5,3,3)
      } else ctx.lineTo(x(i),y(t[i]))
    }
    ctx.stroke()
    ctx.fillStyle='#171d2c'
    ctx.fillRect(x(frame)-.65,top,1.3,base-top)
    if (t[frame]!==null) {
      ctx.beginPath()
      ctx.arc(x(frame),y(t[frame]),4,0,Math.PI*2)
      ctx.fill()
    }
  }
  function render() {
    if (signal.aborted) return
    const box=trace.getBoundingClientRect()
    if (box.width>80) drawTrace(setup(trace,box.width,box.height),box.width,box.height)
    if (field) {
      const {width:w,height:h}=field.getBoundingClientRect()
      const ctx=setup(field,w,h)
      ctx.fillStyle='#171d2c'
      ctx.fillRect(0,0,w,h)
      centers.forEach(([x,y],i)=>{
        const v=traces[i][frame]
        ctx.beginPath()
        ctx.ellipse(x*w,y*h,.06*w,.086*h,i*.7,0,Math.PI*2)
        ctx.fillStyle=v===null?'#171d2c':'rgba(179,174,255,'+Math.max(.22,Math.min(1,.32+(v-112-i*2)/50))+')'
        ctx.fill()
        ctx.lineWidth=i===cell?2:1
        ctx.strokeStyle=i===cell?'#ffffff':'#596783'
        ctx.stroke()
      })
    }
    select.selectedIndex=cell
    slider.value=String(frame)
    clear.disabled=!range
    value.textContent=[readout(),selection()].filter(Boolean).join('　')
  }
  function go(i,extend=false) {
    moved?.()
    const next=clamp(i,last)
    if (extend) {
      const anchor=range && range[0]===frame ? range[1] : range && range[1]===frame ? range[0] : frame
      range=[Math.min(anchor,next),Math.max(anchor,next)]
    }
    frame=next
    render()
  }
  select.onchange=()=>{moved?.();cell=select.selectedIndex;render()}
  slider.oninput=()=>go(Number(slider.value))
  clear.onclick=()=>{moved?.();range=null;render()}
  function locate(event) {
    const b=trace.getBoundingClientRect()
    return nearest(frames,frames[0]+clamp((event.clientX-b.left-62)/(b.width-74),1)*(frames[last]-frames[0]))
  }
  trace.onpointerdown=e=>{
    if (!e.isPrimary || e.button!==0) return
    drag={id:e.pointerId,start:locate(e)}
    trace.setPointerCapture(e.pointerId)
    range=null
    go(drag.start)
  }
  trace.onpointermove=e=>{
    if (drag?.id!==e.pointerId) return
    const end=locate(e)
    range=drag.start===end?null:[Math.min(drag.start,end),Math.max(drag.start,end)]
    go(end)
  }
  trace.onpointerup=e=>{trace.onpointermove(e);drag=null}
  trace.onlostpointercapture=()=>{drag=null}
  trace.onkeydown=e=>{
    if (e.key==='Escape') {clear.click();return}
    if (e.key==='ArrowLeft'||e.key==='ArrowRight') {
      e.preventDefault()
      go(frame+(e.key==='ArrowLeft'?-1:1),e.shiftKey)
    }
  }
  if (field) {
    field.setAttribute('aria-label','合成细胞视野，也可使用上方列表选择细胞。')
    field.onclick=e=>{
      const b=field.getBoundingClientRect()
      const x=e.clientX-b.left,y=e.clientY-b.top
      const hit=centers.findIndex(([u,v],i)=>{
        const dx=x-u*b.width,dy=y-v*b.height,a=i*.7
        return ((dx*Math.cos(a)+dy*Math.sin(a))/(b.width*.06))**2+((dy*Math.cos(a)-dx*Math.sin(a))/(b.height*.086))**2<=1
      })
      if (hit>=0) {moved?.();cell=hit;render()}
    }
  }
  if (resume) ({cell,frame,range}=resume)
  bind?.(()=>{
    if (!range) throw Error('请在荧光曲线上拖动选一段，或按住 Shift 和方向键选择。')
    const first=frames[range[0]],last=frames[range[1]]
    let valid=0,mean=0,peak=-Infinity
    for (let i=range[0];i<=range[1];i++) {
      const v=traces[cell][i]
      if (v===null) continue
      valid++
      mean+=(v-mean)/valid
      peak=Math.max(peak,v)
    }
    return {state:{cell,frame,range:[...range]},stats:{cell:cell+1,first,last,valid,missing:last-first+1-valid,
      mean:valid?Number(mean.toPrecision(10)):null,peak:valid?Number(peak.toPrecision(10)):null}}
  })
  const observer=new ResizeObserver(render)
  observer.observe(trace)
  signal.addEventListener('abort',()=>observer.disconnect(),{once:true})
  render()
  return ()=>observer.disconnect()
}
