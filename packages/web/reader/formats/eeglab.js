// MATLAB level 5. Interpret only the numerical, character and struct fields
// used by continuous EEGLAB recordings. No evaluation or object restoration.
import {unpack,companion} from './fif.js'
const bad='SET 结构不完整或格式不支持。请导出连续的 MATLAB v5 EEGLAB 数据。'
function check(ok,msg=bad){if(!ok)throw Error(msg)}
const getters=new Map([
  [1,[1,'getInt8']],[2,[1,'getUint8']],[3,[2,'getInt16']],[4,[2,'getUint16']],
  [5,[4,'getInt32']],[6,[4,'getUint32']],[7,[4,'getFloat32']],[9,[8,'getFloat64']],
  [12,[8,'getBigInt64']],[13,[8,'getBigUint64']]
])
const selected=new Set(['nbchan','srate','pnts','trials','xmin','xmax','times','chanlocs','event','data','epoch','datfile'])
const locationFields=new Set(['labels','type','units','unit'])
const eventFields=new Set(['type','latency','duration','epoch'])
function stream(buffer,le,limits,offset=0,end=buffer.byteLength){
  const v=new DataView(buffer)
  function element(){
    check(++limits.tags<=1000000 && offset+8<=end)
    const h=v.getUint32(offset,le),small=h>65535
    const t=small?v.getUint16(offset,le):h
    const length=small?v.getUint16(offset+2,le):v.getUint32(offset+4,le)
    const start=offset+(small?4:8)
    offset+=small?8:8+(t===15?length:Math.ceil(length/8)*8)
    check(t>0 && t<=18 && (!small||length>=1&&length<=4)&&offset<=end)
    return {t,length,start,v,le}
  }
  return {element,more:()=>offset<end}
}
function chars(el){
  const {t,v,start,length,le}=el
  check(length<=65536 && [1,2,3,4,16,17].includes(t))
  limitsText(el)
  try {
    const codec=[1,2,16].includes(t)?'utf-8':le?'utf-16le':'utf-16be'
    const s=new TextDecoder(codec,{fatal:true}).decode(new Uint8Array(v.buffer,start,length))
    check(!/[\0-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(s))
    return s
  } catch {throw Error('SET 文本字段含无效字符。')}
}
function limitsText(el){check(![3,4,17].includes(el.t)||el.length%2===0)}
function number(el,i=0){
  const fmt=getters.get(el.t)
  check(fmt && el.length>=(i+1)*fmt[0])
  const x=Number(el.v[fmt[1]](el.start+i*fmt[0],el.le))
  check(Number.isFinite(x) && (el.t<12||Number.isSafeInteger(x)),'SET 中存在无效数字。')
  return x
}
function matrix(el,limits,field,accept){
  check(el.t===14)
  const {element,more}=stream(el.v.buffer,el.le,limits,el.start,el.start+el.length)
  const flags=element(),dims=element(),key=element()
  check(flags.t===6&&flags.length===8&&dims.t===5&&dims.length>=8&&dims.length<=32&&!(dims.length%4)&&key.t===1&&key.length<=128)
  const name=chars(key)
  if(accept&&!accept(name))return
  field=field??name
  const cls=number(flags)
  check(!(cls&0xff00) && cls<=15,'SET 不能读取复数、逻辑、对象或特殊数组。')
  const shape=Array.from({length:dims.length/4},(_,i)=>number(dims,i))
  check(shape.every(n=>n>=0&&n<=1e9))
  const n=shape.reduce((a,b)=>a*b,1)
  check(Number.isSafeInteger(n))
  if(!n)return undefined
  check(shape.slice(2).every(d=>d===1),'仅支持连续 EEG，分段数据请先在原软件检查。')
  let result
  if (['EEG','chanlocs','event'].includes(field)){
    const fields=field==='EEG'?selected:field==='chanlocs'?locationFields:eventFields
    check(cls===2 && n<=(field==='EEG'?1:field==='chanlocs'?512:20000) && shape.includes(1),
      'EEG 主结构、通道或事件表无法识别。最多支持 512 道、20000 个事件。')
    const width=element(),table=element()
    check(width.t===5&&width.length===4&&table.t===1)
    const w=number(width)
    check(w>=1&&w<=128&&table.length%w===0&&table.length/w<=512&&table.length>0)
    const names=[]
    for(let j=0;j<table.length;j+=w){
      const bytes=new Uint8Array(table.v.buffer,table.start+j,w)
      const stop=bytes.indexOf(0)
      check(stop>0)
      const key=chars({...table,start:table.start+j,length:stop})
      check(!names.includes(key))
      names.push(key)
    }
    result=[]
    for(let j=0;j<n;j++){
      const row=Object.create(null)
      for(const key of names){
        const child=element()
        check(child.t===14)
        if(fields.has(key))row[key]=matrix(child,limits,key)
      }
      result.push(row)
    }
    if(field==='EEG')result=result[0]
  } else {
    const val=element()
    if(cls===4){
      check(shape[0]===1&&n<=512&&val.length<=2048)
      result=chars(val)
      check(result.length===n||Array.from(result).length===n)
    } else {
      check(cls>=6 && getters.has(val.t) && val.length===n*getters.get(val.t)[0])
      if(field==='data'||field==='times')result={val,shape,n}
      else {check(n===1);result=number(val)}
    }
  }
  check(!more())
  return result
}
async function parse(file,signal){
  signal?.throwIfAborted()
  check(file.size>=128&&file.size<=96*2**20,'SET 为空或超过 96 MiB，请改用较小的头文件和独立 .fdt。')
  const buffer=await file.arrayBuffer(),dv=new DataView(buffer),le=dv.getUint16(126)===0x494d
  check((le||dv.getUint16(126)===0x4d49)&&dv.getUint16(124,le)===256,
    '仅支持 MATLAB v5 的 .set，请将 v7.3/HDF5 或其他格式另存为 v6 或 v7。')
  const limits={tags:0,left:96*2**20},root=stream(buffer,le,limits,128)
  const vars=Object.create(null)
  let count=0
  while(root.more()){
    check(++count<=512)
    signal?.throwIfAborted()
    let el=root.element()
    if(el.t===15) {
      const unpacked=await unpack(file.slice(el.start,el.start+el.length),'deflate',limits,signal)
      const single=stream(await unpacked.arrayBuffer(),le,limits)
      el=single.element()
      check(!single.more())
    } else {
      limits.left-=el.length
      check(limits.left>=0,'SET 解压后内容超过 96 MiB。')
    }
    let name
    const value=matrix(el,limits,undefined,key=>{
      if(!selected.has(key)&&key!=='EEG')return false
      check(!(key in vars),'SET 关键字段重复。')
      name=key
      return true
    })
    if(name)vars[name]=value
  }
  signal?.throwIfAborted()
  if('EEG' in vars){check(vars.EEG&&Object.keys(vars).length===1);return vars.EEG}
  return vars
}

export async function readSet(file,signal,all,e){
  const {nbchan:count,srate:rate,pnts:n,trials,xmin,xmax,times,chanlocs,event,data,epoch,datfile}=await parse(file,signal)
  check(trials===1 && epoch===undefined,'此 SET 包含分段或缺少单次连续记录声明，请先导出连续 EEG。')
  check(Number.isInteger(count)&&count>=1&&count<=512&&Number.isFinite(rate)&&rate>=2&&rate<=32000&&
    Number.isInteger(n)&&n>0&&n/rate<=1e7&&n*count<=2**31,'请检查 SET 通道数、采样率、时长和数据大小。')
  const clock='SET 时钟与连续样点不一致，请检查起止时间或缺段。'
  check((xmin===undefined||xmin===0)&&(xmax===undefined||Number.isFinite(xmax)&&Math.abs(xmax*rate-(n-1))<.01),clock)
  if(times!==undefined){
    check(times.n===n&&times.shape.includes(1)&&n<=1e7,clock)
    for(let j=0;j<n;j++){
      if(j&&!(j%262144)){await new Promise(resolve=>setTimeout(resolve,0));signal?.throwIfAborted()}
      check(Math.abs(number(times.val,j)*rate/1000-j)<.05,clock)
    }
  }
  const notes=['按 EEGLAB 连续脑电的 µV 标度读取。时间从首个样点计。'],sources=[]
  const external=typeof data==='string'
  let fdt
  if(external) {
    check(/\.fdt$/i.test(data)&&(!datfile||datfile===data),'SET 的外部数据文件须指向同一份 .fdt。')
    const x=companion(all,e,data,'.fdt')
    fdt=x.file
    check(fdt.size===count*n*4,'SET 与 .fdt 长度不符，请选择同一份完整记录。')
    sources.push(x)
    notes.push('已核对同目录 .fdt 的文件名和样点数。')
  } else {
    check(data&&data.val&&[7,9].includes(data.val.t)&&data.shape[0]===count&&data.shape[1]===n,
      'SET 内嵌波形应为通道 × 样点的单精度或双精度数组。')
  }
  check(chanlocs===undefined||chanlocs.length===count,'SET 的通道位置表与波形不匹配。')
  if(!chanlocs)notes.push('无通道位置表，按文件顺序编号，不关联电极。')
  const names=new Set()
  const channels=Array.from({length:count},(_,j)=>{
    const c=chanlocs?.[j],name=c?c.labels:'EEG '+(j+1)
    check(typeof name==='string'&&name&&name===name.trim()&&name.length<=128&&!names.has(name),'SET 通道名缺失、过长或重复。')
    names.add(name)
    const type=String(c?.type||'EEG').trim().toUpperCase()
    const valid=[c?.units,c?.unit].every(u=>!u||['µV','μV','uV'].includes(u))
    const disabled=!valid?'SET 单位不支持':type!=='EEG'?'仅支持 EEG':''
    return {name,number:j+1,rate,n,type,unit:'uV',rawUnit:'uV',disabled,canLocate:!!c&&!disabled}
  })
  const events=(event||[]).map(({latency,type,duration=0,epoch},j)=>{
    check((typeof type==='string'||Number.isFinite(type))&&String(type).trim()&&
      !/boundary|discontinu|segment|^bad|gap/i.test(String(type).trim())&&epoch===undefined,
      'SET 有分段、断点或未识别的事件，无法确认时钟。请先导出连续段。')
    check(Number.isFinite(latency)&&latency>=1&&latency<n+1&&Number.isFinite(duration)&&duration>=0&&
      latency-1+duration<=n,'SET 事件位置或时长超出记录范围。')
    return {onset:(latency-1)/rate,duration:duration/rate,name:String(type).slice(0,60),number:j+1}
  })
  return {channels,events,notes,sources,firstSample:0,async read(i,a,b,cancel){
    cancel?.throwIfAborted()
    check(Number.isInteger(i)&&channels[i]&&!channels[i].disabled,'此 SET 通道不可用。')
    check(Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a>=0&&a<b&&b<=n&&b-a<=65536&&(b-a)*count<=16777216,
      'SET 时间窗越界或过长。')
    const values=new Float64Array(b-a)
    const step=Math.floor(2**20/(count*4))
    for(let j=a;j<b;j+=step){
      const end=Math.min(b,j+step)
      const val=external?{t:7,le:true,start:0,length:(end-j)*count*4,
        v:new DataView(await fdt.slice(j*count*4,end*count*4).arrayBuffer())}:data.val
      cancel?.throwIfAborted()
      for(let k=j;k<end;k++)values[k-a]=number(val,(external?k-j:k)*count+i)
    }
    return values
  }}
}
