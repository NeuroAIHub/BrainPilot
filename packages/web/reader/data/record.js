import {add,line,select,button} from './dom.js'
import {standalone} from './sidecars.js'
export async function anatomical({root,entry,items,signal,mountMRI}){
  const notes=[]
  const options=await standalone(items,entry,signal,notes)
  signal.throwIfAborted()
  if(notes.length)add(root,'p',notes.join(' '),'bp-notice')
  if(!mountMRI)throw Error('MRI 组件未加载。可返回目录选择「体素与时间序列」。')
  const panel=await mountMRI(add(root,'div'),options)
  return ()=>panel.dispose()
}
import {record,measure} from './signal.js'
import {anatomy} from './indexer.js'
import {imageOptions} from './sidecars.js'

const seconds=x=>+x.toFixed(6)
const unit=c=>c.unit==='uV'?'µV':c.unit==='unknown'?'单位不明':c.unit
function draw(canvas,{values,lo,hi,a,b},c,paired=false){
  const ctx=canvas.getContext('2d')
  const width=canvas.width=paired?580:1000,height=canvas.height=paired?208:252
  ctx.fillStyle='#f6f8fb'
  ctx.fillRect(0,0,width,height)
  ctx.fillStyle='#dfe5ef'
  for(let i=1;i<4;i++)ctx.fillRect(width*i/4,0,1,height)
  ctx.fillRect(0,height/2,width,1)
  ctx.lineWidth=1.5;ctx.strokeStyle='#5148ec'
  ctx.beginPath()
  const y=v=>hi===lo?height/2:36+(hi-v)/(hi-lo)*(height-72)
  for(let i=0;i<values.length;i++){
    const x=(i+.5)/values.length*width
    if(i===0)ctx.moveTo(x,y(values[i]))
    ctx.lineTo(x,y(values[i]))
  }
  ctx.stroke()
  if(values.length===1){ctx.fillStyle='#5148ec';ctx.fillRect(498,124,4,4)}
  ctx.fillStyle='#596783';ctx.font=paired?'25px system-ui':'21px system-ui'
  ctx.fillText(seconds(a/c.rate)+' s',8,height-8)
  ctx.textAlign='right';ctx.fillText(seconds(b/c.rate)+' s',width-8,height-8);ctx.textAlign='left'
  if(!paired)ctx.fillText('['+(+lo.toPrecision(6))+', '+(+hi.toPrecision(6))+'] '+(c.unit==='unknown'?'原单位未核对':c.unit),8,23)
}
export async function wave({root,review,buttons,entry,items,signal,bind,moved,resume,mountMRI}){
  const data=await record(items,entry,signal)
  signal.throwIfAborted()
  const {channels,events,pos}=data
  let index=resume?.index??channels.findIndex(c=>!c.disabled)
  let event=resume?.event??0
  let side=resume?.side??(events.length?(events[0].onset>=.5?'before':'after'):'manual')
  let current,job,panel,selectedMRI,paired,loadingMRI=false,imageSources=[]
  const controls=line(root)
  const choose=select(controls,'通道',channels.map(c=>'#'+c.number+' '+c.name+(c.type?' · '+c.type:'')+(c.disabled?' · '+c.disabled:'')),index,pick)
  channels.forEach((c,i)=>{choose.options[i].disabled=!!c.disabled})
  const info=add(controls,'small')
  const eventBar=line(root)
  let eventList,prev,next,before,after
  if(events.length){
    const pageSize=200
    let page=-1
    const change=i=>{
      event=i
      if(side==='manual')side='before'
      update()
    }
    prev=button(eventBar,'上一事件',()=>change(event-1))
    eventList=select(eventBar,'事件',[],0,i=>change(i+page*pageSize))
    next=button(eventBar,'下一事件',()=>change(event+1))

    eventBar.refresh=()=>{
      if(page!==Math.floor(event/pageSize)){
        page=Math.floor(event/pageSize)
        eventList.replaceChildren()
        for(const ev of events.slice(page*pageSize,(page+1)*pageSize))
          add(eventList,'option','#'+ev.number+' · '+seconds(ev.onset)+' s '+ev.name)
      }
      eventList.selectedIndex=event%pageSize
      prev.disabled=event===0;next.disabled=event===events.length-1
      before.setAttribute('aria-pressed',String(side==='before'))
      after.setAttribute('aria-pressed',String(side==='after'))
    }
  }
  const pairGrid=add(root,'div',undefined,'bp-pair')
  const pairViews=['before','after'].map((name,i)=>{
    const column=add(pairGrid,'div')
    const bar=line(column)
    const choose=button(bar,i?'起点后 0.5 秒':'起点前 0.5 秒',()=>{side=name;update()})
    if(i)after=choose
    else before=choose
    const extra=add(bar,'small')
    const chart=add(column,'canvas',undefined,'bp-wave')
    chart.setAttribute('aria-label',i?'后窗波形':'前窗波形')
    chart.onclick=choose.onclick
    const output=add(column,'div',undefined,'bp-metrics')
    return {choose,extra,chart,output}
  })
  const canvas=add(root,'canvas',undefined,'bp-wave')
  canvas.setAttribute('aria-label','当前通道的时间窗波形。拖动缩小范围，也可直接输入秒数。')
  const status=add(root,'div',undefined,'bp-output')
  const options=add(root,'div',undefined,'bp-options')
  const manual=add(options,'details')
  add(manual,'summary','手动选择时间窗')
  manual.open=side==='manual'
  const times=line(manual)
  function input(label,initial){
    const field=add(add(times,'label',label),'input')
    field.type='number';field.step='any';field.min='0';field.value=String(initial)
    field.oninput=()=>{job?.abort();current=paired=null;status.textContent='请点「查看时段」确认起止时间。';moved()}
    return field
  }
  const defaultEnd=()=>Math.min(2,channels[index].n/channels[index].rate,30000/channels[index].rate)
  const from=input('从 ',resume?.start??0),to=input('至 ',resume?.end??defaultEnd())
  add(times,'small','秒')
  button(times,'查看时段',()=>{side='manual';update()})
  button(times,'从头看',()=>{from.value=0;to.value=defaultEnd();side='manual';update()})
  const notes=add(options,'details')
  add(notes,'summary',data.sources.length+' 个配套文件 · 检查匹配与读数')
  const coordinate=add(notes,'p')
  for(const source of data.sources)add(notes,'div',source.path,'bp-path')
  add(notes,'p','时间窗含起点、不含终点，事件边界取最近样点。横拖波形可缩小范围。去均值后算 RMS。非 ECoG 事件按实际采样窗带回，不附事件标签。')
  if(entry.type==='FIF')add(notes,'p','按文件首个存储样本为 0 秒。原始电压由 V 换算为 µV（×10⁶），磁场由 T 换算为 fT（×10¹⁵），梯度由 T/m 换算为 fT/cm（×10¹³，仅浏览）。')
  for(const note of data.notes)add(/冲突|无法|超出|不一致|略过|不符|未关联|多组|同层|不连续|来自 Status|文件内嵌/.test(note)?root:notes,'p',note)
  root.append(review)
  const images=anatomy(items,entry)
  function pick(i){
    if(!channels[i]||channels[i].disabled)return
    index=i;choose.selectedIndex=i
    panel?.select(i)
    update()
  }
  async function update(){
    job?.abort()
    job=new AbortController()
    const cancel=job.signal
    current=paired=null
    moved()
    const c=channels[index]
    info.textContent=channels.length+' 道 · '+(+c.rate.toPrecision(7))+' Hz · '+seconds(c.n/c.rate)+' s'
    eventBar.refresh?.()
    const contact=pos?.points.find(x=>x.index===index)
    coordinate.textContent=contact?pos.system+' · ('+contact.xyz.join(', ')+') '+pos.units+(images.length?'':' · 无同场次个体影像'):
      pos?'当前通道无可靠坐标。':''
    const state={index,event,side,start:from.valueAsNumber,end:to.valueAsNumber}
    status.textContent='读取选段…';canvas.hidden=true;pairGrid.hidden=true
    const allowed=!c.browseOnly&&c.unit!=='unknown'&&!data.clockIssue
    if(side==='manual'){
      manual.open=true
      try{
        const result=await measure(data,state,cancel)
        if(cancel.aborted||signal.aborted)return
        const {stats}=result
        canvas.hidden=false
        draw(canvas,result,c)
        status.textContent=stats.count+' 点 · 峰峰值 '+stats.p2p+' · 去均值 RMS '+stats.rms+' '+unit(c)
        if(allowed)current={state,stats}
      }catch(e){if(!cancel.aborted&&!signal.aborted)status.textContent=e.message}
    }else{
      const results=await Promise.all(['before','after'].map(async name=>{
        try{return await measure(data,{...state,side:name},cancel)}
        catch(error){return {error}}
      }))
      if(cancel.aborted||signal.aborted)return
      const valid=results.filter(r=>!r.error)
      const lo=Math.min(...valid.map(r=>r.lo)),hi=Math.max(...valid.map(r=>r.hi))
      pairGrid.hidden=false
      const windows=results.map((result,i)=>{
        const {chart,extra,output}=pairViews[i]
        chart.hidden=!!result.error
        extra.className=''
        if(result.error){
          extra.textContent='不可用'
          output.textContent=result.error.message
          return null
        }
        const {stats,a,b,overlap}=result
        draw(chart,{...result,lo,hi},c,true)
        extra.textContent=data.incomplete?'重叠未知':overlap?'另有 '+overlap+' 个事件重叠':'无重叠'
        if(overlap||data.incomplete)extra.className='bp-notice'
        output.replaceChildren()
        add(output,'span','峰峰值 '+stats.p2p+' '+unit(c))
        add(output,'span','RMS '+stats.rms+' '+unit(c))
        const part={state:{...state,side:i?'after':'before',start:a/c.rate,end:b/c.rate},stats}
        if(part.state.side===side){
          from.value=part.state.start;to.value=part.state.end
          if(allowed)current=part
        }
        return part
      })
      if(allowed&&valid.length===2&&!data.incomplete)paired={
        windows,timing:{event:events[event].number,onset:events[event].onset,rate:c.rate,beforeOverlap:results[0].overlap,afterOverlap:results[1].overlap}
      }
      status.textContent=valid.length?(valid.length===2?'共用量尺 ':'可用单窗 ')+
        (+lo.toPrecision(5))+' 至 '+(+hi.toPrecision(5))+' '+unit(c)+' · RMS 已去均值'+
        (paired?' · 比较前后带回两段':' · 无法成对比较'):'请改选事件或手动选段。'
    }
    if(!cancel.aborted&&!signal.aborted)moved()
  }
  let drag
  canvas.onpointerdown=e=>{
    if(!current||!e.isPrimary)return
    drag=[e.pointerId,e.clientX,current]
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointerup=e=>{
    if(!current||drag?.[0]!==e.pointerId||drag[2]!==current)return
    const [,x]=drag;drag=null
    if(Math.abs(e.clientX-x)<6)return
    const rect=canvas.getBoundingClientRect(),a=from.valueAsNumber,b=to.valueAsNumber
    const time=p=>a+(b-a)*Math.max(0,Math.min(1,(p-rect.left)/rect.width))
    from.value=time(Math.min(x,e.clientX));to.value=time(Math.max(x,e.clientX))
    side='manual';update()
  }
  canvas.onpointercancel=()=>{drag=null}
  function snapshot(part){
    if(loadingMRI)throw Error('影像仍在读取，请稍候。')
    if(!part)throw Error(data.clockIssue?'请先核对采样率、时长与连续性。':
      channels[index].browseOnly?'该量纲仅支持本机浏览。':'请选择可核对的完整时段。')
    return {...part,state:{...part.state,image:selectedMRI},sources:selectedMRI===undefined?data.sources:[...data.sources,...imageSources]}
  }
  bind(()=>snapshot(current),events.length?()=>{
    if(!paired)throw Error('两侧均完整时才能比较。')
    return {windows:paired.windows.map(snapshot),timing:paired.timing}
  }:undefined)
  signal.addEventListener('abort',()=>{job?.abort();panel?.dispose()},{once:true})
  await update()
  signal.throwIfAborted()
  if(images.length&&mountMRI){
    const controls=buttons
    let selected=resume?.image??0
    const picker=images.length>1?select(controls,'个体影像',images.map(x=>x.file.name),selected,i=>{
      selected=i;panel?.dispose();panel=null;selectedMRI=undefined;target.replaceChildren();open.hidden=false;close.hidden=true
    }):null
    const open=button(controls,'查看同场次 MRI',()=>load(),'bp-mri-open')
    const close=button(controls,'收起 MRI',()=>{
      panel?.dispose();panel=null;selectedMRI=undefined;target.replaceChildren()
      open.hidden=false;close.hidden=true
    })
    close.hidden=true
    const target=add(root,'div')
    async function load(restoring=false){
      loadingMRI=true;moved()
      open.disabled=true
      if(picker)picker.disabled=true
      panel?.dispose();panel=null;selectedMRI=undefined
      const i=selected
      target.replaceChildren()
      const msg=add(target,'p','正在本机读取影像…')
      try{
        const messages=[]
        const image=await imageOptions(items,images[i],signal,messages)
        signal.throwIfAborted()
        msg.textContent=messages.join(' ')
        panel=await mountMRI(add(target,'div'),{...image,...pos,onPick:pick})
        if(signal.aborted){panel.dispose();return}
        imageSources=[images[i],...(image.sources||[])]
        selectedMRI=i
        close.hidden=false;open.hidden=true
        panel.select(index)
      }catch(e){if(restoring)throw e;if(!signal.aborted)msg.textContent=e.message}
      finally{loadingMRI=false;open.disabled=false;if(picker)picker.disabled=false;moved()}
    }
    if(resume?.image!==undefined)await load(true)
  }
}
