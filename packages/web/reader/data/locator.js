// Offline integrity check, not an authentication credential. Only numeric state,
// opaque digests and a random salt appear in the manually copied text.
import {check,checkEntry} from './indexer.js'
const kinds=['wave','nifti','matrix','calcium','spike']
const sides=['manual','before','after']
const mismatch='原记录、配套文件或定位内容有变化，无法恢复。请重新选择原目录或重新选段。'
const invalid='定位文本无效。请从「保存定位」复制完整内容。'
const ok=value=>check(value,invalid)
const int=(n,max=1e9)=>Number.isSafeInteger(n)&&n>=0&&n<=max
const encode=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const encoder=new TextEncoder()
async function digest(data){
  check(globalThis.crypto?.subtle,'当前浏览器不能在隔离视图中验证文件。')
  const buf=data instanceof ArrayBuffer?data:encoder.encode(JSON.stringify(data))
  return encode(new Uint8Array(await crypto.subtle.digest('SHA-256',buf)))
}
function pack(kind,v){
  switch(kind){
    case 'wave':return [v.index,v.event,sides.indexOf(v.side),v.start,v.end,v.image??null]
    case 'nifti':return [...v.position,v.frame]
    case 'matrix':return [v.r,v.c,v.compare??null]
    case 'calcium':return [v.cell,v.frame,...v.range]
    case 'spike':return [v.start,v.end,v.selected]
    default:throw Error(invalid)
  }
}
function unpack(kind,v){
  ok(Array.isArray(v))
  const [a,b,c,d,e,f]=v
  switch(kind){
    case 'wave':
      ok(v.length===6&&int(a,511)&&int(b,19999)&&int(c,2)&&Number.isFinite(d)&&Number.isFinite(e)&&d>=0&&e>d&&e<=1e9&&(f===null||int(f,30000)))
      return {index:a,event:b,side:sides[c],start:d,end:e,image:f??undefined}
    case 'nifti':
      ok(v.length===4&&[a,b,c].every(x=>int(x,511))&&int(d,4095))
      return {position:[a,b,c],frame:d}
    case 'matrix':
      ok(v.length===3&&int(a,127)&&int(b,127)&&(c===null||int(c,29999)))
      return {r:a,c:b,compare:c}
    case 'calcium':
      ok(v.length===4&&int(a,63)&&[b,c,d].every(x=>int(x,9999))&&d>=c)
      return {cell:a,frame:b,range:[c,d]}
    case 'spike':
      ok(v.length===3&&int(a,604800e9)&&int(b,604800e9)&&b>a&&int(c,255))
      return {start:a,end:b,selected:c}
    default:throw Error(invalid)
  }
}
// The selected set is ordered by relative path. Do not scan the contents of
// unrelated candidates, even after a failed match.
function ordered(items){return items.filter(e=>!e.dirs.some(x=>x.startsWith('.'))&&!e.file.name.startsWith('.'))}
function indices(items,entry,sources=[]){
  const roster=ordered(items)
  const refs=[...new Set([entry,...sources])]
  check(refs.length<=40,'配套文件过多，暂不支持保存定位。')
  return refs.map(x=>{
    checkEntry(x)
    const i=roster.indexOf(x)
    check(i>=0,mismatch)
    return i
  })
}
async function fingerprints(items,idx,salt,signal,expected){
  const roster=ordered(items)
  const entries=idx.map(i=>roster[i])
  check(entries.every(Boolean),mismatch)
  for(const entry of entries)checkEntry(entry)
  check(entries.reduce((sum,e)=>sum+e.file.size,0)<=64*1024**2,'保存定位仅支持原件与配套合计不超过 64 MiB。')
  const paths=await digest([salt,entries.map(x=>x.path)])
  if(expected)check(paths===expected,mismatch)
  const hashes=[]
  for(const {file} of entries){
    signal.throwIfAborted()
    let buffer
    try{buffer=await file.arrayBuffer()}catch{throw Error(mismatch)}
    signal.throwIfAborted()
    check(buffer.byteLength===file.size,mismatch)
    hashes.push(await digest(buffer))
  }
  signal.throwIfAborted()
  return {paths,hashes,entry:entries[0]}
}
export async function saveLocator(items,entry,kind,choice,signal){
  const state=pack(kind,choice.state)
  unpack(kind,state)
  const idx=indices(items,entry,choice.sources)
  const salt=encode(crypto.getRandomValues(new Uint8Array(12)))
  const {paths,hashes}=await fingerprints(items,idx,salt,signal)
  const body=[salt,kinds.indexOf(kind),idx,state,paths]
  const proof=await digest([body,hashes])
  const result=await digest([proof,choice.summary])
  return 'BP1.'+encode(encoder.encode(JSON.stringify([...body,proof,result])))
}
export async function loadLocator(text,items,signal){
  ok(typeof text==='string'&&/^BP1\.[a-zA-Z0-9_-]{100,1024}$/.test(text))
  let parsed
  try{parsed=JSON.parse(atob(text.slice(4).replace(/-/g,'+').replace(/_/g,'/')))}catch{throw Error(invalid)}
  ok(Array.isArray(parsed)&&parsed.length===7)
  ok(text==='BP1.'+encode(encoder.encode(JSON.stringify(parsed))))
  const [salt,k,idx,v,paths,proof,result]=parsed
  ok(typeof salt==='string'&&salt.length===16&&int(k,kinds.length-1))
  ok(Array.isArray(idx)&&idx.length&&idx.length<=40&&idx.every(x=>int(x,29999))&&new Set(idx).size===idx.length)
  ok([paths,proof,result].every(x=>typeof x==='string'&&x.length===43))
  const kind=kinds[k],state=unpack(kind,v)
  const {hashes,entry}=await fingerprints(items,idx,salt,signal,paths)
  check(await digest([parsed.slice(0,5),hashes])===proof,mismatch)
  const compatible=entry.type==='NIfTI'?kind==='nifti':entry.type==='表格'?['matrix','calcium','spike'].includes(kind):['FIF','BDF','BrainVision','EDF','EEGLAB'].includes(entry.type)&&kind==='wave'
  check(compatible,mismatch)
  return {entry,kind,state,async verify(choice){
    check(JSON.stringify(indices(items,entry,choice.sources))===JSON.stringify(idx),mismatch)
    check(JSON.stringify(pack(kind,choice.state))===JSON.stringify(v),mismatch)
    check(await digest([proof,choice.summary])===result,mismatch)
  }}
}
