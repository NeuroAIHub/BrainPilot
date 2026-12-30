import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { translate } from './research.js'
import type { NeuroWorkspaceEntry, SignalInteractiveDataset, SignalPreviewView, WireImage2DFrame, VoxelCursor, WireInteractivePreviewView } from '../core/types.js'
import type { NeuroViewerController } from './controller.js'

export const workbenchCss = `
.np-shell{position:fixed;inset:8px;z-index:80;pointer-events:auto;display:grid;grid-template-rows:52px minmax(0,1fr) 104px;background:#151719;color:#eef0f1;border:1px solid #3a3e42;box-shadow:0 22px 70px #000b;font:14px/1.35 ui-sans-serif,system-ui,-apple-system,sans-serif;overflow:hidden}
.np-shell *{box-sizing:border-box}.np-shell button,.np-shell input{font:inherit}.np-top{display:grid;grid-template-columns:210px minmax(0,1fr) auto;align-items:center;gap:16px;padding:0 14px;background:#111315;border-bottom:1px solid #383d41}.np-brand{font-weight:680;letter-spacing:-.02em}.np-brand small{display:block;color:#42d3c8;font:10px ui-monospace,SFMono-Regular,monospace;letter-spacing:.09em}.np-path{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#9ba2a6;font:12px ui-monospace,SFMono-Regular,monospace}.np-actions{display:flex;gap:7px}.np-button{border:1px solid #454a4e;background:#22262a;color:#eef0f1;padding:7px 11px;cursor:pointer}.np-button:hover{background:#2b3034}.np-button-primary{background:#eef0f1;color:#151719;border-color:#eef0f1}.np-button-danger{color:#e1a39e}.np-main{min-height:0;display:grid;grid-template-columns:minmax(620px,1fr) 280px;overflow:hidden}.np-mpr{min-height:0;padding:8px;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:minmax(0,1fr) minmax(0,1fr);gap:7px;background:#0d0f10}.np-plane{position:relative;min-width:0;min-height:0;display:grid;place-items:center;background:#030404;border:1px solid #2f3437;overflow:hidden;cursor:crosshair}.np-plane canvas{display:block;max-width:100%;max-height:100%;width:100%;height:100%;object-fit:contain;image-rendering:pixelated}.np-plane-label{position:absolute;top:7px;left:9px;color:#42d3c8;font:11px ui-monospace,SFMono-Regular,monospace;letter-spacing:.07em;text-transform:uppercase;background:#0009;padding:2px 4px}.np-plane-meta{position:absolute;right:7px;bottom:6px;color:#c9cdcf;background:#000a;padding:2px 5px;font:10px ui-monospace,SFMono-Regular,monospace}.np-cross-v,.np-cross-h{position:absolute;background:#42d3c8;opacity:.84;pointer-events:none}.np-cross-v{width:1px;top:0;bottom:0}.np-cross-h{height:1px;left:0;right:0}.np-cross-dot{position:absolute;width:7px;height:7px;margin:-3px 0 0 -3px;border:1px solid #42d3c8;border-radius:50%;background:#111b;pointer-events:none}.np-analysis{min-height:0;background:#171a1c;padding:14px;display:grid;grid-template-rows:auto minmax(0,1fr) auto;gap:10px;overflow:hidden}.np-analysis h2{font-size:15px;margin:0}.np-analysis p{margin:3px 0 0;color:#9ba2a6;font-size:12px}.np-plot{min-height:0;border:1px solid #34393c;background:repeating-linear-gradient(0deg,transparent 0 31px,#23272a 32px),repeating-linear-gradient(90deg,transparent 0 47px,#23272a 48px);padding:8px}.np-plot svg{width:100%;height:100%;overflow:visible}.np-trace{fill:none;stroke:#42d3c8;stroke-width:1.6}.np-time-cursor{stroke:#f2b84b;stroke-width:1}.np-readout{display:grid;grid-template-columns:1fr auto;gap:6px;color:#9ba2a6;font-size:12px}.np-readout b{color:#eef0f1;font:11px ui-monospace,SFMono-Regular,monospace;font-weight:500}.np-side{min-height:0;overflow:auto;padding:16px 15px;background:#1c1f22;border-left:1px solid #383d41}.np-section{padding-bottom:15px;margin-bottom:15px;border-bottom:1px solid #383d41}.np-section-title{margin-bottom:12px;color:#9ba2a6;font:10px ui-monospace,SFMono-Regular,monospace;text-transform:uppercase;letter-spacing:.11em}.np-control{margin-bottom:13px}.np-control label{display:flex;justify-content:space-between;margin-bottom:5px}.np-control output{color:#42d3c8;font:11px ui-monospace,SFMono-Regular,monospace}.np-control input{width:100%;accent-color:#42d3c8}.np-kv{display:grid;grid-template-columns:1fr auto;gap:8px;color:#9ba2a6;font-size:12px}.np-kv b{color:#eef0f1;font:11px ui-monospace,SFMono-Regular,monospace;font-weight:500}.np-warning{color:#d1ad6f;border-left:2px solid #f2b84b;padding-left:9px;font-size:11px}.np-timebar{display:grid;grid-template-columns:138px minmax(0,1fr) 210px;align-items:center;gap:18px;padding:12px 16px;background:#111315;border-top:1px solid #383d41}.np-transport{display:flex;gap:7px}.np-transport button{width:34px;height:34px;padding:0;border:1px solid #454a4e;background:#22262a;color:#eef0f1;cursor:pointer}.np-transport .np-play{background:#f2b84b;color:#161719;border-color:#f2b84b}.np-time label{display:flex;justify-content:space-between;margin-bottom:5px;color:#9ba2a6;font:11px ui-monospace,SFMono-Regular,monospace}.np-time output{color:#f2b84b}.np-time input{width:100%;accent-color:#f2b84b}.np-time-value{text-align:right;color:#9ba2a6;font-size:11px}.np-time-value strong{display:block;color:#f2b84b;font:18px ui-monospace,SFMono-Regular,monospace}.np-loading{position:absolute;top:64px;right:18px;z-index:3;background:#111d;border:1px solid #3d4245;padding:6px 9px;color:#9ba2a6;font-size:12px}.np-dialog-backdrop{position:fixed;inset:0;z-index:90;display:grid;place-items:center;background:#080909d9;pointer-events:auto}.np-dialog{width:min(540px,calc(100vw - 40px));background:#1c1f22;border:1px solid #484d51;padding:24px;color:#eef0f1}.np-dialog h2{margin:0 0 7px;font-size:20px}.np-dialog p{margin:0 0 18px;color:#a4aaad}.np-dialog input{width:100%;padding:10px 11px;background:#111315;border:1px solid #4a5054;color:#eef0f1;font:13px ui-monospace,SFMono-Regular,monospace}.np-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}.np-error{margin-top:12px;color:#e4aaa5;font-size:12px}.np-trigger{display:flex;align-items:center;justify-content:center;gap:8px;min-width:40px;height:40px;padding:0 11px;border:0;background:transparent;color:var(--ds-text-secondary,#aaa);cursor:pointer}.np-trigger:hover{color:var(--ds-text-primary,#fff);background:var(--ds-bg-hover,#ffffff0c)}.np-trigger-mark{font:16px ui-monospace,SFMono-Regular,monospace;color:#42d3c8}.np-tool-open{margin-top:8px;border:1px solid currentColor;background:transparent;color:var(--ds-text-secondary,#888);padding:5px 9px;cursor:pointer}.np-tool-open:hover{color:var(--ds-text-primary,#eee)}
.np-picker{width:min(820px,calc(100vw - 40px));height:min(620px,calc(100vh - 56px));padding:0;display:grid;grid-template-rows:auto minmax(0,1fr) auto}.np-picker-head{padding:20px 22px 14px;border-bottom:1px solid #383d41}.np-picker-title{display:flex;align-items:start;justify-content:space-between;gap:16px}.np-picker h2{margin:0 0 4px}.np-picker-sub{color:#9ba2a6;font-size:12px}.np-picker-path{margin-top:12px;padding:8px 10px;background:#111315;border:1px solid #34393c;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#c7ccce;font:12px ui-monospace,SFMono-Regular,monospace}.np-picker-body{min-height:0;overflow:auto;padding:10px 12px;background:#151719}.np-picker-row{width:100%;min-height:46px;display:grid;grid-template-columns:28px minmax(0,1fr) auto;align-items:center;gap:9px;padding:7px 10px;border:1px solid transparent;background:transparent;color:#eef0f1;text-align:left;cursor:pointer}.np-picker-row:hover{background:#202427}.np-picker-row-selected{background:#24302f;border-color:#42d3c8}.np-picker-mark{color:#42d3c8;font:14px ui-monospace,SFMono-Regular,monospace}.np-picker-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.np-picker-detail{display:block;color:#858d91;font:10px ui-monospace,SFMono-Regular,monospace;overflow:hidden;text-overflow:ellipsis}.np-picker-size{color:#858d91;font:11px ui-monospace,SFMono-Regular,monospace}.np-picker-empty{height:100%;min-height:220px;display:grid;place-items:center;text-align:center;color:#9ba2a6}.np-picker-empty strong{display:block;color:#eef0f1;margin-bottom:5px}.np-picker-foot{padding:12px 16px;border-top:1px solid #383d41;background:#1c1f22}.np-picker-foot-main{display:flex;align-items:center;justify-content:space-between;gap:12px}.np-picker-foot-actions{display:flex;gap:8px}.np-advanced{margin-top:12px;padding-top:12px;border-top:1px solid #34393c;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px}.np-advanced input{width:100%;padding:8px 10px;background:#111315;border:1px solid #4a5054;color:#eef0f1;font:12px ui-monospace,SFMono-Regular,monospace}.np-link-button{border:0;background:transparent;color:#9ba2a6;padding:6px 0;cursor:pointer;text-decoration:underline;text-underline-offset:3px}.np-link-button:hover{color:#eef0f1}.np-workspaces{display:grid;gap:7px}.np-workspace-row{grid-template-columns:28px minmax(0,1fr)}
.np-picker-anchor{position:fixed;z-index:90;left:292px;top:72px;pointer-events:none}.np-picker-anchor .np-picker{pointer-events:auto}.np-picker{width:min(590px,calc(100vw - 320px));height:min(560px,calc(100vh - 100px));padding:0;box-shadow:0 18px 48px #0008}.np-picker-body{padding:8px}.np-tree-row{min-height:38px;padding-top:4px;padding-bottom:4px}.np-tree-chevron{width:18px;height:24px;border:0;background:transparent;color:#9ba2a6;padding:0;cursor:pointer}.np-tree-chevron:hover{color:#eef0f1}.np-tree-root{border-bottom:1px solid #303538;margin-bottom:4px}.np-tree-loading{color:#9ba2a6;padding:7px 10px;font-size:12px}.np-logo{width:20px;height:20px;display:block;color:#42d3c8;flex:none}.np-brand{display:flex;align-items:center;gap:9px}.np-brand-copy{min-width:0}.np-trigger{box-sizing:border-box;border:1px solid transparent;border-radius:10px;font-weight:500}.np-trigger-wide{position:relative;min-width:0;width:100%;height:38px;justify-content:flex-start;padding:8px 16px;gap:0;font-size:14px;line-height:22px}.np-trigger-wide .np-logo{position:absolute;left:calc(var(--np-native-icon-x,50%) - 8px);width:14px;height:14px}.np-trigger-wide span{position:absolute;left:calc(var(--np-native-icon-x,50%) + 12px);top:8px;margin:0}.np-trigger-compact{min-width:36px;width:36px;height:36px;justify-content:center;padding:0;gap:0}.np-trigger-compact .np-logo{width:18px;height:18px}.np-trigger:hover{border-color:var(--dsw-alias-border-l2,#ffffff18)}[data-neuro-previewer-top-entry]{flex:none;margin:0 2px 8px}[data-neuro-previewer-top-entry]:has(.np-trigger-compact){width:36px;align-self:flex-start;margin:0 0 12px}[data-neuro-previewer-top-entry] .np-trigger{color:var(--dsw-alias-label-primary,var(--ds-text-primary,#eee))}[data-neuro-previewer-top-entry] .np-trigger:hover{background:var(--dsw-alias-interactive-bg-hover,#ffffff0c)}
.np-signal-main{min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 280px}.np-signal-stack{min-height:0;overflow:hidden;padding:10px;background:#090b0d;display:grid;gap:5px}.np-signal-row{min-height:0;position:relative;border:1px solid #282d31;background:#030404}.np-signal-row svg{display:block;width:100%;height:100%}.np-signal-line{fill:none;stroke:#5d8ff0;stroke-width:1;vector-effect:non-scaling-stroke}.np-signal-zero{stroke:#ffffff20;stroke-width:1;vector-effect:non-scaling-stroke}.np-signal-label{position:absolute;left:7px;top:5px;z-index:1;color:#8fb2ff;background:#000b;padding:2px 5px;font:10px ui-monospace,SFMono-Regular,monospace}.np-signal-range{position:absolute;right:7px;top:5px;color:#9ba2a6;background:#000b;padding:2px 5px;font:9px ui-monospace,SFMono-Regular,monospace}.np-signal-controls{display:grid;gap:14px}.np-signal-controls select{width:100%;padding:7px;background:var(--dsw-specific-input-major,#fff);color:var(--dsw-alias-label-primary,#0f1115);border:1px solid var(--dsw-alias-border-l2,#0000001a);border-radius:8px}
.np-shell,.np-dialog{font-family:var(--dsw-font-family,ui-sans-serif,system-ui,sans-serif);color:var(--dsw-alias-label-primary,#0f1115)}.np-shell{background:var(--dsw-alias-bg-layer-1,#fff);border-color:var(--dsw-alias-border-l2,#0000001a);box-shadow:var(--dsw-shadow-lv3,0 12px 32px #0002)}.np-top,.np-timebar{background:var(--dsw-specific-sidebar-fill,#f9fafb);border-color:var(--dsw-alias-border-l2,#0000001a)}.np-brand small,.np-logo,.np-plane-label,.np-control output{color:var(--dsw-alias-state-business-primary,#4176e6)}.np-path,.np-analysis p,.np-readout,.np-kv,.np-time label,.np-time-value,.np-picker-sub,.np-picker-size,.np-picker-detail,.np-tree-loading,.np-tree-chevron,.np-section-title{color:var(--dsw-alias-label-secondary,#61666b)}.np-readout b,.np-kv b{color:var(--dsw-alias-label-primary,#0f1115)}.np-button{background:var(--dsw-alias-button-elevated-fill,#fff);color:var(--dsw-alias-label-primary,#0f1115);border-color:var(--dsw-alias-border-l2,#0000001a);border-radius:8px}.np-button:hover{background:var(--dsw-alias-button-floating-hover,#f1f3f5)}.np-button-primary{background:var(--dsw-alias-button-primary-fill,#0f1115);color:var(--dsw-alias-label-primary-inverted,#fff);border-color:transparent}.np-button-primary:hover{background:var(--dsw-alias-button-primary-hover,#43454a)}.np-button-danger,.np-error{color:var(--dsw-alias-state-error-primary,#ec1313)}.np-main{background:var(--dsw-alias-bg-layer-1,#fff)}.np-analysis{background:var(--dsw-alias-bg-layer-1,#fff)}.np-side{background:var(--dsw-alias-bg-module-platform,#f5f6f7);border-color:var(--dsw-alias-border-l2,#0000001a)}.np-section,.np-plot{border-color:var(--dsw-alias-border-l2,#0000001a)}.np-plot{background-color:var(--dsw-alias-markdown-code-block,#f9fafb)}.np-trace,.np-cross-v,.np-cross-h{stroke:var(--dsw-alias-state-business-primary,#4176e6);background:var(--dsw-alias-state-business-primary,#4176e6)}.np-cross-dot{border-color:var(--dsw-alias-state-business-primary,#4176e6)}.np-time-cursor{stroke:var(--dsw-alias-state-business-primary,#4176e6)}.np-time output,.np-time-value strong{color:var(--dsw-alias-state-business-primary,#4176e6)}.np-time input,.np-control input{accent-color:var(--dsw-alias-state-business-primary,#4176e6)}.np-transport button{background:var(--dsw-alias-button-elevated-fill,#fff);color:var(--dsw-alias-label-primary,#0f1115);border-color:var(--dsw-alias-border-l2,#0000001a);border-radius:8px}.np-transport .np-play{background:var(--dsw-alias-button-info-fill,#4176e6);color:var(--dsw-alias-label-primary-inverted,#fff);border-color:transparent}.np-warning{color:var(--dsw-alias-state-warn-label,#dd8629);border-color:var(--dsw-alias-state-warn-primary,#f59e0b)}.np-loading{background:var(--dsw-alias-bg-layer-2,#fff);color:var(--dsw-alias-label-secondary,#61666b);border-color:var(--dsw-alias-border-l2,#0000001a);box-shadow:var(--dsw-shadow-lv1,0 2px 4px #0001)}.np-dialog{background:var(--dsw-alias-bg-layer-2,#fff);border-color:var(--dsw-alias-border-l2,#0000001a);border-radius:12px;box-shadow:var(--dsw-shadow-lv3,0 12px 32px #0002)}.np-picker{box-shadow:var(--dsw-shadow-lv3,0 12px 32px #0002)}.np-picker-head,.np-picker-foot{background:var(--dsw-alias-bg-layer-2,#fff);border-color:var(--dsw-alias-border-l2,#0000001a)}.np-picker-body{background:var(--dsw-alias-bg-module-platform,#f5f6f7)}.np-picker-path,.np-advanced input{background:var(--dsw-specific-input-major,#fff);color:var(--dsw-alias-label-primary,#0f1115);border-color:var(--dsw-alias-border-l2,#0000001a);border-radius:8px}.np-picker-row{color:var(--dsw-alias-label-primary,#0f1115);border-radius:8px}.np-picker-row:hover{background:var(--dsw-alias-interactive-bg-hover,#2631480f)}.np-picker-row-selected{background:var(--dsw-specific-sidebar-nav-item-active-accent,#e4edfd);border-color:var(--dsw-alias-state-business-primary,#4176e6)}.np-picker-mark{color:var(--dsw-alias-state-business-primary,#4176e6)}.np-tree-root{border-color:var(--dsw-alias-border-l2,#0000001a)}.np-link-button{color:var(--dsw-alias-label-secondary,#61666b)}.np-link-button:hover,.np-tree-chevron:hover{color:var(--dsw-alias-label-primary,#0f1115)}
@media(max-width:980px){.np-shell{inset:0}.np-main{grid-template-columns:1fr}.np-side{display:none}.np-timebar{grid-template-columns:120px 1fr}.np-time-value{display:none}.np-picker-anchor{left:66px;right:10px;top:58px}.np-picker{width:100%;height:min(520px,calc(100vh - 72px))}}
`

