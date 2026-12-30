import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { inputText, receiptText } from './contract.js'
import type { TaskEvent, TaskInput, TaskResult, GroupResult, Receipt } from './contract.js'
import { exact, safeText, means, recalculate, normalizeInput } from './paired.js'
import { makePrompt, type Role } from './prompts.js'
import { plot } from './plot.js'

export type * from './contract.js'
export { normalizeInput } from './paired.js'
export { makePrompt } from './prompts.js'
export interface ResearchOptions {
  signal: AbortSignal
  onStage: (status:'analysis'|'writing'|'audit', event:TaskEvent, draft?:TaskResult)=>Promise<void>
  ask?: (role:Role, prompt:string, signal:AbortSignal)=>Promise<{answer:string;receipt:Receipt}>
}
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex')
const invalid=():never=>{throw new Error('Invalid research response')}
const note=(x:unknown):string=>safeText(x,300)?x.trim():invalid()
const round=(x:number)=>Number(x.toFixed(4))
const escape=(v:string)=>v.replace(/([\\`*_{}[\]()#+!|])/g,'\\$1')
function groups(raw:unknown, expected:GroupResult[]): GroupResult[] {
  if (!Array.isArray(raw) || raw.length!==expected.length) return invalid()
  return raw.map(r=>{
    if(!exact(r,['group','n','total','mean']) || typeof r.group!=='string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,23}$/.test(r.group) || typeof r.n!=='number' || !Number.isSafeInteger(r.n)
      || typeof r.total!=='number'||!Number.isSafeInteger(r.total)||typeof r.mean!=='number'||!Number.isFinite(r.mean)
      || Math.abs(r.mean)>2e6 || round(r.mean)!==r.mean) return invalid()
    return {group:r.group,n:r.n,total:r.total,mean:r.mean}
  })
}
function lines(data:GroupResult[]):string {
  return data.map(r=>'- '+r.group+' · '+r.n+'/'+r.total+' · '+(r.mean>0?'+':'')+r.mean).join('\n')
}
function event(role:TaskEvent['role'],zh:string,en:string): TaskEvent {return {role,zh,en,at:Date.now()}}
function matches(r:Receipt,role:Role){
  return r?.runtime==='0.4.1' && r.role===role && /^[a-f0-9-]{36}$/.test(r.sessionId) &&
    (role!=='auditor' || (/^[a-f0-9]{64}$/.test(r.reviewVersion??'') && (r.reviewStatus==='passed'||r.reviewStatus==='revise'))) && /^task_\d+$/.test(r.taskId) &&
    /^[a-z0-9_-]+$/.test(r.childId) && r.profile===(role==='researcher'?'evidence-extractor':'method-reviewer') &&
    [r.inputHash,r.outputHash].every(h=>/^[0-9a-f]{64}$/.test(h))
}
async function request(opts:ResearchOptions, role:Role, prompt:string) {
  if(!opts.ask) return invalid()
  const {answer,receipt}=await opts.ask(role,prompt,opts.signal)
  opts.signal.throwIfAborted()
  if(typeof answer!=='string'||answer.length>16000||!matches(receipt,role)||
    hash(prompt)!==receipt.inputHash || hash(answer)!==receipt.outputHash) return invalid()
  const body:unknown=JSON.parse(answer)
  return {body,receipt}
}

export function verifyResult(input: TaskInput, r: TaskResult): boolean {
  try {
    const normalized=normalizeInput(input)
    const plan=normalized.kind==='plan'
    const agent=Boolean(r.researcher)
    if ((plan&&!agent) || !r.report || r.report.length>64000 || r.png.length>1000000 ||
        hash(inputText(normalized))!==r.inputHash || hash(r.report)!==r.reportHash ||
        !r.report.includes(r.inputHash) || (agent && !matches(r.researcher!,'researcher'))) return false
    if (agent && r.researcher!.inputHash!==hash(makePrompt('researcher',normalized))) return false
    if (plan) {
      if (r.png!==''||r.pngHash!=='') return false
    } else {
      const expected=plot(normalized.rows,r.inputHash,agent?'agent':'local',normalized.source)
      if (hash(expected)!==r.pngHash || expected.toString('base64')!==r.png || !r.report.includes(r.pngHash) ||
          !r.report.includes(lines(recalculate(normalized.rows)))) return false
    }
    const a=r.audit
    if (!a) return !r.auditor
    if (agent!==Boolean(r.auditor) || (r.auditor && (!matches(r.auditor,'auditor') ||
      r.auditor.sessionId===r.researcher!.sessionId || r.auditor.childId===r.researcher!.childId || r.auditor.inputHash!==hash(makePrompt('auditor',normalized,r.report))))) return false
    return (!a.ok || !agent || r.auditor?.reviewStatus==='passed') && typeof a.ok==='boolean' && a.notes.length>0 && a.notes.every(n=>safeText(n,800)) && a.digest===hash(receiptText(r))
  } catch {return false}
}

export async function runResearch(raw:TaskInput, opts:ResearchOptions):Promise<TaskResult> {
  const input=normalizeInput(raw)
  const {signal}=opts
  const agent=Boolean(opts.ask)
  const plan=input.kind==='plan'
  if (plan && !agent) throw new Error('Research planning requires a connected agent')
  signal.throwIfAborted()
  await opts.onStage('analysis',event('analyst',plan?'核对研究问题和方案范围':'核对完整配对、缺失和分组',plan?'Check the question and scope':'Check groups, pairs and missing values'))
  await delay(180,undefined,{signal})
  const inputHash=hash(inputText(input))
  const expected=means(input.rows)
  const bitmap=plan?undefined:plot(input.rows,inputHash,agent?'agent':'local',input.source)
  const pngHash=bitmap?hash(bitmap):''
  await opts.onStage('writing',event('researcher',agent?'向独立研究助手提交本次材料':'本机按配对计算生成草稿，无模型调用',agent?'Submit material to the research agent':'Local calculation and draft, no model'))
  await delay(200,undefined,{signal})
  const provenance=input.source==='demo'?'合成示例 / Synthetic example':input.source==='adapted'?'示例改编 / Adapted example':'用户提供 / User supplied'
  const report=[plan?'# 研究方案草稿 / Study plan draft':'# 配对分析草稿 / Paired analysis draft',
    (agent?'BrainPilot 0.4.1 · Independent sessions':'本机演练 / Local demo · No model')+
      (plan?' · 未分析数据 / No data analyzed':' · '+provenance),
    '结论以匹配版本的独立复核记录为准。 / Check the separate review for this version.',
    'Input SHA-256 `'+inputHash+'`','## 问题 / Question',escape(input.question)]
  if (!plan) {
    report.push('## 完整配对 / Complete pairs',
      '随访减基线，按组报告有效数 / 全部及平均变化。保留缺失，不填零。仅作描述性统计。\n\nFollow-up minus baseline. Missing records excluded, not imputed. Descriptive only.',
      lines(expected),'## 图源 / Plot data','ID | Group | Baseline | Follow-up | Change\n---|---|---:|---:|---:\n'+
      input.rows.map(r=>[r.id,r.group,r.baseline??'NA',r.followup??'NA',r.baseline===null||r.followup===null?'NA':round(r.followup-r.baseline)].join(' | ')).join('\n'),
      'PNG SHA-256 `'+pngHash+'`')
  }
  let claims:GroupResult[]|undefined
  let researcher:Receipt|undefined
  if(agent){
    const result=await request(opts,'researcher',makePrompt('researcher',input))
    researcher=result.receipt
    const body=result.body
    if(plan && exact(body,['goal','design','checks','limits'])){
      for(const [key,title] of [['goal','研究目标 / Aim'],['design','设计 / Design'],['checks','验证 / Checks'],['limits','待确认与局限 / Limits']] as const)
        report.push('## '+title,escape(note(body[key])))
    } else if(!plan && exact(body,['groups','note'])){
      claims=groups(body.groups,expected)
      report.push('## 研究助手报告 / Researcher response',lines(claims),escape(note(body.note)))
    } else return invalid()
    report.push('Researcher · '+researcher.profile+' · '+researcher.childId+' · '+researcher.taskId+'\n\nResponse SHA-256 `'+researcher.outputHash+'`')
  }
  const text=report.join('\n\n')+'\n'
  const result:TaskResult={report:text,png:bitmap?.toString('base64')??'',inputHash,reportHash:hash(text),pngHash,...(researcher?{researcher}:{})}
  signal.throwIfAborted()
  await opts.onStage('audit',event('auditor',agent?'独立复核草稿与依据':'本机交叉核算，未调用独立模型',agent?'Independent review of the draft and evidence':'Local cross-check without a model'),structuredClone(result))
  await delay(320,undefined,{signal})
  const recomputed=recalculate(input.rows)
  const same=(value:GroupResult[])=>JSON.stringify(value)===JSON.stringify(recomputed)
  let ok=same(expected)&&(!claims||same(claims))
  const notes:string[]=[]
  if(!plan) {
    notes.push(ok?'完整配对数和平均变化与按列复算一致。 / Counts and means match.':'报告数字与独立复算不符。 / Reported numbers disagree with recomputation.')
    notes.push('核对图源与本机制图字节，模型未读取像素。 / Source rows and regenerated PNG checked. No model inspected pixels.')
  }
  if(agent){
    const {body,receipt}=await request(opts,'auditor',makePrompt('auditor',input,text))
    if (!exact(body,plan?['decision','note']:['decision','groups','note']) ||
       (body.decision!=='accept' && body.decision!=='revise')) return invalid()
    if(!plan&&!same(groups(body.groups,recomputed))){
      ok=false
      notes.push('复核者给出的数字与原记录不符。 / Reviewer numbers disagree with the rows.')
    }
    result.auditor=receipt
    ok=ok && body.decision==='accept'
    notes.push('Auditor · '+receipt.childId+' · '+note(body.note))
  } else notes.push('本机规则复核演练，无独立模型意见。 / Local demonstration only.')
  result.audit={ok,notes,digest:''}
  result.audit.digest=hash(receiptText(result))
  signal.throwIfAborted()
  if(!verifyResult(input,result)) return invalid()
  return result
}
