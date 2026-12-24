// Local-only NIfTI and paired anatomical landmarks. Coordinates inside the viewer are RAS mm.
const check = (ok, why) => {if (!ok) throw new Error(why)}
const axes = [0,1,2]
const add = (a,b) => a.map((x,i)=>x+b[i])
const sub = (a,b) => a.map((x,i)=>x-b[i])
const scale = (a,k) => a.map(x=>x*k)
const dot = (a,b) => a.reduce((s,x,i)=>s+x*b[i],0)
const norm = a => Math.hypot(...a)
const cross = ([a,b,c],[x,y,z]) => [b*z-c*y,c*x-a*z,a*y-b*x]
const det = ([a,b,c]) => dot(a,cross(b,c))
const transpose = m => m[0].map((_,i)=>m.map(r=>r[i]))
const transform = (m,p) => m.map(row=>dot(row,p))
const rotation = (a,b,c,d) => [
  [1-2*(c*c+d*d),2*(b*c-a*d),2*(b*d+a*c)],
  [2*(b*c+a*d),1-2*(b*b+d*d),2*(c*d-a*b)],
  [2*(b*d-a*c),2*(c*d+a*b),1-2*(b*b+c*c)]
]
const triple = v=>Array.isArray(v) && v.length===3 && v.every(Number.isFinite)
const fmt = p => p.map(x=>x.toFixed(1)).join(', ')
const abort = signal => signal?.throwIfAborted()
const maximum = 160*1024*1024
async function bytes(file,signal) {
  check(file && file.size>0 && file.size<=maximum,'请选择非空、至多 160 MiB 的 NIfTI-1 影像。')
  abort(signal)
  const gzip = new DataView(await file.slice(0,2).arrayBuffer())
  if(gzip.byteLength<2 || gzip.getUint16(0)!==0x1f8b) return file.arrayBuffer()
  let reader,done=false
  try {
    reader=file.stream().pipeThrough(new DecompressionStream('gzip')).getReader()
    const chunks=[]
    let n=0
    while(true) {
      abort(signal)
      const item=await reader.read()
      if(item.done){done=true;break}
      n+=item.value.length
      if(n>maximum) break
      chunks.push(item.value)
    }
    if(done){
      const out=new Uint8Array(n)
      let offset=0
      for(const chunk of chunks){out.set(chunk,offset);offset+=chunk.length}
      return out.buffer
    }
  } catch {abort(signal);throw new Error('无法解压 MRI，请检查 gzip 文件或换用 .nii。')}
  finally {if(reader && !done) await reader.cancel().catch(()=>{})}
  throw new Error('解压后的 MRI 超出 160 MiB。')
}