function drawFrame(canvas: HTMLCanvasElement, frame: WireImage2DFrame): void {
  const context = canvas.getContext('2d')
  if (context === null) return
  const binary = atob(frame.pixelsBase64)
  canvas.width = frame.width
  canvas.height = frame.height
  const image = context.createImageData(frame.width, frame.height)
  for (let index = 0; index < binary.length; index += 1) {
    const value = binary.charCodeAt(index)
    const offset = index * 4
    image.data[offset] = value
    image.data[offset + 1] = value
    image.data[offset + 2] = value
    image.data[offset + 3] = 255
  }
  context.putImageData(image, 0, 0)
}

type Axis = 'axial' | 'coronal' | 'sagittal'

function planePosition(axis: Axis, cursor: VoxelCursor, dimensions: readonly number[]) {
  const [x = 1, y = 1, z = 1] = dimensions
  if (axis === 'axial') return { left: cursor.x / Math.max(1, x - 1), top: cursor.y / Math.max(1, y - 1) }
  if (axis === 'coronal') return { left: cursor.x / Math.max(1, x - 1), top: cursor.z / Math.max(1, z - 1) }
  return { left: cursor.y / Math.max(1, y - 1), top: cursor.z / Math.max(1, z - 1) }
}

function Plane({ axis, frame, cursor, dimensions, onPick, zoom, next, zh }: {
  readonly zoom:number
  readonly zh:boolean
  readonly next:(delta:number)=>void
  readonly axis: Axis
  readonly frame: WireImage2DFrame
  readonly cursor: VoxelCursor
  readonly dimensions: readonly number[]
  readonly onPick: (axis: Axis, left: number, top: number) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (canvas.current !== null) drawFrame(canvas.current, frame)
  }, [frame])
  const position = planePosition(axis, cursor, dimensions)
  const index = axis === 'axial' ? cursor.z : axis === 'coronal' ? cursor.y : cursor.x
  return (
    <div className="np-plane" tabIndex={0} role="group" aria-label={axis} onKeyDownCapture={e=>{
      if (e.altKey || e.metaKey || e.ctrlKey) return
      if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();next(e.key==='ArrowUp'?1:-1)}
    }}>
    <div className="np-frame" style={{aspectRatio:frame.width+'/'+frame.height,width:'min(100%, '+(100*frame.width/frame.height)+'cqh)',transform:'scale('+zoom+')',transformOrigin:position.left*100+'% '+position.top*100+'%'}} onPointerDown={event => {
      const bounds = event.currentTarget.getBoundingClientRect()
      onPick(axis,
        Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
        Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
      )
    }}>
      <canvas ref={canvas} aria-label={`${axis} slice ${index}`} />

      <span className="np-cross-v" style={{ left: `${position.left * 100}%` }} />
      <span className="np-cross-h" style={{ top: `${position.top * 100}%` }} />
      <span className="np-cross-dot" style={{ left: `${position.left * 100}%`, top: `${position.top * 100}%` }} />
    </div>
      <span className="np-plane-label">{zh?{axial:'轴向',coronal:'冠状',sagittal:'矢状'}[axis]:axis} · {index}</span>
      <span className="np-plane-meta">{frame.width} × {frame.height}</span>
    </div>
  )
}

