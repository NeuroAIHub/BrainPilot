import {Buffer} from 'node:buffer'
import {crc32,deflateSync} from 'node:zlib'
import type {TaskRow,TaskMode,TaskInput} from './contract.js'

// Normalized stroke coordinates. Keep export independent of platform fonts and display scaling.
const glyph:Record<string,string>={
  A:'093069 1656',B:'09004061534304 044465685909',C:'611001081969',D:'09003061573909',
  E:'60000969 0454',F:'090060 0454',G:'611001081958655535',H:'0009 6069 0464',I:'1050 3039 1959',
  J:'2060674908',K:'0009 600469',L:'000969',M:'0900356069',N:'09006960',O:'105061685919080110',
  P:'09005061534404',Q:'105061675919080110 4669',R:'09005061534404 3469',S:'61100103245568691908',
  T:'0060 3039',U:'000819495860',V:'003960',W:'0019355960',X:'0069 6009',Y:'003560 3539',Z:'00600969',
  a:'14536569 65150508194967',b:'0009 0513436468491907',c:'6443130408194968',d:'6069 6543130408194967',
  e:'06666453130408194968',f:'60111219 0454',g:'636a5b1b 6543130407184866',h:'0009 0513536469',
  i:'3130 3339',j:'4140 434a3b1b',k:'0009 630759',l:'202839',m:'0903 0413233439 3443536469',
  n:'0903 0513536469',o:'135364685919080413',p:'030b 0513536467581806',q:'636b 6553130407184866',
  r:'0309 062353',s:'64130406165668591908',t:'21283949 0343',u:'030819496769 6369',v:'033963',
  w:'0319355963',x:'0369 6309',y:'033963 393b1b',z:'03630969',
  '0':'105061685919080110','1':'123039 0959','2':'0210506163350969','3':'015061634435 356668591908',
  '4':'5960500666','5':'60000424446468591908','6':'6010010819596865542406','7':'006029',
  '8':'441403011050616344 1405081959686544','9':'09686110500103144463',
  '-':'1555','+':'1555 3238','_':'0969','.':'3839','/':'0960','(':'50222849',')':'10424829',
}
function chunk(type:string,payload:Buffer) {
  const b=Buffer.alloc(12+payload.length)
  b.writeUInt32BE(payload.length);b.write(type,4,4,'ascii');payload.copy(b,8)
  b.writeUInt32BE(crc32(b.subarray(4,b.length-4)),b.length-4)
  return b
}
export function plot(rows:TaskRow[],inputHash:string,mode:TaskMode,source:TaskInput['source']='user'):Buffer {
  const ink=0x172841,muted=0x425777,grid=0xd5dfed,before=0x3d60bc,after=0x087e72
  const label=Math.max(184,...rows.map(r=>Math.max(r.id.length*16,r.group.length*14)+36))
  const width=1480+Math.max(0,label-220),height=232+rows.length*74
  const stride=width*3+1,pixels=Buffer.alloc(stride*height,255)
  for(let y=0;y<height;y++)pixels[y*stride]=0
  function dot(x:number,y:number,color:number,opacity:number){
    if(opacity<=0 || x<0 || x>=width || y<0 || y>=height)return
    const i=1+x*3+y*stride
    const a=Math.min(1,opacity)
    for(let c=0;c<3;c++) pixels[i+c]=Math.round(pixels[i+c]!*(1-a)+((color>>(16-c*8))&255)*a)
  }
  function line(x:number,y:number,u:number,v:number,size:number,col:number) {
    const dx=u-x,dy=v-y,r=size/2,len=dx*dx+dy*dy
    for(let j=Math.floor(Math.min(y,v)-r);j<=Math.max(y,v)+r+1;j++)
      for(let i=Math.floor(Math.min(x,u)-r);i<=Math.max(x,u)+r+1;i++){
        const t=len?Math.max(0,Math.min(1,((i-x)*dx+(j-y)*dy)/len)):0
        dot(i,j,col,r+.5-Math.hypot(x+t*dx-i,y+t*dy-j))
      }
  }
  function text(s:string,x:number,y:number,h:number,c=ink,anchor:'start'|'middle'|'end'='start') {
    const f=h/9
    const advance=f*9
    x-=advance*s.length*(anchor==='middle'?.5:anchor==='end'?1:0)
    for(const ch of s){
      for(const path of (glyph[ch]??'').split(' ')){
        const a=(p:number)=>x+parseInt(path[p]!,12)*f
        const b=(p:number)=>y+parseInt(path[p]!,12)*f
        for(let i=2;i<path.length;i+=2)line(a(i-2),b(i-1),a(i),b(i+1),f*1.32,c)
      }
      x+=advance
    }
  }
  const values=rows.flatMap(r=>[r.baseline,r.followup]).filter((v):v is number=>v!==null)
  const low=Math.min(...values),high=Math.max(...values)
  const x0=label+106,x1=width-310
  const position=(n:number)=>x0+(x1-x0)*(high===low?.5:(n-low)/(high-low))
  const origin=source==='demo'?'SYNTHETIC EXAMPLE':source==='adapted'?'ADAPTED EXAMPLE':'USER SUPPLIED'
  text('PAIRED OBSERVATIONS',32,25,33)
  text((mode==='local'?'LOCAL DEMO / ':'AGENT / ')+origin,width-31,32,19,muted,'end')
  function circle(x:number,y:number){line(x,y,x,y,24,before);line(x,y,x,y,13,0xffffff)}
  function square(x:number,y:number){for(let i=-9;i<=9;i++)for(let j=-9;j<=9;j++)dot(Math.round(x)+i,y+j,after,1)}
  circle(44,98);text('BASELINE',72,88,19,before)
  square(314,98);text('FOLLOW-UP',341,88,19,after)
  text('DESCRIPTIVE ONLY',width-31,88,17,muted,'end')
  const count=high===low?0:Number.isInteger(high-low)&&high-low<=6?high-low:
    Math.max(1,Math.min(5,Math.floor((high-low)*10000+.00001)))
  const ticks=Array.from({length:count+1},(_,i)=>String(Number((low+(high-low)*i/(count||1)).toFixed(4))))
  const tickSize=Math.min(18,Math.floor((x1-x0)/(count||1)/Math.max(...ticks.map(t=>t.length))*.92))
  for(const label of ticks){
    const x=position(Number(label))
    line(x,184,x,height-52,1.5,grid)
    text(label,x,147,tickSize,muted,'middle')
  }
  text('ID / GROUP',30,147,15,muted)
  text('CHANGE',width-32,147,18,muted,'end')
  rows.forEach((r,i)=>{
    const y=219+i*74
    line(29,y-37,width-31,y-37,1.5,grid)
    text(r.id,31,y-22,16)
    text(r.group,31,y+6,14,muted)
    const a=r.baseline,b=r.followup
    const x=a===null?null:position(a),z=b===null?null:position(b)
    if(x!==null && z!==null)line(x,y,z,y,4,muted)
    if(x!==null)circle(x,x===z?y-12:y)
    if(z!==null)square(z,x===z?y+12:y)
    if(a===null||b===null){
      text(a===null&&b===null?'BOTH MISSING':a===null?'NO BASELINE':'NO FOLLOW-UP',width-32,y-9,17,muted,'end')
      return
    }
    const d=(Math.round(b*1e4)-Math.round(a*1e4))/1e4
    const change=d===0?'0 (TIE)':(d>0?'+':'')+d
    text(change,width-32,y-11,Math.min(23,Math.floor(240/change.length)),d===0?muted:ink,'end')
  })
  text('INCOMPLETE PAIRS EXCLUDED FROM MEANS',30,height-32,14,muted)
  const header=Buffer.alloc(13)
  header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('tEXt',Buffer.from('Input-SHA256\0'+inputHash)),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))])
}