export async function readMRI(file,signal) {
  const v=new DataView(await bytes(file,signal))
  abort(signal)
  check(v.byteLength>=352 && v.getUint32(344)===0x6e2b3100,'仅支持单文件 NIfTI-1（.nii 或 .nii.gz）。')
  const le=v.getInt32(0,true)===348
  const i=o=>v.getInt16(o,le), f=o=>v.getFloat32(o,le)
  check(v.getInt32(0,le)===348 && i(40)>=3 && i(40)<=7,'MRI 文件头或维度无效。')
  for(let j=4;j<=i(40);j++) check(i(40+2*j)===1,'这里只显示单幅三维 MRI。')
  const dims=axes.map(j=>i(42+2*j)), count=dims.reduce((a,b)=>a*b)
  check(dims.every(n=>n>=2 && n<=1024) && count<=67108864,'MRI 尺寸超出范围。')
  const [step,method]=({2:[1,'getUint8'],4:[2,'getInt16'],8:[4,'getInt32'],16:[4,'getFloat32'],64:[8,'getFloat64'],256:[1,'getInt8'],512:[2,'getUint16'],768:[4,'getUint32']})[i(70)]||[]
  const off=f(108)
  check(step && step*8===i(72),'无法读取该 MRI 像素类型。')
  check(Number.isInteger(off) && off>=352 && off+count*step<=v.byteLength,'MRI 体素范围无效或文件不完整。')
  const unit=({1:1000,2:1,3:0.001})[v.getUint8(123)&7]
  check(unit,'MRI 缺少有效空间单位（m、mm 或 µm）。')
  const q=i(252),s=i(254)
  check(q>=0 && s>=0 && q<=5 && s<=5 && (q||s),'需要有效的 sform 或 qform 来确认方向。')
  const spacing=axes.map(j=>f(80+4*j))
  let mat,origin
  if(s){
    mat=axes.map(j=>axes.map(k=>f(280+16*j+4*k)*unit))
    origin=axes.map(j=>f(292+16*j)*unit)
  }else{
    let [b,c,d]=axes.map(j=>f(256+4*j))
    const n=Math.hypot(b,c,d)
    check(n<=1.00001 && [-1,0,1].includes(f(76)) && spacing.every(x=>x>0),'MRI 的 qform 无效。')
    const a=1-n*n<1e-7?0:Math.sqrt(1-n*n)
    if(a===0) {b/=n;c/=n;d/=n}
    if(f(76)<0) spacing[2]*=-1
    mat=rotation(a,b,c,d).map(row=>row.map((x,j)=>x*spacing[j]*unit))
    origin=axes.map(j=>f(268+4*j)*unit)
  }
  const cols=transpose(mat), size=cols.map(norm), volume=det(mat)
  check(triple(origin) && size.every(x=>x>=.01 && x<=100) && Math.abs(volume)>.01*size[0]*size[1]*size[2],'MRI 空间变换无效或不可逆。')
  const inv=axes.map(j=>scale(cross(cols[(j+1)%3],cols[(j+2)%3]),1/volume))
  const world=p=>add(transform(mat,p),origin)
  const voxel=p=>transform(inv,sub(p,origin))
  const inside=p=>triple(p)&&p.every((x,j)=>x>=-.5 && x<dims[j]-.5)
  const lo=mat.map((row,j)=>row.reduce((v,x,k)=>v+Math.min(0,x*(dims[k]-1)),origin[j]))
  const hi=mat.map((row,j)=>row.reduce((v,x,k)=>v+Math.max(0,x*(dims[k]-1)),origin[j]))
  check(sub(hi,lo).every(x=>x>0 && x<=3000),'MRI 覆盖范围异常。')
  const slope=f(112),intercept=slope?f(116):0
  check(Number.isFinite(slope)&&Number.isFinite(intercept),'MRI 强度缩放无效。')
  const value=n=>v[method](off+n*step,le)*(slope||1)+intercept
  // A fixed stride can hit only one column (e.g. i=0 in 256³). Sample
  // one jittered index per disjoint stratum, with a reproducible seed.
  const sample=[],bins=Math.min(65536,count)
  let seed=0x1a2b3c4d
  for(let j=0;j<bins;j++){
    seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5
    const a=Math.floor(j*count/bins),b=Math.floor((j+1)*count/bins)
    const x=value(a+Math.floor((seed>>>0)/4294967296*(b-a)))
    if(Number.isFinite(x))sample.push(x)
  }
  sample.sort((a,b)=>a-b)
  // In skull-stripped scans, padding can occupy most of the volume.
  // Estimate the white point from the non-background population in that case.
  let min=sample[Math.floor(sample.length*.005)]
  const first=sample.findIndex(x=>x>min)
  const foregroundStart=first>sample.length/2?first:0
  let max=sample[foregroundStart+Math.floor((sample.length-foregroundStart)*.997)]
  // Sparse masks and padded volumes may have no sampled foreground.
  if(!(max>min)){
    min=Infinity;max=-Infinity
    for(let j=0;j<count;j++){
      if(j>0&&j%2097152===0){
        await new Promise(resolve=>setTimeout(resolve,0))
        abort(signal)
      }
      const x=value(j)
      if(Number.isFinite(x)){min=Math.min(min,x);max=Math.max(max,x)}
    }
    check(Number.isFinite(min),'MRI 没有可显示的有限强度值。')
  }
  const gray=n=>{
    const x=value(n)
    if(!Number.isFinite(x))return 0
    if(max===min)return x===0?0:128
    if(x<=min)return 0
    if(x>=max)return 255
    const a=Number.isFinite(max-min)?1:.5
    return 255*((a*x-a*min)/(a*max-a*min))
  }
  let conflict=false
  if(s && q){
    const bcd=axes.map(j=>f(256+4*j))
    const n=norm(bcd)
    const qrot=rotation(Math.sqrt(Math.max(0,1-n*n)),...scale(bcd,1/Math.max(n,1)))
    const qaxes=transpose(qrot)
    if(f(76)<0)qaxes[2]=scale(qaxes[2],-1)
    conflict=!(n<=1.00001 && [-1,0,1].includes(f(76)) && spacing.every(x=>x>0 && Number.isFinite(x))) ||
      ((f(76)<0)!==(volume<0)) || qaxes.some((axis,j)=>dot(axis,cols[j])<=0)
  }
  return {dims,mat,inv,origin,lo,hi,size,world,voxel,inside,gray,value,form:s?'sform':'qform',code:s||q,conflict}
}

