export interface TaskRow { id: string; group: string; baseline: number | null; followup: number | null }
export interface TaskInput { kind?: 'pairs' | 'plan'; source?: 'user' | 'demo' | 'adapted'; question: string; rows: TaskRow[] }
export type TaskMode = 'local' | 'agent'
export type TaskStatus = 'queued' | 'analysis' | 'writing' | 'audit' | 'complete' | 'revise' | 'cancelled' | 'failed' | 'interrupted'
export interface TaskEvent {
  role: 'system' | 'analyst' | 'researcher' | 'auditor'
  at: number
  zh: string
  en: string
}
export interface GroupResult {group: string; n: number; total: number; mean: number}
export interface Receipt {
  runtime: '0.4.1'
  role: 'researcher' | 'auditor'
  sessionId: string
  reviewVersion?: string
  reviewStatus?: 'passed' | 'revise'
  taskId: string
  childId: string
  profile: string
  inputHash: string
  outputHash: string
}
export interface TaskResult {
  researcher?: Receipt
  auditor?: Receipt
  report: string
  png: string
  inputHash: string
  reportHash: string
  pngHash: string
  audit?: {ok: boolean; notes: string[]; digest: string}
}
export interface Task {
  id: string
  token: string
  input: TaskInput
  status: TaskStatus
  mode: TaskMode
  created: number
  updated: number
  events: TaskEvent[]
  result?: TaskResult
}

export function inputText(input: TaskInput): string {
  return JSON.stringify([input.kind ?? 'pairs',input.source ?? (input.kind==='plan'?'plan':'user'),input.question,input.rows.map(r=>[r.id,r.group,r.baseline,r.followup])])
}
export function receiptText(r: TaskResult): string {
  return JSON.stringify(['paired-v1',r.inputHash,r.reportHash,r.pngHash,r.researcher,r.auditor,r.audit?.ok,r.audit?.notes])
}

async function digest(bytes: Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
}

export async function verifyTask(task: Task): Promise<boolean> {
  try {
    const r = task.result
    const plan = task.input.kind === 'plan'
    if (!r || typeof r.report !== 'string' || !r.report || r.report.length > 64000 ||
        typeof r.png !== 'string' || (plan ? r.png !== '' || r.pngHash !== '' : !r.png.startsWith('iVBORw0KGgo')) || r.png.length > 1000000) return false
    const encode = (s:string)=>new TextEncoder().encode(s)
    const raw = atob(r.png)
    if (btoa(raw) !== r.png) return false
    const [data,report,png] = await Promise.all([
      digest(encode(inputText(task.input))), digest(encode(r.report)), plan ? '' : digest(Uint8Array.from(raw,c=>c.charCodeAt(0))),
    ])
    if (data !== r.inputHash || report !== r.reportHash || png !== r.pngHash) return false
    if ((task.mode==='agent') !== Boolean(r.researcher) || (task.mode==='local' && (plan || r.auditor))) return false
    const audit = r.audit
    if (!audit) return !r.auditor && ['audit','failed','interrupted','cancelled'].includes(task.status)
    if (task.mode==='agent' && (!r.auditor || !r.researcher || !r.auditor.reviewVersion ||
      r.researcher.sessionId===r.auditor.sessionId || (audit.ok && r.auditor.reviewStatus!=='passed'))) return false
    if (typeof audit.ok !== 'boolean' || !Array.isArray(audit.notes) || !audit.notes.length ||
        audit.notes.some(n=>typeof n !== 'string' || !n.trim()) ||
        task.status !== (audit.ok ? 'complete' : 'revise')) return false
    return await digest(encode(receiptText(r))) === audit.digest
  } catch { return false }
}

/** Build a detached, human-readable review. No input rows or plot bytes are embedded. */
export async function auditMarkdown(task: Task, zh=true):Promise<string> {
  const snapshot = structuredClone(task)
  const r = snapshot.result, audit = r?.audit
  if (!r || !audit || !await verifyTask(snapshot)) throw new Error('Unverified task')
  const t = (cn:string,en:string)=>zh?cn:en
  const label = audit.ok ? t('通过','Passed') : t('待修订','Needs revision')
  const evidence = [r.researcher,r.auditor].flatMap(receipt=>receipt ? [
    '### '+(receipt.role==='auditor'?t('独立复核者','Independent reviewer'):t('研究助手','Researcher')),
    [receipt.profile, receipt.childId, receipt.taskId, receipt.sessionId].join(' · '),
    'Input SHA-256  `'+receipt.inputHash+'`',
    'Output SHA-256  `'+receipt.outputHash+'`',
    ...(receipt.reviewVersion?['BrainPilot 0.4.1 · '+receipt.reviewStatus+' · `'+receipt.reviewVersion+'`']:[]),
  ]:[])
  const source = snapshot.input.kind==='plan'?t('仅研究方案，无实测结果','Study plan only. No measurements.'):
    snapshot.input.source==='demo'?t('合成示例','Synthetic example'):
      snapshot.input.source==='adapted'?t('示例改编','Adapted example'):t('用户提供','User supplied')
  const body = [
    '# '+t('复核记录','Review record')+' · '+label,
    (snapshot.mode==='local' ? t('本机演练，无模型','Local demo without a model'):t('BrainPilot 0.4.1 独立子会话','Independent BrainPilot 0.4.1 child sessions'))+' · '+source,
    t('仅适用于下列摘要对应的版本。报告文件保留复核前的草稿，最终状态以这份记录为准。','Only the files matching these digests were reviewed. The report retains the pre-review draft. This record gives its status.'),
    ...audit.notes.map(n=>'    '+(n.includes(' / ')&&!n.startsWith('Auditor') ? n.split(' / ')[zh?0:1] : n)),
    '## '+t('文件校验','Checksums'),
    'Input SHA-256  `'+r.inputHash+'`','Markdown SHA-256  `'+r.reportHash+'`',
    ...(r.pngHash?['PNG SHA-256  `'+r.pngHash+'`']:[]),
    'Review SHA-256  `'+audit.digest+'`', ...evidence,
    t('摘要用于检测文件是否改变，不是数字签名或外部专家背书。','Digests detect changes. They are not signatures or independent expert endorsement.'),
  ].join('\n\n')+'\n'
  const json=JSON.stringify({format:'bp-review-v1',status:snapshot.status,digest:audit.digest,
    manifest:receiptText(r),markdown:await digest(new TextEncoder().encode(body))})
  return body+'\n```json\n'+json+'\n```\n'
}