function seriesPoints(view: WireInteractivePreviewView): string {
  const { indices, values, min, max } = view.timeSeries
  const range = max > min ? max - min : 1
  const lastIndex = Math.max(1, indices.at(-1) ?? 1)
  return values.map((value, index) => {
    const x = ((indices[index] ?? 0) / lastIndex) * 1000
    const y = 92 - ((value - min) / range) * 82
    return `${x.toFixed(2)},${y.toFixed(2)}`
  }).join(' ')
}

function TimeSeries({ view }: { readonly view: WireInteractivePreviewView }) {
  const last = Math.max(1, view.timeSeries.indices.at(-1) ?? 1)
  const cursorX = view.cursor.volume / last * 1000
  return (
    <div className="np-plot">
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-label="Selected voxel time series">
        <polyline className="np-trace" points={seriesPoints(view)} />
        <line className="np-time-cursor" x1={cursorX} x2={cursorX} y1="0" y2="100" />
      </svg>
    </div>
  )
}

function signalPoints(trace: SignalPreviewView['traces'][number]): string {
  const range = trace.max > trace.min ? trace.max - trace.min : 1
  const last = Math.max(1, trace.samples.length - 1)
  return trace.samples.map((value, index) => `${(index / last * 1000).toFixed(2)},${(92 - (value - trace.min) / range * 84).toFixed(2)}`).join(' ')
}

