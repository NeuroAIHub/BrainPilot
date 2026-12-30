import type { TaskInput, TaskRow, GroupResult } from './contract.js'

const reject = (): never => { throw new Error('Invalid research input') }
export function exact(o: unknown, fields: string[]): o is Record<string,unknown> {
  return Boolean(o && typeof o === 'object' && Object.getPrototypeOf(o) === Object.prototype &&
    Reflect.ownKeys(o).length === fields.length && fields.every(k=>Object.hasOwn(o,k)))
}
export function safeText(t: unknown, max: number): t is string {
  return typeof t === 'string' && Boolean(t.trim()) && Array.from(t).length <= max &&
    !/[\p{C}\u2028\u2029]|<\/?[a-z][^<>]*>|<[!?]|(?:[a-z]+:\/\/|file:|www\.|\\|\S+@\S+|\.\.\/|\/(?:var|home|tmp|private|users|workspace|mnt)\/|\]\s*\()/iu.test(t.normalize('NFKC'))
}
function label(v: unknown):string {
  if (typeof v !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,23}$/.test(v)) return reject()
  return v
}
function value(v:unknown):number|null {
  if (v===null) return null
  if (typeof v!=='number' || !Number.isFinite(v) || Math.abs(v)>1e6 || Math.round(v*10000)/10000 !== v) return reject()
  return v
}

export function normalizeInput(raw: unknown):TaskInput {
  if (!exact(raw,['kind','question','rows']) && !exact(raw,['question','rows']) &&
    !exact(raw,['kind','source','question','rows']) && !exact(raw,['source','question','rows'])) return reject()
  const source=Object.hasOwn(raw,'source')?raw.source:'user'
  if(source!=='demo'&&source!=='user'&&source!=='adapted')return reject()
  const kind = Object.hasOwn(raw,'kind') ? raw.kind : 'pairs'
  const {question,rows} = raw
  if (!safeText(question,600) || !Array.isArray(rows)) return reject()
  if (kind==='plan' && !rows.length && !Object.hasOwn(raw,'source')) return {kind, question:question.trim(), rows:[]}
  if (kind!=='pairs' || rows.length<2 || rows.length>64) return reject()
  const seen = new Set<string>(), valid = new Map<string,boolean>()
  const clean: TaskRow[]=[]
  for (const row of rows) {
    if (!exact(row,['id','group','baseline','followup'])) return reject()
    const id=label(row.id),group=label(row.group)
    const baseline=value(row.baseline),followup=value(row.followup)
    if (seen.has(id)) return reject()
    seen.add(id)
    valid.set(group,Boolean(valid.get(group)) || (baseline!==null && followup!==null))
    clean.push({id,group,baseline,followup})
  }
  if (valid.size<2 || valid.size>4 || [...valid.values()].includes(false)) return reject()
  return {kind,source,question:question.trim(),rows:clean}
}

export function means(rows: TaskRow[]):GroupResult[] {
  const sums=new Map<string,{delta:number,n:number,total:number}>()
  for (const {group,baseline,followup} of rows) {
    const item=sums.get(group)??{delta:0,n:0,total:0}
    item.total++
    if (baseline!==null && followup!==null) {
      item.n++
      item.delta+=Math.round(followup*1e4)-Math.round(baseline*1e4)
    }
    sums.set(group,item)
  }
  return Array.from(sums,([group,s])=>({group,n:s.n,total:s.total,
    mean:Math.sign(s.delta)*Math.round(Math.abs(s.delta)/s.n)/1e4}))
}

// Independent recomputation: filter by label, subtract column totals and round with integers.
export function recalculate(rows: TaskRow[]):GroupResult[] {
  return [...new Set(rows.map(r=>r.group))].map(group=>{
    const all=rows.filter(r=>r.group===group)
    const complete=all.filter(r=>r.baseline!==null&&r.followup!==null)
    const totalOf=(key:'baseline'|'followup')=>complete.reduce((s,r)=>s+BigInt(r[key]!.toFixed(4).replace('.','')),0n)
    const delta=totalOf('followup')-totalOf('baseline'), n=BigInt(complete.length)
    const rounded=((delta<0n?-delta:delta)*2n+n)/(2n*n)
    return {group,n:complete.length,total:all.length,mean:Number(delta<0n?-rounded:rounded)/1e4}
  })
}
