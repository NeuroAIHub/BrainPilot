import {check,checkEntry,sidecarsFor,anatomy} from './indexer.js'
export const numeric=v=>typeof v==='string'&&/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(v)&&Number.isFinite(+v)
export async function bytes(file,from,to,signal){
  signal.throwIfAborted()
  let value
  try{value=await file.slice(from,to).arrayBuffer()}catch{throw Error('无法读取，请重新选择原始文件。')}
  signal.throwIfAborted()
  check(value.byteLength===to-from,'文件长度变化，请重新选择。')
  return value
}
export async function text(file,signal,limit=512*1024){
  check(file.size>0&&file.size<=limit,'配套文件为空或超过 '+limit/1024+' KiB 限制。')
  const data=await bytes(file,0,file.size,signal)
  try{return new TextDecoder('utf-8',{fatal:true}).decode(data)}catch{throw Error('请使用 UTF-8 文本。')}
}
export async function table(entry,signal,required,max){
  const s=await text(entry.file,signal,max>2048?4*1024**2:512*1024)
  const lines=s.replace(/(?:\r\n?|\n)$/,'').split(/\r\n?|\n/,max+2)
  const labels=lines.shift().split('\t',65)
  check(lines.length>0&&lines.length<=max,'表格须含 1–'+max+' 个数据行。')
  check(labels.length<=64&&new Set(labels).size===labels.length&&required.every(k=>labels.includes(k)),'表格列名应唯一，并包含 '+required.join('、')+'。')
  return lines.map(line=>{
    const row=line.split('\t',65)
    check(row.length===labels.length,'表格行列不齐。')
    return Object.fromEntries(labels.map((name,i)=>[name,row[i].trim()]))
  })
}
export async function merged(matches,signal){
  check(matches.length<=12&&matches.reduce((size,x)=>size+x.file.size,0)<=1024*1024,'元数据层级过多或总计超过 1 MiB。')
  const json=Object.create(null)
  for(const x of matches){
    const content=await text(x.file,signal)
    let data
    try{data=JSON.parse(content)}catch{throw Error('JSON 格式错误。')}
    check(data&&typeof data==='object'&&!Array.isArray(data),'需要 JSON 对象。')
    Object.assign(json,data)
  }
  const file=matches.length===1?matches[0].file:matches.length?new File([JSON.stringify(json)],matches.at(-1).file.name):undefined
  return {json,file}
}
export function electrodeSource(all,e){
  const [electrodes]=sidecarsFor(all,e,'electrodes','.tsv')
  check(electrodes,'未匹配到 electrodes.tsv。')
  check(electrodes.keys.sub===e.keys.sub&&electrodes.keys.ses===e.keys.ses,'电极与采集的被试或场次不一致。')
  const systems=sidecarsFor(all,{...e,keys:{...e.keys,space:electrodes.keys.space}},'coordsystem','.json')
  check(systems.length,'未匹配到 coordsystem.json。')
  check(systems.every(s=>s.keys.space===electrodes.keys.space&&s.keys.sub===e.keys.sub&&s.keys.ses===e.keys.ses),'电极与坐标系的空间、被试或场次不一致。')
  return {electrodes,systems}
}
export async function positions(all,e,signal,channels){
  const {electrodes,systems}=electrodeSource(all,e)
  const {json,file:coords}=await merged(systems,signal)
  const rows=await table(electrodes,signal,['name','x','y','z'],2048)
  const names=new Set()
  const points=[]
  rows.forEach(({name,x,y,z},i)=>{
    check(name&&name.length<128&&!names.has(name),'电极名称重复、缺失或过长。')
    names.add(name)
    const index=channels?channels.findIndex(c=>c.name===name&&!c.disabled&&c.canLocate):i
    if(index>=0&&[x,y,z].every(numeric))points.push({name,index,xyz:[+x,+y,+z]})
  })
  check(points.length,'没有可可靠匹配的电极坐标。')
  check(new Set(points.map(p=>p.xyz.join(','))).size===points.length,'多个电极坐标完全重合，暂停定位。')
  const modalities=['EEG','iEEG','MEG'].filter(m=>json[m+'CoordinateSystem'])
  const modality=({ieeg:'iEEG',eeg:'EEG',meg:'MEG'})[e.datatype||e.suffix]||(modalities.length===1?modalities[0]:null)
  check(modality&&modalities.includes(modality),'无法明确电极的坐标系统。')
  if(electrodes.keys.space)check(electrodes.keys.space===json[modality+'CoordinateSystem'],'电极文件名与声明坐标系不一致。')
  const units=json[modality+'CoordinateUnits']
  check(['m','cm','mm'].includes(units),'电极坐标缺少可识别的长度单位。')
  return {points,coords,modality,units,system:json[modality+'CoordinateSystem'],sources:[electrodes,...systems]}
}
export async function imageOptions(items,entry,signal,notes){
  checkEntry(entry)
  const result={image:entry.file,subject:entry.keys.sub,signal}
  if(!entry.keys.sub||entry.keys.space||!['T1w','T2w'].includes(entry.suffix)){
    notes.push('仅显示影像。定位需要带被试标识的原生 T1w 或 T2w。')
    return result
  }
  try{
    const matches=sidecarsFor(items,entry,entry.suffix,'.json')
    const exact=matches.at(-1)
    check(exact?.stem===entry.stem&&exact.dir===entry.dir,'缺少同名影像 JSON。')
    const {file,json}=await merged(matches,signal)
    const own=matches.length===1?json:(await merged([exact],signal)).json
    check(!json.AnatomicalLandmarkCoordinates||own.AnatomicalLandmarkCoordinates,'无法从共享 JSON 推断个体标志点。')
    result.anat=file
    result.sources=matches
  }catch(err){signal.throwIfAborted();notes.push(err.message)}
  return result
}
export async function standalone(items,entry,signal,notes){
  const image=await imageOptions(items,entry,signal,notes)
  if(!entry.keys.sub||entry.keys.space||!['T1w','T2w'].includes(entry.suffix))return image
  try{
    const candidates=items.filter(x=>x.suffix==='electrodes'&&x.ext==='.tsv'&&anatomy([entry],x).length)
    check(candidates.length===1,candidates.length?'有多组电极，请只选择一组。':'缺少同被试同场次电极表。')
    const source=candidates[0]
    checkEntry(source)
    const pos=await positions(items,source,signal)
    return {...image,...pos}
  }catch(err){signal.throwIfAborted();notes.push(err.message);return image}
}
