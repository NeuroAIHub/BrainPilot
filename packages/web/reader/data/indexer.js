export function check(ok,msg){if(!ok)throw Error(msg)}
const dtype=/^(?:anat|func|ieeg|eeg|meg|dwi|pet|beh|fmap|nirs|micr|perf)$/
const sidecars=new Set(['electrodes','channels','events','coordsystem','physio','stim'])
export function catalog(files){
  check(files.length>0 && files.length<=30000,'一次可选 1–30,000 个文件。请分批选择被试或场次目录。')
  const seen=new Set(), roots=new Set(), duplicates=new Set()
  const entries=Array.from(files,(file,order)=>{
    const path=file.webkitRelativePath||file.name
    const dirs=path.split('/')
    check(path.length<=1024&&dirs.length<=32&&dirs.every(p=>p&&p!=='.'&&p!=='..'&&!/[\\\0-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(p))&&dirs.pop()===file.name,'存在无效或过长的名称。请改选较小的目录并排除含控制字符的文件。')
    const dir=dirs.join('/')
    if(seen.has(path))duplicates.add(path)
    seen.add(path)
    if(file.name==='dataset_description.json')roots.add(dir)
    const ext=(file.name.match(/\.(?:nii|fif)\.gz$|\.[^.]+$/i)?.[0]||'').toLowerCase()
    const stem=file.name.slice(0,file.name.length-ext.length)
    const tags=stem.split('_'),suffix=tags.pop(),keys=Object.create(null)
    let clash=false,other=''
    function entity(tag){
      const pair=tag.match(/^([a-zA-Z][a-zA-Z0-9]*)-([a-zA-Z0-9+]+)$/)
      if(!pair)return false
      const [,name,value]=pair
      if(keys[name]!==undefined && keys[name]!==value)clash=true
      keys[name]=value
      return true
    }
    for(const tag of dirs)if(/^(sub|ses)-/.test(tag))entity(tag)
    const used=new Set()
    for(const tag of tags){
      if(!entity(tag)){other+=tag+'_';continue}
      const key=tag.split('-')[0]
      if(used.has(key))clash=true
      used.add(key)
    }
    const datatype=dtype.test(dirs.at(-1))?dirs.at(-1):''
    const type=ext==='.vhdr'?'BrainVision':ext==='.edf'?'EDF':ext==='.bdf'?'BDF':['.fif','.fif.gz'].includes(ext)?'FIF':ext==='.set'?'EEGLAB':/^\.nii(?:\.gz)?$/.test(ext)?'NIfTI':
      ['.tsv','.csv'].includes(ext)&&!sidecars.has(suffix)?'表格':''
    return {path,dir,dirs,file,order:order+1,stem,ext,suffix,keys,other,datatype,type,clash}
  })
  for(const e of entries){
    e.duplicate=duplicates.has(e.path)
    let root=''
    e.dirs.forEach((folder,i)=>{
      const p=e.dirs.slice(0,i+1).join('/')
      if(roots.has(p)||['derivatives','sourcedata'].includes(folder))root=p
    })
    // Bind sidecars to the closest dataset boundary; do not inherit across
    // sibling subtrees when a participant sits below an enclosing collection.
    const sub=e.dirs.findIndex(s=>/^sub-[A-Za-z0-9+]+$/.test(s))
    if(!root&&sub>0)root=e.dirs.slice(0,sub).join('/')
    e.root=root
  }
  return entries.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
}
export function checkEntry(e){
  check(!e.duplicate,'本次选择有同名文件，无法确认来源。请改选上层目录或单独选择一组。')
  check(!e.clash,'文件名与目录中的被试、场次或其他标识冲突。')
}
// Only the data file and its actual ancestors contribute sidecars. Resolve by
// directory depth, never lexical order or a guessed nearest subject.
export function sidecarsFor(all,e,suffix,ext){
  // Unstructured records require an exact stem, not a guessed global label.
  const bids=['eeg','ieeg','meg','T1w','T2w','electrodes'].includes(e.suffix)
  const matches=all.filter(x=>x.root===e.root&&x.ext===ext&&x.suffix===suffix&&
    (bids?x.other===e.other:x.dir===e.dir&&x.stem===e.stem+'_'+suffix)&&
    (!x.dir||x.dir===e.dir||e.dir.startsWith(x.dir+'/'))&&
    (!bids||Object.keys(x.keys).every(k=>e.keys[k]===x.keys[k]||(k==='space'&&!e.keys.space&&['electrodes','coordsystem'].includes(suffix)))))
  matches.sort((a,b)=>a.dirs.length-b.dirs.length)
  for(let i=0;i<matches.length;i++){
    checkEntry(matches[i])
    check(i===0||matches[i].dir!==matches[i-1].dir,'同层有多个适用的 '+suffix+ext+'，请缩小所选范围。')
  }
  return ext==='.json'?matches:matches.slice(-1)
}
export function anatomy(all,e){
  if(!e.keys.sub)return []
  const scope=x=>x.dirs.slice(0,x.dirs.length-(x.datatype?1:0)).join('/')
  return all.filter(x=>x.root===e.root&&x.type==='NIfTI'&&['T1w','T2w'].includes(x.suffix)&&
    !x.keys.space&&!x.clash&&!x.duplicate&&scope(x)===scope(e)&&x.keys.sub===e.keys.sub&&x.keys.ses===e.keys.ses)
}
