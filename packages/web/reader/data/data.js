import {add,line,button,select} from './dom.js'
import {catalog,checkEntry,anatomy} from './indexer.js'
import {describe} from './summary-v5.js'
import {openPreview as calcium} from './calcium-v3.js'
import {openPreview as spike} from './spike-v3.js'
import {openPreview as nifti} from './nifti-v3.js'
import {readTable,paint,geometry} from './matrix.js'
import {saveLocator,loadLocator} from './locator.js'
import {wave,anatomical} from './record.js'

async function matrix({root,file,signal,bind,moved,resume,entry,items}){
  const data=await readTable(file,signal)
  const toolbar=line(root)
  let {r,c}=resume||{r:0,c:0}
  let other,companion,loading=false
  const row=select(toolbar,'行',data.rows,r,i=>{r=i;draw()})
  const col=select(toolbar,'列',data.cols,c,i=>{c=i;draw()})
  const label=add(root,'strong')
  const grid=add(root,'div',undefined,'bp-matrix-grid')
  const canvas=add(grid,'canvas',undefined,'bp-matrix')
  const second=add(grid,'canvas',undefined,'bp-matrix')
  second.hidden=true
  const options=items.filter(x=>x.type==='表格'&&x!==entry&&x.dir===entry.dir&&x.root===entry.root&&!x.duplicate&&!x.clash)
  const controls=add(root,'details')
  controls.hidden=!options.length
  add(controls,'summary','比较另一份矩阵')
  const bar=line(controls)
  const picker=select(bar,'第二份矩阵',['选择同目录文件',...options.map(x=>x.file.name)],0,reset)
  const confirm=add(bar,'label')
  const agree=add(confirm,'input')
  agree.type='checkbox'
  agree.onchange=()=>{if(!agree.checked)reset()}
  add(confirm,'span','指标和分区可比')
  const align=button(bar,'按名称对齐',()=>load(false))
  const remove=button(bar,'取消比较',reset)
  const feedback=add(controls,'p',undefined,'bp-notice')
  function reset(){
    other=companion=undefined
    second.hidden=true
    agree.checked=false
    feedback.textContent=''
    draw()
  }
  function mapped(){
    if(!other)return null
    const i=other.rows.indexOf(data.rows[r]),j=other.cols.indexOf(data.cols[c])
    return {r:i,c:j,value:other.values[i][j]}
  }
  async function load(restoring){
    if(loading||signal.aborted)return
    const candidate=options[picker.selectedIndex-1]
    if(!candidate||!agree.checked){
      feedback.textContent='请先选择另一份文件，确认指标和分区可比。'
      return
    }
    loading=true
    picker.disabled=agree.disabled=align.disabled=remove.disabled=true
    moved()
    try{
      checkEntry(candidate)
      const table=await readTable(candidate.file,signal)
      signal.throwIfAborted()
      if(data.rows.length!==table.rows.length||!data.rows.every(x=>table.rows.includes(x))||!data.cols.every(x=>table.cols.includes(x)))
        throw Error('两份矩阵的行列名称不同，不能按名称比较。')
      other=table;companion=candidate
      second.hidden=false
      feedback.textContent=''
    }catch(error){
      if(restoring)throw error
      feedback.textContent=error.message
    }finally{
      loading=false
      picker.disabled=agree.disabled=align.disabled=remove.disabled=false
      if(!signal.aborted)draw()
    }
  }
  function paintBoth(){
    paint(canvas,data,{r,c})
    if(other)paint(second,other,mapped())
  }
  function draw(){
    const pair=mapped()
    label.textContent=data.rows[r]+' × '+data.cols[c]+' · '+(data.values[r][c]??'缺失')+
      (pair?' → '+(pair.value??'缺失')+'（按名称对应，色阶各自缩放）':'')
    row.selectedIndex=r;col.selectedIndex=c
    paintBoth()
    moved()
  }
  for(const target of [canvas,second])target.onclick=e=>{
    const rect=target.getBoundingClientRect(),n=data.rows.length
    const {margin,step}=geometry(rect.width,n)
    const i=Math.floor((e.clientY-rect.top-margin)/step),j=Math.floor((e.clientX-rect.left-margin)/step)
    if(i>=0&&j>=0&&i<n&&j<n){
      r=target===canvas?i:data.rows.indexOf(other.rows[i])
      c=target===canvas?j:data.cols.indexOf(other.cols[j])
      draw()
    }
  }
  add(root,'p','点矩阵或切换行列。紫色为正，深色为负，× 表示缺失。')
  if(resume?.compare!=null){
    const index=options.indexOf(items[resume.compare])
    if(index<0)throw Error('找不到原比较矩阵。')
    controls.open=true
    picker.selectedIndex=index+1;agree.checked=true
    await load(true)
  }
  bind(()=>{
    if(loading)throw Error('正在核对两份矩阵。')
    const pair=mapped()
    return {state:{r,c,compare:pair?items.indexOf(companion):null},sources:pair?[companion]:[],
      stats:{row:r+1,col:c+1,value:data.values[r][c],other:pair?'local':null,
        row2:pair?pair.r+1:null,col2:pair?pair.c+1:null,value2:pair?pair.value:null}}
  })
  draw()
  const observer=new ResizeObserver(paintBoth)
  observer.observe(canvas)
  return ()=>observer.disconnect()
}
const viewers={wave,matrix,spike,calcium,nifti,anatomical}
const actions={EEGLAB:[['wave','看波形']],FIF:[['wave','看波形']],BDF:[['wave','看波形']],BrainVision:[['wave','看波形']],EDF:[['wave','看波形']],NIfTI:[['anatomical','看 MRI'],['nifti','体素与时间序列']],表格:[['matrix','看矩阵'],['calcium','荧光轨迹'],['spike','放电事件']]}
function group(entry){
  const {sub,ses,task,run,acq,space}=entry.keys
  const label=new Map([['anat','脑结构影像'],['func','功能影像'],['dwi','扩散影像'],['eeg','脑电'],['ieeg','颅内脑电'],['meg','脑磁']])
  const type=label.get(entry.datatype)||label.get(entry.suffix)
  return [sub&&'被试 '+sub,ses&&'场次 '+ses,type,task&&'任务 '+task,acq&&'采集方式 '+acq,run&&'采集 '+run,space].filter(Boolean).join(' · ')
}
export function mount(root,{onSelection,onPair,onClear,mountMRI}={}){
  root.replaceChildren()
  const main=add(root,'div',undefined,'bp-local')
  const intro=add(main,'div',undefined,'bp-start')
  const title=add(intro,'h3','选择实验目录或本机文件')
  const desc=add(intro,'p','选整个实验目录，自动匹配事件和个体影像。打开记录时才读取内容。')
  const controls=line(intro)
  const history=new Map()
  let items=[],serial=0,ctl,stop,disposed=false,verification,receipt
  const clear=()=>{history.clear();onClear?.()}
  function clearLocator(){
    verification?.abort()
    verification=null
    restore.value=''
    locate.hidden=true
    verify.disabled=false
    reason.textContent=''
  }
  function leave(){
    receipt=undefined
    clearLocator()
    ctl?.abort();stop?.();stop=null
    view.replaceChildren()

    library.hidden=!items.length
    if(items.length)render()
  }
  function replace(files){
    leave()
    clear()
    items=[]
    search.value='';filter.selectedIndex=0;page=0
    message.textContent=''
    if(files){
      try{items=catalog(files)}catch(e){message.textContent=e.message}
    }
    const empty=!items.length
    intro.className=empty?'bp-start':''
    title.hidden=desc.hidden=hint.hidden=!empty
    library.hidden=empty
    reset.hidden=recover.hidden=empty
    if(!empty){if(!items.some(x=>x.type))filter.selectedIndex=1;render()}
    else rows.replaceChildren()
  }
  function picker(dir){
    const input=add(controls,'input')
    input.hidden=true;input.type='file';input.multiple=true;input.id=dir?'bp-dir':'bp-files'
    if(dir)input.setAttribute('webkitdirectory','')
    input.onchange=()=>{if(!disposed&&input.files.length)replace(input.files);input.value=''}
    button(controls,dir?'选择实验目录':'选择文件',()=>input.click(),dir?'primary':'')
  }
  picker(true);picker(false)
  const reset=button(controls,'清空',()=>replace(null),'bp-end')
  const recover=button(controls,'恢复定位',()=>{
    if(!locate.hidden){clearLocator();return}
    locate.hidden=false
    restore.focus()
  })
  recover.hidden=true
  const locate=add(main,'div',undefined,'bp-locator')
  locate.hidden=true
  add(locate,'p','选好与上次相同的目录后，粘贴你保存的定位文本。只在本机核对记录、配套文件与读数。')
  const restore=locatorField(locate,'粘贴定位文本')
  const confirm=line(locate)
  const verify=button(confirm,'核对并恢复',async()=>{
    if(verify.disabled||disposed)return
    verification=new AbortController()
    const signal=verification.signal
    reason.textContent='正在本机核对文件…'
    verify.disabled=true
    try{
      const token=restore.value.trim()
      const snap=await loadLocator(token,items,signal)
      if(restore.value.trim()!==token)throw Error('定位文本已更改，请重新核对。')
      signal.throwIfAborted()
      await show(snap.entry,snap.kind,snap)
    }catch(e){if(!signal.aborted)reason.textContent=e.message}
    finally{if(!signal.aborted)verify.disabled=false}
  },'primary')
  button(confirm,'取消',clearLocator)
  const reason=add(locate,'p',undefined,'bp-notice')
  function locatorField(container,label){
    const text=add(container,'textarea')
    text.rows=3;text.maxLength=1030;text.autocomplete='off';text.spellcheck=false
    text.setAttribute('aria-label',label);text.placeholder=label
    return text
  }
  const hint=add(intro,'p','脑电或脑磁选 FIF、EEGLAB、BrainVision、EDF、BDF，影像选 NIfTI，表格选 CSV 或 TSV。ZIP 请先解压。')
  const message=add(main,'p',undefined,'bp-notice')
  const library=add(main,'div')
  const tools=line(library)
  const search=add(tools,'input')
  search.type='search';search.maxLength=256;search.placeholder='搜索被试、场次、任务或文件名'
  search.oninput=()=>{page=0;render()}
  const filter=select(tools,'显示范围',['可预览','全部文件','波形','影像','表格'],0,()=>{page=0;render()})
  const count=add(library,'p')
  const rows=add(library,'div'),nav=line(library),view=add(main,'div')
  let page=0,returnY=0
  function render(){
    const q=search.value.slice(0,256).toLowerCase().split(/\s+/).filter(Boolean),mode=filter.selectedIndex
    const list=items.filter(x=>[!!x.type,true,['EDF','BrainVision','FIF','BDF','EEGLAB'].includes(x.type),x.type==='NIfTI',x.type==='表格'][mode]&&q.every(s=>x.path.toLowerCase().includes(s)))
    const total=Math.ceil(list.length/20)
    count.textContent=items.length+' 个文件 · '+list.length+' 项匹配'+(list.length?'':'。切换到「全部文件」查看配套文件和暂不支持的格式。')
    rows.replaceChildren();nav.replaceChildren()
    for(const entry of list.slice(page*20,page*20+20)){
      const row=add(rows,'div',undefined,'bp-row')
      const options=entry.type==='NIfTI'&&!['T1w','T2w'].includes(entry.suffix)?[...actions.NIfTI].reverse():actions[entry.type]
      if(!options){
        add(row,'span',entry.path,'bp-path')
        const reason=({'.fdt':'EEGLAB 外部信号，请打开引用它的同目录 .set 文件。','.nwb':'NWB 暂不支持，可选放电事件 CSV 或 TSV。'})[entry.ext]
        add(row,'small',reason??(entry.ext==='.eeg'?'二进制信号，需配套 .vhdr 头文件。':entry.ext==='.zip'?'请先解压再选目录。':'配套文件或暂不支持独立预览的格式。'))
        continue
      }
      if(entry.keys.split&&entry.type==='FIF'&&Number(entry.keys.split)>1){
        add(row,'span',entry.path,'bp-path')
        add(row,'small','这是续卷。需要从同一目录中的第一卷开始读取。')
        continue
      }
      const [kind,text]=options[0]
      const open=button(row,'',()=>show(entry,kind))
      const textBox=add(open,'span')
      const pathSource=entry.dirs.slice(1).filter(part=>!/^(?:sub-|ses-|anat$|eeg$|ieeg$|meg$|func$)/.test(part)).slice(0,5).join(' / ')
      if(pathSource)add(textBox,'small',pathSource,'bp-origin')
      add(textBox,'strong',[group(entry),entry.ext==='.fif.gz'?'FIF 压缩':entry.type,entry.keys.split&&'分卷 '+entry.keys.split].filter(Boolean).join(' · '))
      if(kind==='wave'&&!entry.clash&&!entry.duplicate&&anatomy(items,entry).length)
        add(textBox,'div','有同场次 MRI 可核对','bp-link-info')
      add(textBox,'div',entry.file.name,'bp-path')
      open.title=entry.path
      add(open,'span',text+' ›')
      if(entry.duplicate||entry.clash)add(row,'small','名称重复或标识冲突，请缩小选择范围。','bp-notice')
      if(options.length>1){
        const more=line(row)
        for(const [other,caption] of options.slice(1))button(more,caption,()=>show(entry,other))
      }
    }
    if(total>1){
      button(nav,'上一页',()=>{page--;render();tools.scrollIntoView()}).disabled=page===0
      add(nav,'small',(page+1)+' / '+total)
      button(nav,'下一页',()=>{page++;render();tools.scrollIntoView()}).disabled=page===total-1
    }
  }
  async function show(entry,kind,snap){
    if(!library.hidden)returnY=globalThis.scrollY||0
    leave()
    globalThis.scrollTo?.(0,0)
    library.hidden=true
    ctl=new AbortController()
    const {signal}=ctl
    const top=line(view)
    top.classList.add('bp-nav')
    button(top,'‹ 返回目录',()=>{leave();globalThis.scrollTo?.(0,returnY)})
    add(top,'strong',group(entry)||entry.type)
    const field=add(top,'details')
    add(field,'summary',entry.file.name)
    add(field,'div',entry.path,'bp-path')
    const loading=add(view,'p','正在本机打开…')
    const body=add(view,'div',undefined,'bp-'+kind)
    const review=add(kind==='wave'?document.createElement('div'):view,'div',undefined,'bp-review')
    const details=add(review,'div')
    const status=add(review,'p')
    let revision=0
    function notice(text,ids){
      revision++
      status.textContent=text
      receipt=ids?{status,ids}:undefined
    }
    const buttons=line(review)
    const compare=button(buttons,'比较前后',()=>transfer(true),'primary')
    const send=button(buttons,'确认带回原对话',()=>transfer(false),'primary')
    if(kind!=='wave')button(buttons,'回到记录顶部',()=>controls.scrollIntoView(),'bp-end')
    let read,readPair,active=false,verifying=!!snap?.verify
    const bookmark=button(buttons,'保存定位',async()=>{
      if(signal.aborted||verifying||bookmark.disabled)return
      bookmark.disabled=true
      try{
        savedBox.hidden=true;saved.value=''
        const choice=current()
        const token=await saveLocator(items,entry,kind,choice,signal)
        signal.throwIfAborted()
        if(JSON.stringify(choice.state)!==JSON.stringify(current().state))throw Error('选区已改变，请重新保存定位。')
        saved.value=token
        savedBox.hidden=false
        saved.select()
      }catch(e){if(!signal.aborted)notice(e.message)}
      finally{if(!signal.aborted)bookmark.disabled=false}
    })
    const savedBox=add(review,'div',undefined,'bp-locator')
    savedBox.hidden=true
    add(savedBox,'p','复制下方定位文本并自行保管，不要发到对话。下次选择原目录，点「恢复定位」再粘贴。')
    const saved=locatorField(savedBox,'本机定位文本')
    saved.readOnly=true
    button(savedBox,'收起定位文本',()=>{saved.value='';savedBox.hidden=true})
    bookmark.title='只在本机核对，原件与配套合计最多 64 MiB。'
    if(verifying){body.inert=true;body.classList.add('bp-verifying')}
    review.hidden=true
    function selected({state,stats,sources}){
      const summary={kind,source:'local',...stats}
      const text=describe(summary)
      if(summary.source!=='local')throw Error('来源无效。')
      return {state,summary,text,sources}
    }
    function current(){return selected(read())}
    function pair(){
      const {windows,timing}=readPair()
      const values=windows.map(selected)
      return {values,timing}
    }
    function refresh(clearStatus=true){
      if(!read||signal.aborted)return
      if(clearStatus){notice('');saved.value='';savedBox.hidden=true}
      try{
        const choice=current()
        details.textContent=''
        if(choice.summary.kind==='signal'&&choice.text.length>84){
          const fold=add(details,'details')
          add(fold,'summary','核对所选时间窗的完整读数')
          add(fold,'div',choice.text)
        }else details.textContent=choice.text
        send.disabled=active||verifying
        bookmark.disabled=verifying
      }catch(e){details.textContent=e.message;send.disabled=bookmark.disabled=true}
      compare.hidden=!readPair||!onPair
      send.textContent='确认带回原对话'
      if(!compare.hidden){
        try{
          const selectedSide=current().state.side
          pair()
          details.textContent='当前选中起点'+(selectedSide==='before'?'前':'后')+'半秒。'
          send.textContent='只带回选中段'
          compare.disabled=active||verifying
        }catch{compare.disabled=true}
      }
      send.className=compare.hidden||compare.disabled?'primary':''
    }
    async function transfer(both){
      if(active||signal.aborted||!read||verifying)return
      active=true;send.disabled=compare.disabled=true
      const ids=[],started=revision
      try{
        const {values,timing}=both?pair():{values:[current()]}
        if(history.size+values.length>100)throw Error('最多保留 100 个选区。请移除待发送的选区，或点「清空」结束本次浏览与回看。')
        const slots=values.map(({state,summary})=>{
          const id=String(++serial)
          ids.push(id)
          history.set(id,{id,entry,kind,state:structuredClone(state),summary})
          return {id,value:summary}
        })
        const ok=both?await onPair(slots,timing):await onSelection(slots[0].value,slots[0].id)
        if(!ok)throw Error('未带回。原有选区和问题已保留。')
        if(!signal.aborted&&started===revision&&ids.every(id=>history.has(id))){
          notice(both?'已带回两段。请在原对话查看。':'已带回选段。请在原对话查看。',ids)
        }
      }catch(e){
        for(const id of ids)history.delete(id)
        if(!signal.aborted&&started===revision)notice(e.message)
      }
      finally{active=false;refresh(false)}
    }
    try{
      checkEntry(entry)
      const cleanup=await viewers[kind]({root:body,review,buttons,file:entry.file,order:entry.order,entry,items,mountMRI,signal,resume:snap?.state,bind:(fn,both)=>{read=fn;readPair=both},moved:()=>queueMicrotask(refresh)})
      if(signal.aborted){cleanup?.();return}
      stop=cleanup
      if(verifying){
        await snap.verify(current())
        if(signal.aborted)return false
        verifying=false;body.inert=false;body.classList.remove('bp-verifying')
      }
      loading.remove()
      if(read){
        review.hidden=false
        refresh()
        if(snap?.verify)notice('已核对原件和读数。定位已恢复，未带回对话。')
        if(snap?.id&&JSON.stringify(current().summary)!==JSON.stringify(snap.summary))throw Error('无法还原原始读数，请重新选择。')
      }
      return true
    }catch(e){
      if(signal.aborted)return false
      ctl.abort();stop?.();stop=null
      if(snap?.id)history.delete(snap.id)
      body.replaceChildren();review.replaceChildren()
      if(entry.type==='NIfTI')button(view,kind==='nifti'?'尝试看 MRI':'尝试体素与时间序列',()=>show(entry,kind==='nifti'?'anatomical':'nifti'))
      const error=add(view,'p',e.message||'无法打开，请重新选择。','bp-notice')
      error.setAttribute('role','alert')
      loading.remove()
      return false
    }
  }
  reset.hidden=library.hidden=true
  return {
    release(id){
      history.delete(id)
      if(receipt?.ids.includes(id)){
        receipt.status.textContent=''
        receipt=undefined
      }
    },
    has:id=>!disposed&&history.has(id),
    async reopen(id){
      const snap=history.get(id)
      if(!snap||disposed)return false
      return !!await show(snap.entry,snap.kind,snap)
    },
    dispose(){
      disposed=true;receipt=undefined;clearLocator();ctl?.abort();stop?.();history.clear();items=[]
      root.replaceChildren()
    }
  }
}
