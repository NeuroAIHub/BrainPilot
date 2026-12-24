import {check,checkEntry} from './indexer.js'
import {text} from './sidecars.js'

// A MarkerFile is an exact basename, scoped to the selected folder. No path
// traversal, globbing, network, or conversion of marker dates into timestamps.
export async function markers(all,e,data,signal){
  const {marker,binary,channels}=data
  check(/^[^/:\\\0-\x1f]+\.vmrk$/i.test(marker),'MarkerFile 须为同目录 .vmrk 文件名。')
  const choices=all.filter(x=>x.dir===e.dir&&x.file.name===marker)
  check(choices.length===1,'缺少同目录标记文件，或有重名冲突。')
  const entry=choices[0]
  checkEntry(entry)
  check(['sub','ses','run','task','acq'].every(k=>!entry.keys[k]||entry.keys[k]===e.keys[k]),'标记文件标识与当前采集不一致。')
  const lines=(await text(entry.file,signal,4*1024**2)).split(/\r\n?|\n/,21001)
  check(lines.length<=21000&&/^Brain ?Vision Data Exchange Marker File,? Version [12]\.0$/i.test(lines.shift().trim()),'无法确认 BrainVision Marker 文件格式或行数超限。')
  let section='',matched=false,segment=false
  const events=[]
  const ids=new Set(),sections=new Set()
  const {rate,n}=channels[0]
  for(const raw of lines){
    const line=raw.trim()
    if(!line||line.startsWith(';'))continue
    if(line.startsWith('[')){
      check(!sections.has(line),'标记文件含重复分区。')
      section=line;sections.add(line);continue
    }
    if(section==='[Common Infos]'&&line.startsWith('DataFile=')){
      check(!matched&&line.slice(9)===binary,'标记文件引用的信号文件不一致。')
      matched=true
    }
    if(section!=='[Marker Infos]')continue
    const match=line.match(/^Mk([1-9]\d*)=(.+)$/)
    check(match&&!ids.has(match[1])&&ids.size<=20000,'标记重复、数量超限或格式异常。')
    ids.add(match[1])
    const fields=match[2].split(',')
    const [type,label,start,size,channel,date]=fields
    check((fields.length===5||fields.length===6)&&type&&[start,size,channel].every(x=>/^\d+$/.test(x))&&
      +channel===0&&+start>=1&&+start<=n&&+size<=n-(+start-1),'标记位置超界或仅适用于特定通道。')
    if(type.toLowerCase()==='new segment'){
      check(!segment&&+start===1&&!events.length,'记录分段或起点不明。')
      segment=true;continue
    }
    check(!date&&!/sync|segment|discontinu|time ?stamp/i.test(type),'存在时间戳或同步标记。')
    events.push({name:(label||type).replace(/\\1/g,',').slice(0,60),number:events.length+1,onset:(+start-1)/rate,duration:+size/rate})
  }
  check(matched&&events.length&&events.length<=20000,'标记为空或无法核对对应信号。')
  return {events,entry}
}
