import {safeText} from '../../brainpilot/tasks/paired.js'
import type { TaskInput, TaskStatus } from '../../brainpilot/tasks/contract.js'

export type Words=(zh:string,en:string)=>string
export const wording=(zh:boolean):Words=>(a,b)=>zh?a:b
export const labels=(t:Words)=>[t('样本编号','Sample ID'),t('组别','Group'),t('基线','Baseline'),t('随访','Follow-up')]
export type Cells=string[]
export interface Draft { question:string; cells:Cells[]; source?:'user'|'adapted'|'demo' }
export const emptyRow=()=>['','','','']
export const blank=(question=''):Draft=>({question,cells:[emptyRow(),emptyRow()]})
export const training=(t:Words):Draft=>({
  question:t('请按完整配对计算两组的平均变化，保留缺失，给出配对图与简短报告，请另一位助手核对计算与图表。只报描述性结果。','Compare mean changes for complete pairs in each group. Preserve missing values. Provide a paired plot and short report. Ask an independent reviewer to check calculations and plot. Descriptive results only.'),
  source:'demo',
  cells:[['A01','control','5','6'],['A02','control','7','7'],['B01','treated','4','7'],['B02','treated','6','8'],['B03','treated','5','']],
})
export function dataSource(d:Draft|TaskInput,t:Words){
  return d.source==='demo'?t('内置合成示例','Built-in example'):d.source==='adapted'?t('由合成示例改编','Adapted example'):t('手动输入','Manual entry')
}
export function groups(input:TaskInput) {
  const counts=new Map<string,{all:number;valid:number}>()
  for(const row of input.rows){
    const item=counts.get(row.group)??{all:0,valid:0}
    item.all++
    if(row.baseline!==null && row.followup!==null)item.valid++
    counts.set(row.group,item)
  }
  return Array.from(counts,([name,x])=>({name,...x}))
}

export function prepare(draft:Draft,t:Words,kind:'pairs'|'plan'='pairs'):TaskInput {
  const question=draft.question.trim().replace(/\r?\n/g,' ')
  if(!question||[...question].length>600)throw Error(t('请填写 1 到 600 字的问题。','Enter a question of 1 to 600 characters.'))
  const normalized=question.normalize('NFKC')
  if(!safeText(question,600)||/[\p{Cf}\p{Cc}]/u.test(normalized.replace(/\n/g,''))||/https?:|www\.|file:|[a-z]:[\\/]|\\|(?:^|[\s:])\/?(?:~|\.{1,2})?\/[\w.-]|\S+@\S+\.\w+/iu.test(normalized))throw Error(t('请移除路径、链接和身份信息。','Remove links, paths and personal details.'))
  if(kind==='plan')return {kind,question,rows:[]}
  if(draft.cells.length<2||draft.cells.length>64)throw Error(t('请填 2 到 64 行。','Enter 2 to 64 rows.'))
  const unique=new Set<string>()
  const rows=draft.cells.map((cells,index)=>{
    const [id='',group='',a='',b='']=cells.map(x=>x.trim())
    const line=t('第 '+(index+1)+' 行，','Row '+(index+1)+'. ')
    if(cells.length!==4||![id,group].every(x=>/^[a-z0-9][a-z0-9_-]{0,23}$/i.test(x)))throw Error(line+t('编号和组别限 1–24 个英文字母、数字、短横线或下划线。','Use 1–24 letters, digits, hyphens or underscores for ID and group.'))
    if(unique.has(id))throw Error(line+t('编号重复，每个样本只填一行。','Duplicate ID. Use one row per sample.'))
    unique.add(id)
    const parse=(s:string)=>{
      if(!s||/^(?:NA|N\/A)$/i.test(s))return null
      if(!/^[+-]?(?:\d+(?:\.\d{1,4})?|\.\d{1,4})$/.test(s)||Math.abs(Number(s))>1e6)throw Error(line+t('数值范围为 ±100 万，最多 4 位小数。缺失请留空。','Use values within ±1,000,000 with up to 4 decimals. Leave missing values blank.'))
      return Number(s)
    }
    return {id,group,baseline:parse(a),followup:parse(b)}
  })
  const info=groups({question,rows})
  if(info.length<2||info.length>4||info.some(x=>x.valid===0))throw Error(t('需要 2–4 个组，每组至少有 1 对完整数据。','Use 2–4 groups with at least one complete pair per group.'))
  return {question,rows,kind,source:draft.source??'user'}
}

export const labelsForStatus=(t:Words):Record<TaskStatus,string>=>({
  queued:t('排队中','Queued'),analysis:t('计算中','Calculating'),writing:t('写报告','Writing'),
  audit:t('复核中','Reviewing'),complete:t('已完成','Completed'),revise:t('待修订','Needs revision'),
  cancelled:t('已停止','Stopped'),failed:t('未完成','Failed'),interrupted:t('已中断','Interrupted'),
})
export const terminal=(s:TaskStatus)=>['complete','revise','cancelled','failed','interrupted'].includes(s)

export function sheet(draft:Draft):string {
  return [draft.question,'','id,group,baseline,followup',...draft.cells.map(row=>row.join(','))].join('\n')
}
export function saveBlob(blob:Blob,name:string){
  const link=document.createElement('a')
  const url=URL.createObjectURL(blob)
  link.href=url;link.download=name;link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
