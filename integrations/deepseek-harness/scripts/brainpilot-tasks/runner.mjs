// One role per process. The official runtime owns delegation, completion and evidence.
// FD 3 is a private parent pipe. No network fallback, configuration files or shell.
import { Socket } from 'node:net'
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, realpathSync, readFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'

const sha = s => createHash('sha256').update(s).digest('hex')
const check = b => { if (!b) throw Error('Role unavailable') }
async function once(request) {
  check(process.env.BRAINPILOT_ROLE_FD === '3' && !process.env.BRAINPILOT_TASK_SOCKET)
  const channel = new Socket({ fd:3, readable:true, writable:true })
  try {
    channel.setTimeout(150000,()=>channel.destroy(Error('Role timeout')))
    channel.setEncoding('utf8')
    channel.write(JSON.stringify(request)+'\n')
    let text=''
    for await (const part of channel) {
      text+=part
      check(text.length<=65536)
      if (!text.includes('\n')) continue
      check(text.indexOf('\n')===text.length-1)
      const r=JSON.parse(text)
      check(r && Object.keys(r).length===1 && typeof r.answer==='string' && r.answer.trim() && r.answer.length<=16000)
      return r.answer
    }
    throw Error('No role response')
  } finally { channel.destroy() }
}

async function run(dir) {
  const root=process.env.BRAINPILOT_RUNTIME_ROOT
  check(root && isAbsolute(root) && root===realpathSync(root) && !(lstatSync(root).mode & 0o022))
  const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'))
  check(pkg.name==='@brainpilot/runtime' && pkg.version==='0.4.1')
  const load=name=>import(pathToFileURL(join(root,'dist',name+'.js')).href)
  const [{TaskLedger},{SubagentManager},{EventBus},ev]=await Promise.all(
    ['task-ledger','subagent-manager','event-bus','review-evidence'].map(load))
  let msg=''
  process.stdin.setEncoding('utf8')
  for await(const part of process.stdin){msg+=part;check(msg.length<=96000)}
  const {role,prompt}=JSON.parse(msg)
  check((role==='researcher'||role==='auditor') && typeof prompt==='string' &&
    JSON.stringify({role,prompt})===msg.trim() && prompt.length<=32000)
  const review=role==='auditor'
  const payload=JSON.parse(prompt.split('\n').at(-1))
  const plan=payload.kind==='plan'
  check((plan||payload.kind==='pairs') && Array.isArray(payload.rows) && payload.rows.length<=64 &&
    typeof payload.question==='string' && (!review || typeof payload.draft==='string'))
  const sessionId=randomUUID(), ledger=new TaskLedger(sessionId)
  const workspace=join(dir,'research')
  mkdirSync(workspace,{mode:0o700})
  const profile=review?'method-reviewer':'evidence-extractor'
  const parentAgent=review?'auditor':'experimentalist'
  const goal={id:sha(prompt),revision:1}
  const reviewer='bp-review-'+randomUUID().replaceAll('-','')
  const scope=plan?'methods':'data'
  const target=review ? ev.captureReviewTarget({workspace,goalId:goal.id,revision:1,
    producer:'experimentalist',text:payload.draft,files:[],inputs:[]}) : undefined
  const assigned=review ? (await ledger.dispatchReview(goal,target.version,prompt,[{scope,reviewer}]))[0]
    : await ledger.dispatch('principal',parentAgent,prompt,{goal})
  check(assigned.status==='pending')
  let called=false, answer, finished
  const manager=new SubagentManager({
    sessionId,dataRoot:dir,stateDir:join(dir,'state'),workspaceDir:workspace,
    persistentDir:join(dir,'scratch'),bus:new EventBus(),persist:false,maxConcurrency:1,timeoutMs:155000,
    onChanged:()=>{},onUsage:()=>{},onRunFinished:r=>{finished=r.status},
    runWithProviderCapacity:async fn=>fn(),
    createChildSession:async ({profile:child,submitTool})=>{
      check(child.name===profile && submitTool.name==='submit_result')
      return {
        subscribe:()=>()=>{},dispose:()=>{},abort:async()=>{},
        async prompt(rendered){
          // The runtime wrapper contains private bookkeeping paths. Forward only
          // the exact approved text from the dispatched task's context.
          check(!called && rendered.includes(assigned.content))
          called=true
          answer=await once({role,prompt:assigned.content})
          const ack=await submitTool.execute({outcome:'completed',summary:answer})
          check(!ack.isError)
        },
      }
    },
  })
  const [child]=await manager.runBatch({parentAgent,rootRunId:assigned.id,context:assigned.content,
    tasks:[{profile,task:'Review only the supplied context. Return one structured response.',workspaceMode:'isolated',max_steps:2}]})
  check(called && finished==='ok' && child.status==='succeeded' && child.summary===answer.trim())
  const receipt={runtime:pkg.version,role,taskId:assigned.id,childId:child.childId,profile,
    inputHash:sha(prompt),outputHash:sha(answer),sessionId}
  if (review) {
    const result=JSON.parse(answer)
    check(['accept','revise'].includes(result.decision) && typeof result.note==='string' && result.note.trim() && result.note.length<=600)
    check(ev.checkReviewTarget(workspace,target,payload.draft))
    const reply={scope,version:target.version,verdict:result.decision==='accept'?'PASS':'REVISE',evidence:[result.note],unchecked:[]}
    await ledger.complete(assigned.id,reviewer,JSON.stringify(reply))
    const summary=ev.aggregateReview({workspace,goalId:goal.id,revision:1,target,text:payload.draft,scopes:[scope],
      assignments:[{taskId:assigned.id,reviewer,scope}],tasks:ledger.list()})
    check(summary.status===(result.decision==='accept'?'passed':'revise'))
    receipt.reviewVersion=target.version
    receipt.reviewStatus=summary.status
  } else await ledger.complete(assigned.id,parentAgent,child.summary)
  check(ledger.get(assigned.id).status==='replied')
  return {answer,receipt}
}

async function main() {
  const dir=mkdtempSync(join(tmpdir(),'bp-role-'))
  try {return await run(dir)}
  finally {rmSync(dir,{recursive:true,force:true})}
}
main().then(r=>process.stdout.write(JSON.stringify(r)+'\n')).catch(()=>{
  process.stderr.write('BrainPilot role could not be verified.\n')
  process.exitCode=1
})