// Horn's proper rotation. Jacobi rotations diagonalize the symmetric 4x4 quaternion matrix.
function properRotation(X,Y) {
  const [[a,b,c],[d,e,f],[g,h,i]]=transpose(X).map(row=>transpose(Y).map(col=>dot(row,col)))
  const m=[[a+e+i,f-h,g-c,b-d],[f-h,a-e-i,b+d,c+g],[g-c,b+d,e-a-i,f+h],[b-d,c+g,f+h,i-a-e]]
  const V=m.map((r,j)=>r.map((_,k)=>+(j===k)))
  for(let loop=0;loop<50;loop++){
    let p=0,q=1
    for(let j=0;j<4;j++) for(let k=j+1;k<4;k++) if(Math.abs(m[j][k])>Math.abs(m[p][q])){p=j;q=k}
    if(Math.abs(m[p][q])<1e-10)break
    const t=.5*Math.atan2(2*m[p][q],m[q][q]-m[p][p]), C=Math.cos(t),S=Math.sin(t)
    for(const M of [m,V]) for(const row of M){
      const x=row[p],y=row[q];row[p]=x*C-y*S;row[q]=x*S+y*C
    }
    for(let k=0;k<4;k++){
      const x=m[p][k],y=m[q][k];m[p][k]=x*C-y*S;m[q][k]=x*S+y*C
    }
  }
  const vals=m.map((row,j)=>row[j])
  return rotation(...transpose(V)[vals.indexOf(Math.max(...vals))])
}
export function fitLandmarks(X,Y) {
  check(X.length===Y.length && X.length>=3 && X.length<=32 && X.every(triple) && Y.every(triple),'需要 3 至 32 对有效标志点。')
  const average=a=>scale(a.reduce(add),1/a.length)
  const angle=p=>{
    const a=sub(p[0],p[1]),b=sub(p[2],p[1])
    return Math.acos(Math.max(-1,Math.min(1,dot(a,b)/norm(a)/norm(b))))*180/Math.PI
  }
  const angles=[angle(X),angle(Y)]
  check(angles.every(a=>a>=20 && a<=150) && Math.abs(angles[0]-angles[1])<=12,'标志点近共线或夹角不一致，请核对鼻根和双耳。')
  for(let j=0;j<X.length;j++)for(let k=0;k<j;k++){
    const u=norm(sub(X[j],X[k])),v=norm(sub(Y[j],Y[k]))
    check(Math.min(u,v)>1 && Math.max(u,v)<=350 && Math.abs(u-v)<=12,'标志点间距异常，请检查单位、被试和标记。')
  }
  const normal=A=>cross(sub(A[2],A[0]),sub(A[1],A[0]))
  for(let k=3;k<X.length;k++){
    const [h,g]=[X,Y].map(A=>dot(normal(A),sub(A[k],A[0]))/norm(normal(A)))
    check(!(h*g<0&&Math.min(Math.abs(h),Math.abs(g))>1),'额外标志点提示镜像，已停止配准。')
  }
  const u=average(X),v=average(Y)
  const R=properRotation(X.map(p=>sub(p,u)),Y.map(p=>sub(p,v)))
  const t=sub(v,transform(R,u))
  const apply=p=>add(transform(R,p),t)
  const errors=X.map((p,j)=>norm(sub(apply(p),Y[j])))
  const rms=Math.sqrt(dot(errors,errors)/X.length)
  check(Math.abs(det(R)-1)<1e-6 && rms<=5 && Math.max(...errors)<=8,'刚体拟合未通过，请检查标志点（预览异常检查：均方根上限 5 mm，单点上限 8 mm）。')
  return {R,t,apply,errors,rms,angles}
}

