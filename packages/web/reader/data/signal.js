import {readFif} from '../formats/fif.js'
import {readSet} from '../formats/eeglab.js'
import {markers} from './markers.js'
import {inspect,windowSamples,statusEvents,triggerConflict} from './edf.js'
import {check,checkEntry,sidecarsFor} from './indexer.js'
import {bytes,text,numeric,table,merged,positions} from './sidecars.js'

const units=v=>['µV','μV','uV','microV'].includes(v)?'uV':['V','mV','nV','T','pT','fT'].includes(v)?v:'unknown'
function parseHeader(source){
  const lines=source.split(/\r\n?|\n/,5001)
  check(lines.length<5001,'头文件过长。')
  check(/^Brain ?Vision Data Exchange Header File Version [12]\.0$/i.test(lines.shift()?.trim()),'无法识别 BrainVision 头文件。')
  const sections=new Map()
  let part=null
  for(const raw of lines){
    const line=raw.trim()
    if(!line||line.startsWith(';'))continue
    if(line==='[Comment]')break
    if(line.startsWith('[')){
      check(!sections.has(line),'头文件含重复分区。')
      sections.set(line,part=new Map())
      continue
    }
    const i=line.indexOf('='),key=line.slice(0,i).trim()
    check(i>0&&part&&!part.has(key),'头文件含无效或重复字段。')
    part.set(key,line.slice(i+1).trim())
  }
  const common=sections.get('[Common Infos]'),binary=sections.get('[Binary Infos]'),ch=sections.get('[Channel Infos]')
  const formats=new Map([['INT_16',[2,'getInt16']],['UINT_16',[2,'getUint16']],['INT_32',[4,'getInt32']],['IEEE_FLOAT_32',[4,'getFloat32']]])
  const format=formats.get(binary?.get('BinaryFormat'))
  check(ch&&format&&common?.get('DataFormat')==='BINARY'&&common.get('DataOrientation')==='MULTIPLEXED'&&
    [binary,common].every(p=>!p.has('UseBigEndianOrder')||p.get('UseBigEndianOrder')==='NO'),'仅支持小端 MULTIPLEXED 的 INT_16、UINT_16、INT_32 或 IEEE_FLOAT_32。')
  const n=Number(common.get('NumberOfChannels')),interval=common.get('SamplingInterval')
  check(n===ch.size&&n>0&&n<=512&&numeric(interval)&&1e6/+interval>=2&&1e6/+interval<=32000,'仅支持 1–512 道，采样率 2–32000 Hz。')
  const channels=[]
  for(let index=0;index<n;index++){
    const [label,ref,gain,unit]=(ch.get('Ch'+(index+1))||'').split(',').map(x=>x.trim().replace(/\\1/g,','))
    check(label&&label.length<=128&&!channels.some(c=>c.name===label),'通道名重复、缺失或过长。')
    const disabled=numeric(gain)&&+gain>0&&+gain<=1e9?'':'增益不明'
    channels.push({name:label,ref,number:index+1,gain:+gain,unit:units(unit),rawUnit:unit,disabled,rate:1e6/+interval})
  }
  return {channels,format,common}
}
async function brainvision(all,e,signal,sources){
  const {channels,format:[width,get],common}=parseHeader(await text(e.file,signal))
  const name=common.get('DataFile')
  check(name&&/^[^/:\\\0-\x1f]+\.eeg$/i.test(name),'DataFile 须为同目录 .eeg 文件名，不允许路径或链接。')
  const candidates=all.filter(x=>x.dir===e.dir&&x.file.name===name)
  check(candidates.length===1,'缺少头文件指定的同目录 .eeg，或出现同名冲突。')
  const binary=candidates[0]
  checkEntry(binary)
  check(['sub','ses','run','task','acq'].every(k=>!binary.keys[k]||binary.keys[k]===e.keys[k]),'二进制文件标识与采集不一致。')
  const stride=width*channels.length,n=binary.file.size/stride
  check(Number.isSafeInteger(n)&&n>0&&binary.file.size<=8*2**30&&n/channels[0].rate<=1e7,'二进制数据为空、样点不完整或超过 8 GiB / 1000 万秒。')
  check(!common.has('DataPoints')||+common.get('DataPoints')===n,'头文件 DataPoints 与样点数不符。')
  sources.push(binary)
  for(const c of channels)c.n=n
  return {channels,marker:common.get('MarkerFile'),binary:name,async read(i,a,b,cancel){
    const view=new DataView(await bytes(binary.file,a*stride,b*stride,cancel))
    return Float64Array.from({length:b-a},(_,j)=>view[get](j*stride+width*i,true)*channels[i].gain)
  }}
}
async function edf(e,signal){
  const meta=await inspect(e.file,signal)
  const channels=meta.channels.map(c=>({...c,n:Math.round(meta.total*c.rate),name:c.label,unit:units(c.unit),rawUnit:c.unit}))
  return {channels,bdf:e.type==='BDF'?meta:null,async read(i,a,b,signal){
    const rate=channels[i].rate
    const {first,values}=await windowSamples(meta,i,a/rate,Math.min(b/rate,meta.total),signal)
    check(first===a&&values.length===b-a,'无法精确还原 EDF 样点。')
    return values
  }}
}
export async function record(all,e,signal){
  const notes=[],sources=[]
  checkEntry(e)
  check(['BrainVision','EDF','FIF','BDF','EEGLAB'].includes(e.type),'不支持此信号格式。')
  const data=e.type==='FIF'?await readFif(e.file,signal,all,e):
    e.type==='EEGLAB'?await readSet(e.file,signal,all,e):
    e.type==='BrainVision'?await brainvision(all,e,signal,sources):await edf(e,signal)
  if(data.sources)sources.push(...data.sources)
  if(data.bdf?.records)notes.push('记录有不连续时段，不能跨缺口选段。')
  if(data.notes)notes.push(...data.notes)
  signal.throwIfAborted()
  const {channels}=data
  const side=(suffix,ext='.tsv')=>sidecarsFor(all,e,suffix,ext)
  let clockIssue=false
  if(['ieeg','eeg','meg'].includes(e.suffix)){
    const jsons=side(e.suffix,'.json')
    const {json}=await merged(jsons,signal)
    sources.push(...jsons)
    const rate=json.SamplingFrequency
    if(rate!==undefined&&rate!=='n/a'){
      if(!Number.isFinite(rate)||Math.abs(channels[0].rate-rate)>rate*1e-7){
        clockIssue=true
        notes.push('JSON 与头文件采样率不一致。仅按头文件时钟显示，不关联事件或带回摘要。')
      }else if(e.type==='BrainVision')for(const c of channels)c.rate=rate
    }
    const duration=json.RecordingDuration
    if(Number.isFinite(duration)&&Math.abs(duration*channels[0].rate-channels[0].n)>=1){
      clockIssue=true
      notes.push('记录时长与样点数不符，请检查完整性。仅浏览，不关联事件或带回摘要。')
    }
    if(json.RecordingType&&json.RecordingType!=='continuous'){
      clockIssue=true
      notes.push('无法确认采集连续性。仅按样点顺序浏览，不关联事件或带回摘要。')
    }
  }
  const [metadata]=side('channels')
  let rows
  if(metadata){
    rows=await table(metadata,signal,['name','type','units'],512)
    check(new Set(rows.map(r=>r.name)).size===rows.length,'channels.tsv 中通道名重复。')
    sources.push(metadata)
  }else if(!['FIF','EEGLAB'].includes(e.type))notes.push('缺少 channels.tsv，通道类型与质量未核对。')
  let fromTable=0
  for(const c of channels){
    const row=rows?.find(r=>r.name===c.name)
    const declared=row?.type.toUpperCase()
    if(['FIF','EEGLAB'].includes(e.type)&&declared&&declared!==c.type&&!(c.type==='MEGGRAD'&&['MEGGRADPLANAR','MEGGRADAXIAL'].includes(declared)))c.disabled='类型冲突'
    c.type=c.type||declared||''
    c.modality=new Map([['EEG','eeg'],['ECOG','ecog'],['SEEG','seeg'],['MEGMAG','meg'],['MEGGRAD','meg']]).get(c.type)||'signal'
    if(['STATUS','TRIG','TRIGGER','STIM'].includes(c.type))c.disabled='标记通道'
    if(row?.sampling_frequency&&row.sampling_frequency!=='n/a'&&(!numeric(row.sampling_frequency)||Math.abs(+row.sampling_frequency-c.rate)>c.rate*1e-7))c.disabled='采样率冲突'
    if(row?.status?.toLowerCase()==='bad')c.disabled='坏道'
    else if(rows&&!row)c.disabled='通道表未匹配'
    else if(row&&row.units&&row.units!=='n/a'){
      if(!c.rawUnit||c.rawUnit==='n/a'){
        c.unit=units(row.units)
        if(c.unit!=='unknown')fromTable++
      }else if(row.units!==c.rawUnit&&units(row.units)!==c.unit)c.disabled='单位冲突'
    }
    if(channels.filter(x=>x.name===c.name).length!==1)c.disabled='重名'
    c.canLocate=c.canLocate!==false&&['EEG','ECOG','SEEG'].includes(c.type)&&!c.name.includes('-')&&!c.ref
    if(e.type==='FIF'){
      if(c.unit==='V'){c.unit='uV';c.factor=1e6}
      if(c.unit==='T'){c.unit='fT';c.factor=1e15}
      if(c.unit==='T/m'){c.unit='fT/cm';c.factor=1e13;c.browseOnly=true}
    }
  }
  if(fromTable)notes.push(fromTable+' 道单位取自 channels.tsv，增益取自头文件。')
  check(channels.some(c=>!c.disabled),'没有可读取的通道，请检查坏道、增益和单位。')
  const events=[]
  let incomplete=false
  try{
    const [entry]=clockIssue?[]:side('events')
    if(clockIssue){/* No event source is reliable. */}
    else if(entry){
      if(data.marker)notes.push('采用 events.tsv，未读取 .vmrk 标记。')
      const eventRows=await table(entry,signal,['onset','duration'],20000)
      sources.push(entry)
      if(['FIF','EEGLAB','BDF'].includes(e.type)&&eventRows.some(({onset,sample})=>sample&&sample!=='n/a'&&numeric(onset)&&(!/^\d+$/.test(sample)||+sample!==Math.round(+onset*channels[0].rate))))
        throw Error('事件样点与起点不一致，请检查时钟。')
      if(data.bdf&&await triggerConflict(data.bdf,eventRows,signal))
        notes.push('事件表的数字标记与 Status 不一致。以 events.tsv 为准，请核对原始触发。')
      if(data.events?.length){
        const stamps=new Set(data.events.map(x=>Math.round(x.onset*channels[0].rate)))
        if(eventRows.some(x=>!stamps.has(Math.round(+x.onset*channels[0].rate))))
          notes.push('内嵌标记与事件表的时间不一致。以 events.tsv 为准，请核对原始标记。')
      }
      eventRows.forEach(({onset,duration,trial_type,value},index)=>{
        if(!numeric(onset)||+onset<0||+onset>=channels[0].n/channels[0].rate||!numeric(duration)||+duration<0||+duration>1e7){
          incomplete=true
          return
        }
        events.push({onset:+onset,duration:+duration,number:index+1,name:(trial_type||value||'').slice(0,60)})
      })
      if(incomplete)notes.push('已略过起点、时长缺失或范围无效的事件，仅提供时间窗统计。')
    }else if(data.events?.length){
      check(data.events.length<=20000&&data.events.every(t=>Number.isFinite(t.onset)&&t.onset>=0&&Number.isFinite(t.duration)&&t.duration>=0),'内嵌事件无效。')
      events.push(...data.events)
      notes.push('采用文件内嵌事件。')
    }else if(data.bdf){
      const triggers=await statusEvents(data.bdf,signal)
      events.push(...triggers)
      notes.push('来自 Status 低 16 位的触发时刻，不表示刺激时长。')
    }else if(data.marker){
      const parsed=await markers(all,e,data,signal)
      events.push(...parsed.events)
      sources.push(parsed.entry)
      notes.push('事件取自 .vmrk。位置从样点 1 起，事件按标记顺序编号，跳过起始分段标记。')
    }else notes.push('缺少 events.tsv，可按时间选段。')
  }catch(err){signal.throwIfAborted();notes.push('未关联事件。'+err.message)}
  let pos
  try{
    pos=await positions(all,e,signal,channels)
    sources.push(...pos.sources)
  }catch(err){signal.throwIfAborted();notes.push('未定位。'+err.message)}
  return {...data,events,notes,sources,incomplete,pos,clockIssue}
}
const precision=x=>Number(x.toPrecision(8))
export async function measure(record,state,signal){
  const {index,event,side,start,end}=state
  const c=record.channels[index],ev=record.events[event]
  check(c&&!c.disabled&&Number.isInteger(index),'该通道不可用。')
  const {rate,n,unit,modality,number:channel}=c
  const before=side==='before'
  check(side==='manual'||(ev&&(before||side==='after')),'请选择有效事件或手动设定时间。')
  const timed=side!=='manual'
  const left=timed?ev.onset-(before?.5:0):start,right=timed?ev.onset+(before?0:.5):end
  check(Number.isFinite(left)&&Number.isFinite(right)&&left>=0&&left<right&&right<=n/rate+1e-10,'超出记录范围，无法读取完整时间窗。')
  const a=timed?Math.round(left*rate):Math.max(0,Math.ceil(left*rate-1e-7)),b=timed?Math.round(right*rate):Math.ceil(right*rate-1e-7)
  check(a>=0&&a<b&&b<=n&&b-a<=65536&&(b-a)*record.channels.length<=16*1024**2,'需选取 1–65536 个样点，所有通道合计不超过 16777216 点。')
  signal.throwIfAborted()
  const values=await record.read(index,a,b,signal)
  signal.throwIfAborted()
  check(values.length===b-a,'返回的采样点数与选区不符。')
  if(c.factor)for(let i=0;i<values.length;i++)values[i]*=c.factor
  let lo=Infinity,hi=-Infinity,sum=0
  for(const x of values){
    check(Number.isFinite(x)&&Math.abs(x)<=1e12,'存在缺失值或读数超限，请换选时间段。')
    lo=Math.min(lo,x);hi=Math.max(hi,x);sum+=x-values[0]
  }
  const count=values.length,mean=sum/count
  let power=0
  for(const x of values)power+=((x-values[0])-mean)**2
  const p2p=precision(hi-lo),rms=precision(Math.sqrt(power/count))
  const overlap=timed?record.events.filter(t=>t!==ev&&t.onset<right&&(t.duration===0?t.onset>=left:t.onset+t.duration>left)).length:0
  const stats=timed&&!record.incomplete&&unit==='uV'&&modality==='ecog'&&channel<=128&&rate>=2&&rate<=32000&&ev.onset<=1e7?
    {kind:'event',version:1,channel,event:ev.number,side,rate,onset:ev.onset,count,overlap,p2p,rms}:
    {kind:'signal',modality,channel,start:a/rate,end:b/rate,count,p2p,rms,unit}
  return {stats,lo,hi,values,a,b,overlap}
}