function SignalWorkbench({ controller, dataset, view, loading, zh }: {
  readonly zh: boolean
  readonly controller: NeuroViewerController
  readonly dataset: SignalInteractiveDataset
  readonly view: SignalPreviewView
  readonly loading: boolean
}) {
  const t=translate(zh)
  const [startSample, setStartSample] = useState(view.startSample)
  const [windowSamples, setWindowSamples] = useState(view.windowSamples)
  const [channelStart, setChannelStart] = useState(view.traces[0]?.channel ?? 0)
  const [showPicker, setShowPicker] = useState(false)
  const visibleChannels = Math.min(8, dataset.metadata.channelCount)
  const maxStart = Math.max(0, dataset.metadata.sampleCount - windowSamples)
  useEffect(() => {
    setStartSample(view.startSample)
    setWindowSamples(view.windowSamples)
    setChannelStart(view.traces[0]?.channel ?? 0)
  }, [dataset.datasetId])
  useEffect(() => {
    if(showPicker || startSample===view.startSample && windowSamples===view.windowSamples && channelStart===(view.traces[0]?.channel??0))return
    const timeout = window.setTimeout(() => void controller.view({
      startSample: Math.min(startSample, maxStart), windowSamples,
      channelStart, channelCount: visibleChannels,
    }), 80)
    return () => window.clearTimeout(timeout)
  }, [showPicker, channelStart, controller, dataset.datasetId, maxStart, startSample, visibleChannels, windowSamples])
  const seconds = windowSamples / dataset.metadata.sampleRate
  const windowChoices = [1, 5, 10, 30, 60].map(value => Math.min(dataset.metadata.sampleCount, Math.max(1, Math.round(value * dataset.metadata.sampleRate)))).filter((value, index, all) => all.indexOf(value) === index)
  return <>

    <section className="np-shell" aria-label="BrainPilot Lab signal viewer">
      <header className="np-top">
        <strong>{dataset.metadata.format.toUpperCase()} · {t('信号','Signals')}</strong>
        <div className="np-path">{dataset.path.split(/[\\/]/).at(-1)}</div>
        <div className="np-actions"><button className="np-button" onClick={() => { setStartSample(0); setChannelStart(0);setWindowSamples(dataset.view.windowSamples) }}>{t('重置','Reset')}</button><button className="np-button np-button-primary" onClick={() => { setShowPicker(true); void controller.loadWorkspaces() }}>{t('切换文件','Switch file')}</button></div>
      </header>
      <div className="np-signal-main">
        <main className="np-signal-stack" style={{ gridTemplateRows: `repeat(${Math.max(1, view.traces.length)},minmax(0,1fr))` }}>
          {view.traces.map(trace => <div className="np-signal-row" key={trace.channel}>
            <span className="np-signal-label">{trace.label} · {trace.unit || t('单位未知','unit unknown')}
              {dataset.metadata.format==='nwb'&&<b> · {trace.samples.reduce((sum,v)=>sum+v,0)} {t('次','spikes')}</b>}</span><span className="np-signal-range">{trace.min.toPrecision(4)} … {trace.max.toPrecision(4)}</span>
            <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-label={`${trace.label} waveform`}><line className="np-signal-zero" x1="0" x2="1000" y1="50" y2="50" /><polyline className="np-signal-line" points={signalPoints(trace)} /></svg>
          </div>)}
        </main>
        <aside className="np-side np-signal-controls">
          {dataset.metadata.format==='nwb'&&<p className="np-warning">{t('仅按 Units 分箱至最后一次放电。空窗时请移动时间条。','Units only, through the last spike bin. Move the time slider if blank.')}</p>}
          {dataset.warnings.filter(w=>!w.startsWith('NWB preview currently')).map(warning => <div className="np-warning" key={warning}>{warning.startsWith('Unsorted')?t('预览按单元对放电时间排序。原文件不变。',warning):warning}</div>)}
          <section className="np-section"><div className="np-section-title">{t('信号窗口','Signal window')}</div><div className="np-control"><label>{t('窗口','Window')} <output>{seconds.toFixed(1)} s</output></label><select aria-label="Signal window duration" value={windowSamples} onChange={event => { const next = Number(event.target.value); setWindowSamples(next); setStartSample(current => Math.min(current, Math.max(0, dataset.metadata.sampleCount - next))) }}>{windowChoices.map(value => <option value={value} key={value}>{(value / dataset.metadata.sampleRate).toFixed(value < dataset.metadata.sampleRate * 10 ? 1 : 0)} s</option>)}</select></div><div className="np-control"><label>{t('首通道','First channel')} <output>{channelStart + 1} / {dataset.metadata.channelCount}</output></label><input aria-label="First signal channel" type="range" min="0" max={Math.max(0, dataset.metadata.channelCount - visibleChannels)} value={channelStart} onChange={event => setChannelStart(Number(event.target.value))} /></div></section>
          <section className="np-section"><div className="np-section-title">{t('数据','Dataset')}</div><div className="np-kv"><span>{t('格式','Format')}</span><b>{dataset.metadata.format.toUpperCase()}</b><span>{t('通道','Channels')}</span><b>{dataset.metadata.channelCount}</b><span>{dataset.metadata.format==='nwb'?t('分箱频率','Bin rate'):t('采样率','Sample rate')}</span><b>{dataset.metadata.sampleRate.toFixed(2)} Hz</b><span>{t('采样点','Samples')}</span><b>{dataset.metadata.sampleCount}</b><span>{dataset.metadata.format==='nwb'?t('显示范围','Extent'):t('时长','Duration')}</span><b>{dataset.metadata.durationSeconds.toFixed(2)} s</b></div></section>

        </aside>
      </div>
      <footer className="np-timebar" style={{ gridTemplateColumns: '120px minmax(0,1fr) 170px' }}><div className="np-time-value" style={{ textAlign: 'left' }}><input key={view.startSample} aria-label={t('起点秒数','Start seconds')} type="number" className="bp-start" min="0" max={maxStart/dataset.metadata.sampleRate} step="any" defaultValue={view.timeStart} onKeyDownCapture={e=>{if(e.key==='Enter')e.currentTarget.blur()}} onBlur={e=>{const n=e.currentTarget.valueAsNumber;if(Number.isFinite(n)&&e.currentTarget.validity.valid)setStartSample(Math.round(n*dataset.metadata.sampleRate));else e.currentTarget.value=String(view.timeStart)}}/>{t('起点（秒）','Start (s)')}</div><div className="np-time"><label><span>{t('时间','TIME')}</span><output>{view.timeStart.toFixed(2)} — {view.timeEnd.toFixed(2)} s</output></label><input aria-label="Signal time position" type="range" min="0" max={maxStart} value={Math.min(startSample, maxStart)} onChange={event => setStartSample(Number(event.target.value))} /></div><div className="np-time-value"><strong>{view.timeEnd.toFixed(2)} s</strong>{seconds.toFixed(1)} s</div></footer>
      {controller.getSnapshot().error&&!showPicker&&<div className="np-loading" role="alert">{t('信号未更新。','Signal unavailable.')} <button onClick={()=>void controller.view({startSample,windowSamples,channelStart,channelCount:visibleChannels})}>{t('重试','Retry')}</button></div>}
      {loading ? <div className="np-loading">{t('正在更新…','Updating preview…')}</div> : null}
      {showPicker ? <WorkspaceFilePicker zh={zh} controller={controller} cancellable onCancel={() => setShowPicker(false)} /> : null}
    </section>
  </>
}