const factors = new Map([['m',1000],['cm',10],['mm',1]])
function geometry(A,right,front) {
  const ears=sub(A[2],A[0]),nose=sub(A[1],scale(add(A[2],A[0]),.5))
  check(norm(ears)>=45 && norm(ears)<=230 && norm(nose)>=30 && norm(nose)<=200,'三点距离不符合头部尺度，请核对单位。')
  check(dot(ears,right)>.6*norm(ears) && dot(nose,front)>.45*norm(nose),'标志点方向与声明的坐标轴不符，请核对左右耳和鼻根。')
}
export function register(mri,image,anatFile,coordsFile,anat,coords,options) {
  const {subject,points}=options
  const id=subject?.replace(/^sub-/,'')
  const stem=f=>f.name.replace(/\.(nii(\.gz)?|json)$/i,'')
  check(id && [image,anatFile,coordsFile].every(f=>f.name.match(/^sub-([A-Za-z0-9]+)_/)?.[1]===id),'需明确同一被试的 MRI、标志点和电极记录。')
  check(stem(image)===stem(anatFile) && /_T[12]w$/.test(stem(image)),'需要与该 T1w 或 T2w 影像同名的 JSON。')
  const ses=f=>f.name.match(/_ses-([A-Za-z0-9]+)_/)?.[1]
  check(ses(image)===ses(coordsFile),'MRI 和电极的场次不一致。')
  check(!mri.conflict && mri.code<=2 && !/_space-(?!individual_|native_|scanner_)/i.test(stem(image)),'仅支持个体空间配准，请核对影像空间及 qform、sform 方向。')
  const available=['EEG','iEEG','MEG'].filter(k=>coords[k+'CoordinateSystem'])
  const key=options.modality || (available.length===1 && available[0])
  check(available.includes(key),'请明确电极坐标类型和单位。')
  const frame=coords[key+'CoordinateSystem']
  const space=coordsFile.name.match(/_space-([^_]+)_/)?.[1]
  check(!space || space===frame,'电极文件空间标识与坐标系不一致。')
  const unit=factors.get(coords[key+'CoordinateUnits'])
  const source=coords.AnatomicalLandmarkCoordinates?'AnatomicalLandmark':key==='MEG'?'HeadCoil':'AnatomicalLandmark'
  const h=coords[source+'Coordinates'],v=anat.AnatomicalLandmarkCoordinates
  check(h && v,'请在 coordsystem.json 和影像 JSON 中提供 NAS、LPA、RPA。')
  const landmarkUnit=factors.get(coords[source+'CoordinateUnits'])
  check(unit && landmarkUnit && frame===coords[source+'CoordinateSystem'],'请明确电极与标志点的同一坐标系及各自单位。')
  const als=['CTF','4DBti','KitYokogawa','EEGLAB','EEGLAB-HJ'].includes(frame)
  check(als || ['CapTrak','ChietiItab','ElektaNeuromag','NeuromagElektaMEGIN','ACPC','RAS'].includes(frame),'该坐标系无法确认个体方向，暂不定位。')
  const labels=['LPA','NAS','RPA']
  for(const k of Object.keys(h)) if(!labels.includes(k)&&Object.hasOwn(v,k)) labels.push(k)
  check(labels.length<=32 && labels.every(k=>triple(h[k])&&mri.inside(v[k])),'请核对 NAS、LPA、RPA 和同名标志点，影像体素从 0 起且必须在范围内。')
  const X=labels.map(k=>scale(h[k],landmarkUnit)),Y=labels.map(k=>mri.world(v[k]))
  geometry(X,als?[0,-1,0]:[1,0,0],als?[1,0,0]:[0,1,0])
  geometry(Y,[1,0,0],[0,1,0])
  const fit=fitLandmarks(X,Y)
  const seen=new Set()
  check(points?.length && points.length<=4096,'需要 1 到 4096 个电极坐标。')
  const mapped=[]
  for(const {index,name,xyz} of points){
    check(Number.isInteger(index)&&index>=0&&!seen.has(index),'通道索引重复或无效。')
    seen.add(index)
    if(!triple(xyz))continue
    const raw=scale(xyz,unit)
    if(key==='EEG' && norm(sub(raw,scale(add(X[0],X[2]),.5)))<.2*norm(sub(X[0],X[2])))continue
    const pos=fit.apply(raw)
    if(mri.inside(mri.voxel(pos))) mapped.push({index,name,pos})
  }
  check(mapped.length,'没有有效电极落在 MRI 覆盖范围内，请核对单位。')
  return {...fit,labels,frame,mapped,reference:Y}
}
const json=async file=>{
  check(file.size>0 && file.size<=1024*1024,'标志点 JSON 为空或超过 1 MiB。')
  try{
    const result=JSON.parse((await file.text()).replace(/^\uFEFF/,''))
    if(result && typeof result==='object'&&!Array.isArray(result))return result
  }catch{}
  throw new Error('无法读取标志点 JSON。')
}
const element=(tag,parent,text)=>{
  const node=document.createElement(tag)
  if(text!==undefined)node.textContent=text
  parent.append(node)
  return node
}
const planes=[['轴位',0,1,2,'L','R','A','P'],['冠状位',0,2,1,'L','R','S','I'],['矢状位',1,2,0,'P','A','S','I']]
const resolution=312
export async function mountMRI(root,options) {
  const {image,anat,coords,signal,onPick,points}=options
  const mri=await readMRI(image,signal)
  let fit,why='仅看影像。配准需同一被试的电极表、坐标系和影像 JSON，含鼻根与左右耳前点。'
  if(anat&&coords&&points?.length) {
    try {fit=register(mri,image,anat,coords,await json(anat),await json(coords),options)}
    catch(error){why='仅看影像。'+error.message}
  }
  abort(signal)
  const box=document.createElement('section')
  box.className='mri-local'
  root.replaceChildren(box)
  const {dims,inv,origin,lo,hi,size}=mri
  const mapped=fit?.mapped||[]
  let pos=scale(add(lo,hi),.5),picked,closed=false
  const heading=element('div',box)
  heading.className='mri-heading'
  element('strong',heading,'MRI · '+dims.join(' × '))
  element('span',heading,mri.form+' · RAS · '+size.map(n=>+n.toFixed(2)).join(' × ')+' mm')
  let selector
  if(fit){
    selector=element('select',heading)
    selector.setAttribute('aria-label','定位电极')
    element('option',selector,'定位电极').value=''
    for(const p of mapped)element('option',selector,p.name).value=String(p.index)
    selector.onchange=()=>selector.value===''?locate(pos):pick(Number(selector.value))
  }
  const reset=element('button',heading,'回中心')
  reset.type='button'
  reset.onclick=()=>locate(scale(add(lo,hi),.5))
  const grid=element('div',box)
  grid.className='mri-grid'
  const span=sub(hi,lo)
  const planesUI=planes.map(([name,u,v,w,L,R,T,B])=>{
    const pane=element('div',grid)
    const c=element('canvas',pane),N=resolution
    c.width=c.height=N
    c.setAttribute('aria-label',name+' MRI')
    const ctx=c.getContext('2d')
    const label=element('label',pane)
    const title=element('span',label)
    const slider=element('input',label)
    slider.type='range'
    slider.min=lo[w]
    slider.max=hi[w]
    slider.step=Math.max(.05,1/Math.hypot(...inv.map(row=>row[w])))
    slider.setAttribute('aria-label',name+'切片')
    slider.oninput=()=>{const next=pos.slice();next[w]=+slider.value;locate(next)}
    const step=Math.max(span[u],span[v])/(N-1)
    const start=(lo[u]+hi[u]-(N-1)*step)/2,end=(lo[v]+hi[v]+(N-1)*step)/2
    const x=p=>(p[u]-start)/step+.5,y=p=>(end-p[v])/step+.5
    const screen=(a,b,z)=>{
      const p=[];p[u]=start+a*step;p[v]=end-b*step;p[w]=z;return p
    }
    let current,bitmap,markers=[]
    c.onclick=ev=>{
      if(closed)return
      const b=c.getBoundingClientRect(),i=(ev.clientX-b.left)*N/b.width,j=(ev.clientY-b.top)*N/b.height
      const hit=markers.filter(p=>Math.hypot(x(p.pos)-i,y(p.pos)-j)<10)
      if(hit.length===1){pick(hit[0].index);return}
      const next=screen(i-.5,j-.5,pos[w])
      if(mri.inside(mri.voxel(next)))locate(next,hit.length?'标记重叠，请用列表定位。':'')
    }
    function raster(z){
      const img=ctx.createImageData(N,N)
      const base=screen(0,0,z)
      const col=inv.map(row=>row[u]*step),row=inv.map(r=>-r[v]*step)
      const first=transform(inv,sub(base,origin))
      let k=0
      for(let j=0;j<N;j++){
        const a=first[0]+row[0]*j,b=first[1]+row[1]*j,c=first[2]+row[2]*j
        for(let i=0;i<N;i++){
          const I=Math.round(a+i*col[0]),J=Math.round(b+i*col[1]),K=Math.round(c+i*col[2])
          const g=I>=0 && J>=0 && K>=0 && I<dims[0] && J<dims[1] && K<dims[2]?mri.gray(I+dims[0]*(J+dims[1]*K)):0
          img.data[k++]=g;img.data[k++]=g;img.data[k++]=g;img.data[k++]=255
        }
      }
      return img
    }
    return ()=>{
      const z=pos[w]
      title.textContent=name+' '+z.toFixed(1)
      slider.value=z
      if(current!==z){bitmap=raster(z);current=z}
      ctx.putImageData(bitmap,0,0)
      const X=x(pos),Y=y(pos)
      ctx.strokeStyle='white';ctx.lineWidth=1.5
      ctx.beginPath()
      for(const [a,b,d,e] of [[X,0,X,Y-8],[X,Y+8,X,N],[0,Y,X-8,Y],[X+8,Y,N,Y]]){
        ctx.moveTo(a,b);ctx.lineTo(d,e)
      }
      ctx.stroke()
      markers=mapped.filter(p=>Math.abs(p.pos[w]-z)<=+slider.step/2)
      for(const p of markers){
        ctx.beginPath();ctx.arc(x(p.pos),y(p.pos),p===picked?9:6,0,Math.PI*2)
        ctx.lineWidth=6;ctx.strokeStyle='black';ctx.stroke()
        ctx.lineWidth=3;ctx.strokeStyle='white';ctx.stroke()
        if(p===picked){ctx.fillStyle='white';ctx.fill()}
      }
      ctx.fillStyle='white';ctx.font='bold 21px sans-serif';ctx.textAlign='center'
      for(const [text,i,j] of [[L,14,N/2],[R,N-14,N/2],[T,N/2,23],[B,N/2,N-7]])ctx.fillText(text,i,j)
    }
  })
  const readout=element('div',box)
  readout.className='mri-location'
  const extra=element('div',box)
  if(fit){
    element('small',box,'头皮电极可在脑外。拟合残差仅描述标志点的一致性，电极定位精度未知。')
    const details=element('details',box)
    element('summary',details,'标志点刚体配准 · '+mapped.length+'/'+points.length+' 个可定位 · 标志点残差 '+(fit.rms<.001?'< 0.001':fit.rms.toFixed(3))+' mm')
    element('p',details,fit.frame+' → MRI RAS。鼻根处夹角 '+fit.angles.map(a=>a.toFixed(1)+'°').join(' / ')+'。点击下方标志可核对位置和各点残差。')
    for(const [j,label] of fit.labels.entries()){
      const b=element('button',details,label+' '+(fit.errors[j]<.001?'< 0.001':fit.errors[j].toFixed(3))+' mm')
      b.type='button';b.onclick=()=>locate(fit.reference[j])
    }
    element('p',details,'本预览检查标志点间距、方向与残差（均方根 ≤ 5 mm，单点 ≤ 8 mm）。三点无法独立排除镜像或标注错误，请核对方向。仅供研究。')
  }else element('div',box,why)
  element('small',box,'点切片移动十字，拖动滑块换层。'+(fit?'点本层圆圈或用列表定位电极。':'')+'体素从 0 计。')
  function render(note=''){
    if(closed)return
    if(selector)selector.value=picked?String(picked.index):''
    for(const draw of planesUI)draw()
    readout.textContent=(picked?picked.name+' · ':'')+'体素 '+fmt(mri.voxel(pos))+' · RAS '+fmt(pos)+' mm'
    extra.textContent=note || (mri.inside(mri.voxel(pos))?'':'十字超出原图范围，请移动十字或回中心。')
  }
  function locate(p,note=''){picked=undefined;pos=p;render(note)}
  function select(index){
    if(closed||!fit)return
    picked=mapped.find(p=>p.index===index)
    if(picked)pos=picked.pos
    render(picked?'':'该通道坐标缺失、位置异常或超出视野，十字保留在原位。')
  }
  function pick(index){if(!closed){select(index);if(picked)onPick?.(index)}}
  function dispose(){
    if(closed)return
    closed=true
    signal?.removeEventListener('abort',dispose)
    box.remove()
    planesUI.length=0
  }
  signal?.addEventListener('abort',dispose,{once:true})
  render()
  return {select,dispose}
}
