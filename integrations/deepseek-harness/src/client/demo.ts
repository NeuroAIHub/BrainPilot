// Small deterministic phantoms. Only the host creates these byte streams,
// and then feeds them to the same readers used for workspace data.
export function demoFile(path: string): Uint8Array | undefined {
  if (path === 'synthetic-motion.nii') return phantom()
  if (path === 'synthetic-eeg.edf') return voltages()
  return undefined
}

function phantom(): Uint8Array {
  const nx = 88, ny = 96, nz = 72, frames = 32
  const n = nx * ny * nz
  const bytes = new Uint8Array(352 + n * frames)
  const view = new DataView(bytes.buffer)
  view.setInt32(0, 348, true)
  for (const [i, value] of [4, nx, ny, nz, frames, 1, 1, 1].entries()) view.setInt16(40 + 2 * i, value, true)
  view.setInt16(70, 2, true)
  view.setInt16(72, 8, true)
  for (const [i, value] of [1, 2, 2, 2, 1].entries()) view.setFloat32(76 + 4 * i, value, true)
  view.setFloat32(108, 352, true)
  view.setFloat32(112, 1, true)
  bytes[123] = 10
  bytes.set(new TextEncoder().encode('Synthetic phantom for navigation only'), 148)
  bytes.set([110, 43, 49, 0], 344)
  const { sin, cos, sqrt, abs } = Math
  for (let i = 0; i < n; i++) {
    const x = (i % nx - nx / 2) / 39
    const y = (Math.floor(i / nx) % ny - ny / 2) / 44
    const z = (Math.floor(i / (nx * ny)) - nz / 2) / 32
    const r = sqrt(x*x + y*y + z*z)
    if (r > 1) continue
    const fold = sin(28*x + 8*sin(y*4) + 3*cos(z*7)) + cos(23*y - 6*sin(5*z)) + sin(31*z + 5*cos(6*x))
    let value = r > .97 ? 170 : r > .92 ? 32 : r > .88 ? 66 : r + .065*fold > .69 ? 112 + fold*16 : 156 + fold*5
    if ((abs(x)-.17)**2 + .14*(y+.05)**2 + (z-.02)**2 < .012) value = 45
    const amp = 16 + 19 * (1-r)
    const phase = 8*x + 5*z + 2*y
    for (let t = 0; t < frames; t++) {
      bytes[352 + i + t*n] = Math.round(value + amp*(.7*sin(.4*t + phase) + .3*cos(.91*t + 2*phase)))
    }
  }
  return bytes
}

function voltages(): Uint8Array {
  const names = ['Fp1', 'Fp2', 'F3', 'F4', 'C3', 'C4', 'P3', 'P4', 'O1', 'O2']
  const size = 256*(1+names.length), hz = 160, records = 24
  const data = new Uint8Array(size + 2*hz*records*names.length)
  const view = new DataView(data.buffer)
  let offset = 0
  const put = (value: number | string, length: number) => {
    data.set(new TextEncoder().encode(String(value).padEnd(length)), offset)
    offset += length
  }
  put('0',8); put('Synthetic',80); put('Demo',80)
  put('01.01.26',8); put('00.00.00',8); put(size,8); put('',44); put(records,8); put(1,8); put(names.length,4)
  for (const [width,value] of [[16,'label'],[80,''],[8,'uV'],[8,-100],[8,100],[8,-32768],[8,32767],[80,''],[8,hz],[32,'']] as const) {
    for (const ch of names) put(value === 'label' ? ch : value, width)
  }
  for (let r = 0; r < records; r++) for (let c = 0; c < names.length; c++) for (let i = 0; i < hz; i++) {
    const t = (r + i/hz)*Math.PI*2
    const u = 12*Math.sin(t*(8+c*.3))*(1+.7*Math.sin(t*.43+c)) + 6*Math.cos(t*17.2+c) + 12*Math.sin(t*.8+c) + 4*Math.cos(t*29)
    view.setInt16(offset,Math.round(327.67*u),true)
    offset += 2
  }
  return data
}
