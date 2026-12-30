import type {ViewerSnapshot} from './controller.js'

function number(n:number):string {return Number.isFinite(n)?String(n):'—'}
export function viewText(item:ViewerSnapshot, zh:boolean):string|undefined {
  const {dataset:d,view:v}=item
  if (!d||!v||item.error||item.loading)return
  const t=(a:string,b:string)=>zh?a:b
  const source=item.demo?t('合成演示','Synthetic sample'):t('工作区预览','Workspace preview')
  if(d.kind==='volume'&&'frames' in v){
    const {x,y,z,volume}=v.cursor
    const [nx,ny,nz,nt=1]=d.metadata.dimensions
    const s=v.timeSeries
    return [
      source+' · NIfTI-1 · '+[nx,ny,nz,nt].join(' × '),
      t('体素（从 0 起）','Voxel (zero-based)')+' · X '+x+' · Y '+y+' · Z '+z+' · T '+volume,
      t('缩放后体素值','Scaled voxel value')+' '+number(v.cursorValue)+' · '+t('单位未核实','Units unverified'),
      t('所示时间序列范围','Displayed series range')+' '+number(s.min)+' … '+number(s.max)+' · '+s.values.length+' / '+nt+t(' 帧',' frames'),
      t('按数据轴显示，未应用 qform / sform 解剖重定向。','Data axes only. No qform/sform anatomical reorientation.'),
    ].join('\n')
  }
  if(d.kind==='signals'&&'traces' in v){
    const nwb=d.metadata.format==='nwb'
    const unit=(s:string)=>/^(?:uV|µV|μV|mV|nV|V|pT|fT|spikes\/bin)$/u.test(s)?s:t('单位未核实','Units unverified')
    return [
      source+' · '+d.metadata.format.toUpperCase()+' · '+d.metadata.sampleRate+' Hz',
      t('采样窗','Sample window')+' ['+v.startSample+', '+(v.startSample+v.windowSamples)+') · ['+v.timeStart.toFixed(3)+', '+v.timeEnd.toFixed(3)+') s',
      nwb?t('仅 Units 放电计数分箱，时间止于最后的放电箱。','Units only. Spike bins through the last spike bin.'):
        t('所示轨迹的取样范围，非全程极值。','Ranges of displayed traces, not whole-record extrema.'),
      ...v.traces.map(r=>t('序号 ','Index ')+(r.channel+1)+' · '+number(r.min)+' … '+number(r.max)+' '+unit(r.unit)),
    ].join('\n')
  }
}