function formatBytes(size: number | undefined): string {
  if (size === undefined) return ''
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`
  return `${(size / (1024 * 1024)).toFixed(1)} MiB`
}

interface TreeBranchState {
  readonly entries?: readonly NeuroWorkspaceEntry[]
  readonly loading: boolean
  readonly error?: string
}

function WorkspaceTreeRows({ entries, depth, selected, expanded, branches, onToggle, onSelect, onOpen }: {
  readonly entries: readonly NeuroWorkspaceEntry[]
  readonly depth: number
  readonly selected: string | undefined
  readonly expanded: ReadonlySet<string>
  readonly branches: ReadonlyMap<string, TreeBranchState>
  readonly onToggle: (entry: NeuroWorkspaceEntry) => void
  readonly onSelect: (entry: NeuroWorkspaceEntry) => void
  readonly onOpen: (entry: NeuroWorkspaceEntry) => void
}) {
  return <>{entries.map(entry => {
    const isDirectory = entry.type === 'directory'
    const isExpanded = expanded.has(entry.path)
    const branch = branches.get(entry.path)
    return <div key={`${entry.type}:${entry.path}`}>
      <button
        className={`np-picker-row np-tree-row${selected === entry.path ? ' np-picker-row-selected' : ''}`}
        style={{ paddingLeft: 10 + depth * 18 }}
        onClick={() => isDirectory ? onToggle(entry) : onSelect(entry)}
        onDoubleClick={() => { if (!isDirectory) onOpen(entry) }}
      >
        <span className="np-tree-chevron">{isDirectory ? isExpanded ? '▾' : '▸' : ''}</span>
        <span className="np-picker-name">{entry.name}</span>
        <span className="np-picker-size">{isDirectory ? 'Folder' : formatBytes(entry.size)}</span>
      </button>
      {isDirectory && isExpanded ? branch?.loading
        ? <div className="np-tree-loading" style={{ paddingLeft: 42 + depth * 18 }}>Loading…</div>
        : branch?.error !== undefined
          ? <div className="np-error" style={{ marginLeft: 42 + depth * 18 }}>{branch.error}</div>
          : branch?.entries?.length === 0
            ? <div className="np-tree-loading" style={{ paddingLeft: 42 + depth * 18 }}>No supported files in this folder.</div>
            : <WorkspaceTreeRows entries={branch?.entries ?? []} depth={depth + 1} selected={selected} expanded={expanded} branches={branches} onToggle={onToggle} onSelect={onSelect} onOpen={onOpen} />
        : null}
    </div>
  })}</>
}

export function WorkspaceFilePicker({ controller, cancellable, onCancel, zh }: {
  readonly zh: boolean
  readonly controller: NeuroViewerController
  readonly cancellable: boolean
  readonly onCancel?: () => void
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const t=translate(zh)
  const [selected, setSelected] = useState<NeuroWorkspaceEntry>()

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [branches, setBranches] = useState<ReadonlyMap<string, TreeBranchState>>(new Map())
  const alive = useRef(true)
  const workspaces = snapshot.workspaces ?? []
  const listing = snapshot.listing

  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    if (listing === undefined) return
    setSelected(undefined)
    setExpanded(new Set([listing.path]))
    setBranches(new Map([[listing.path, { loading: false, entries: listing.entries }]]))
  }, [listing])

  const cancel = () => { controller.cancel(); onCancel?.() }
  const open = (entry: NeuroWorkspaceEntry) => void controller.open(entry.path)
  const toggle = (entry: NeuroWorkspaceEntry) => {
    if (listing === undefined) return
    if (expanded.has(entry.path)) {
      setExpanded(current => { const next = new Set(current); next.delete(entry.path); return next })
      return
    }
    setExpanded(current => new Set(current).add(entry.path))
    if (branches.has(entry.path) && !branches.get(entry.path)?.error) return
    setBranches(current => new Map(current).set(entry.path, { loading: true }))
    void controller.listDirectory(listing.workspace.id, entry.path).then(child => {
      if (!alive.current) return
      setBranches(current => new Map(current).set(entry.path, { loading: false, entries: child.entries }))
    }).catch(error => {
      if (!alive.current) return
      setBranches(current => new Map(current).set(entry.path, {
        loading: false,
        error: t('无法读取，请收起后重试。','Unable to read. Collapse and retry.'),
      }))
    })
  }

  return (
    <div className="np-picker-anchor">
      <section className="np-dialog np-picker" role="dialog" aria-modal="false" aria-label="Choose neuroscience data from workspace">
        <header className="np-picker-head">
          <div className="np-picker-title">
            <div><h2>{t('打开工作区','Open from workspace')}</h2><div className="np-picker-sub">{t('支持 NIfTI、EDF/EDF+、BrainVision、EEGLAB 和部分 NWB。','Choose NIfTI, EDF/EDF+, BrainVision, EEGLAB, or NWB data.')}</div></div>
            {cancellable ? <button className="np-button" onClick={cancel}>{t('取消','Cancel')}</button> : null}
          </div>
          {listing === undefined ? null : <div className="np-picker-path">{listing.workspace.title}</div>}
          {snapshot.error === undefined ? null : <div role="alert" className="np-error">{t('读取失败。请检查权限、文件格式和配套文件。','Check workspace access, file format and companion files.')} <button onClick={()=>{setSelected(undefined);void controller.loadWorkspaces()}}>{t('刷新目录','Reload')}</button></div>}
        </header>
        <div className="np-picker-body">
          {snapshot.error && !listing ? null : listing === undefined ? (
            snapshot.loading ? <p role="status">{t('正在读取…','Loading…')}</p> : workspaces.length === 0
              ? <div className="np-picker-empty"><div><strong>{t('尚未配置 DSH 工作区','No DSH workspace is configured')}</strong>{t('请先在 DSH 侧栏添加工作区，再刷新。','Add a workspace to DSH, then refresh.')}</div></div>
              : <div className="np-workspaces">{workspaces.map(workspace => <button className="np-picker-row np-workspace-row" key={workspace.id} onClick={() => void controller.browse(workspace.id)}><span className="np-picker-mark">▣</span><span className="np-picker-name">{workspace.title}</span></button>)}</div>
          ) : <div>
            <button className="np-picker-row np-tree-row np-tree-root" onClick={() => setExpanded(current => { const next = new Set(current); if (next.has(listing.path)) next.delete(listing.path); else next.add(listing.path); return next })}><span className="np-tree-chevron">{expanded.has(listing.path) ? '▾' : '▸'}</span><span className="np-picker-name">{listing.workspace.title}<span className="np-picker-detail">{t('工作区','Workspace root')}</span></span><span className="np-picker-size">{t('根目录','Root')}</span></button>
            {expanded.has(listing.path) ? listing.entries.length === 0
              ? <div className="np-picker-empty"><div><strong>{t('未找到支持的文件','No supported files here')}</strong></div></div>
              : <WorkspaceTreeRows entries={listing.entries} depth={1} selected={selected?.path} expanded={expanded} branches={branches} onToggle={toggle} onSelect={setSelected} onOpen={open} />
              : null}
          </div>}
        </div>
        <footer className="np-picker-foot">
          <div className="np-picker-foot-main">
            <div>{listing !== undefined && workspaces.length > 1
              ? <button className="np-link-button" onClick={() => controller.showWorkspaceRoots()}>{t('更换工作区','Change workspace')}</button>
              : <button className="np-link-button" onClick={()=>{setSelected(undefined);void controller.loadWorkspaces()}}>{t('刷新','Refresh')}</button>}</div>
            <div className="np-picker-foot-actions"><button className="np-button np-button-primary" disabled={snapshot.loading || selected === undefined} onClick={() => { if (selected !== undefined) void controller.open(selected.path) }}>{snapshot.loading ? t('正在加载…','Loading…') : t('打开预览','Open viewer')}</button></div>
          </div>
        </footer>
      </section>
    </div>
  )
}

function clampCursor(cursor: VoxelCursor, dimensions: readonly number[]): VoxelCursor {
  const [x = 1, y = 1, z = 1, t = 1] = dimensions
  return {
    x: Math.max(0, Math.min(x - 1, cursor.x)),
    y: Math.max(0, Math.min(y - 1, cursor.y)),
    z: Math.max(0, Math.min(z - 1, cursor.z)),
    volume: Math.max(0, Math.min(t - 1, cursor.volume)),
  }
}

export function Viewer({ controller, zh }: { readonly controller: NeuroViewerController, readonly zh:boolean }) {
  const t=translate(zh)
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const [cursor, setCursor] = useState<VoxelCursor>({ x: 0, y: 0, z: 0, volume: 0 })
  const [showPicker, setShowPicker] = useState(false)
  const [zoom,setZoom]=useState(1)
  const [playing, setPlaying] = useState(false)
  const dataset = snapshot.dataset?.kind === 'volume' ? snapshot.dataset : undefined
  const view = snapshot.view !== undefined && !('kind' in snapshot.view) ? snapshot.view : undefined
  const signalView = snapshot.view !== undefined && 'kind' in snapshot.view && snapshot.view.kind === 'signals' ? snapshot.view : undefined
  const dimensions = dataset?.metadata.dimensions ?? [1, 1, 1, 1]

  useEffect(() => {
    if (view !== undefined) setCursor(view.cursor)
  }, [dataset?.datasetId, view])

  useEffect(() => {
    if (dataset !== undefined) setShowPicker(false)
  }, [dataset?.datasetId])

  useEffect(() => {
    if (dataset === undefined || view === undefined || showPicker) return
    if (Object.keys(cursor).every(key => cursor[key as keyof VoxelCursor] === view.cursor[key as keyof VoxelCursor])) return
    const timeout = window.setTimeout(() => void controller.view(clampCursor(cursor, dimensions)), 80)
    return () => window.clearTimeout(timeout)
  }, [controller, cursor, dataset, dimensions, view, showPicker])

  useEffect(() => {
    if (!playing || showPicker || snapshot.loading || snapshot.error) return
    const maxVolume = (dimensions[3] ?? 1) - 1
    const timer = window.setInterval(() => setCursor(current => ({
      ...current,
      volume: current.volume >= maxVolume ? 0 : current.volume + 1,
    })), 140)
    return () => window.clearInterval(timer)
  }, [dimensions, playing, showPicker, snapshot.loading, snapshot.error])

  if (!snapshot.visible) return null
  if (snapshot.dataset?.kind === 'signals' && signalView !== undefined) return <SignalWorkbench zh={zh} controller={controller} dataset={snapshot.dataset} view={signalView} loading={snapshot.loading} />
  if (dataset === undefined || view === undefined) return <WorkspaceFilePicker zh={zh} controller={controller} cancellable />

  const update = (key: keyof VoxelCursor, value: number) => setCursor(current => clampCursor({ ...current, [key]: value }, dimensions))
  const pick = (axis: Axis, left: number, top: number) => setCursor(current => {
    const [x = 1, y = 1, z = 1] = dimensions
    if (axis === 'axial') return { ...current, x: Math.round(left * (x - 1)), y: Math.round(top * (y - 1)) }
    if (axis === 'coronal') return { ...current, x: Math.round(left * (x - 1)), z: Math.round(top * (z - 1)) }
    return { ...current, y: Math.round(left * (y - 1)), z: Math.round(top * (z - 1)) }
  })
  const [xDim = 1, yDim = 1, zDim = 1, tDim = 1] = dimensions
  const voxel = dataset.metadata.voxelSize.slice(0, 3).map(value => value.toFixed(2)).join(' × ')
  const timeLabel = t('帧序号从 0 起','Zero-based frame')

  return <>

    <section className="np-shell" aria-label="BrainPilot Lab interactive viewer">
      <header className="np-top">
        <strong>NIfTI · {t('联动三视图','Linked slices')}</strong>
        <div className="np-path">{dataset.path.split(/[\\/]/).at(-1)}</div>
        <div className="np-actions"><button className="np-button" aria-label={t('缩小','Zoom out')} disabled={zoom<=1} onClick={()=>setZoom(z=>z-.5)}>−</button><output>{zoom*100}%</output><button className="np-button" aria-label={t('放大','Zoom in')} disabled={zoom>=3} onClick={()=>setZoom(z=>z+.5)}>+</button><button className="np-button" onClick={() => {setCursor(dataset.view.cursor);setZoom(1);setPlaying(false)}}>{t('重置','Reset')}</button><button className="np-button np-button-primary" onClick={() => { setShowPicker(true); void controller.loadWorkspaces() }}>{t('切换文件','Switch file')}</button></div>
      </header>
      <div className="np-main">
        <main className="np-mpr">
          <Plane zh={zh} zoom={zoom} next={delta=>update('z',cursor.z+delta)} axis="axial" frame={view.frames.axial} cursor={view.cursor} dimensions={dimensions} onPick={pick} />
          <Plane zh={zh} zoom={zoom} next={delta=>update('y',cursor.y+delta)} axis="coronal" frame={view.frames.coronal} cursor={view.cursor} dimensions={dimensions} onPick={pick} />
          <Plane zh={zh} zoom={zoom} next={delta=>update('x',cursor.x+delta)} axis="sagittal" frame={view.frames.sagittal} cursor={view.cursor} dimensions={dimensions} onPick={pick} />
          <section className="np-analysis"><div><h2>{t('体素时间序列','Selected voxel over time')}</h2><p>X {view.cursor.x} · Y {view.cursor.y} · Z {view.cursor.z}</p></div><TimeSeries view={view} /><div className="np-readout"><span>{t('缩放后体素值','Current value')}</span><b>{view.cursorValue.toPrecision(5)}</b><span>{t('曲线范围','Series range')}</span><b>{view.timeSeries.min.toPrecision(4)} — {view.timeSeries.max.toPrecision(4)}</b></div></section>
        </main>
        <aside className="np-side">
          <section className="np-section"><div className="np-section-title">{t('切片位置 · ↑ ↓ 切换','Shared position')}</div>{([
            ['x', xDim], ['y', yDim], ['z', zDim],
          ] as const).map(([key, length]) => <div className="np-control" key={key}><label>{key.toUpperCase()} <output>{cursor[key]} / {length - 1}</output></label><input aria-label={`${key} position`} type="range" min="0" max={length - 1} value={cursor[key]} onChange={event => update(key, Number(event.target.value))} /></div>)}</section>
          <section className="np-section"><div className="np-section-title">{t('数据','Dataset')}</div><div className="np-kv"><span>{t('维度','Shape')}</span><b>{dimensions.join('×')}</b><span>{t('类型','Datatype')}</span><b>{dataset.metadata.datatype}</b><span>{t('体素间距','Voxel')}</span><b>{voxel}</b><span>{t('光标','Cursor')}</span><b>{cursor.x},{cursor.y},{cursor.z}</b></div></section>
          <div className="np-warning">{t('仅供研究预览。按数据轴显示，未应用 qform/sform 解剖重定向。','Research preview. Anatomical qform/sform reorientation is not applied yet.')}</div>
        </aside>
      </div>
      <footer className="np-timebar">
        <div className="np-transport"><button onClick={() => update('volume', Math.max(0, cursor.volume - 1))}>←</button><button className="np-play" disabled={tDim<=1} aria-label={playing?t('暂停','Pause'):t('播放','Play')} onClick={() => setPlaying(value => !value)}>{playing ? 'Ⅱ' : '▶'}</button><button onClick={() => update('volume', Math.min(tDim - 1, cursor.volume + 1))}>→</button></div>
        <div className="np-time"><label><span>{t('帧序号','TIME / VOLUME')}</span><output>{cursor.volume} / {tDim - 1}</output></label><input aria-label="Time volume" type="range" min="0" max={tDim - 1} value={cursor.volume} onChange={event => update('volume', Number(event.target.value))} /></div>
        <div className="np-time-value"><strong>T {cursor.volume}</strong>{timeLabel ?? 'Volume index'}</div>
      </footer>
      {snapshot.error&&!showPicker&&<div className="np-loading" role="alert">{t('切片未更新。','Slice unavailable.')} <button onClick={()=>void controller.view(cursor)}>{t('重试','Retry')}</button></div>}
      {snapshot.loading ? <div className="np-loading">{t('正在更新…','Updating preview…')}</div> : null}
      {showPicker ? <WorkspaceFilePicker zh={zh} controller={controller} cancellable onCancel={() => setShowPicker(false)} /> : null}
    </section>
  </>
}

export function NeuroPreviewerLogo() {
  return <svg className="np-logo" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <rect x="3" y="3" width="10" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
    <path d="M7 1.75v16.5M1.75 9h16.5" stroke="currentColor" strokeWidth="1.2" />
    <circle cx="7" cy="9" r="1.7" fill="currentColor" />
    <path d="M13 6.5h3.25v6.75H9.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
  </svg>
}

function NeuroPreviewTrigger({ wide, controller }: { readonly wide: boolean, readonly controller: NeuroViewerController }) {
  return <><style>{workbenchCss}</style><button style={{'--np-native-icon-x':'18px'} as React.CSSProperties} className={`np-trigger ${wide ? 'np-trigger-wide' : 'np-trigger-compact'}`} onClick={() => controller.show()} title="BrainPilot Lab" aria-label="BrainPilot Lab"><NeuroPreviewerLogo />{wide ? <span>BrainPilot Lab</span> : null}</button></>
}

export function NeuroPreviewSidebarEntry({ wide, controller }: { readonly wide: boolean, readonly controller: NeuroViewerController }) {
  return <NeuroPreviewTrigger wide={wide} controller={controller} />
}
