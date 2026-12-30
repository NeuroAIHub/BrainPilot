import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, lstatSync, mkdtempSync, rmSync, realpathSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Duplex } from 'node:stream'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm'
import type { Receipt } from '../brainpilot/tasks/contract.js'

export type Role = Receipt['role']
export type RoleAnswer = { answer: string; receipt: Receipt }
export interface TaskBridge {
  model: string
  ask(role: Role, prompt: string, signal: AbortSignal): Promise<RoleAnswer>
}
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
function check(value: unknown): asserts value {
  if (!value) throw new Error('Research provider unavailable')
}

function runtimeRoot() {
  const root = process.env.BRAINPILOT_RUNTIME_ROOT
  if (!root || !isAbsolute(root) || realpathSync(root) !== root) return
  const stat = lstatSync(root)
  if (!stat.isDirectory() || stat.mode & 0o022) return
  const p = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  if (p.name === '@brainpilot/runtime' && p.version === '0.4.1') return root
}

function modelOf(ctx: Context) {
  const selection: unknown = ctx.get('agentDefaultModel')?.currentSelection()
  if (!selection || typeof selection !== 'object' || !('provider' in selection) || !('model' in selection)) return
  const {provider, model} = selection
  if (typeof provider !== 'string' || typeof model !== 'string' ||
      ![provider, model].every(v=>/^[\w./:@-]{1,128}$/.test(v))) return
  return {provider, model}
}

// Every role gets one fresh request, without a Session, chat history, files or tools.
async function generate(ctx: Context, identity: string, prompt: string, signal: AbortSignal) {
  const chosen = modelOf(ctx)
  const llm = ctx.get('llm')
  check(llm && chosen && chosen.provider + '/' + chosen.model === identity)
  signal.throwIfAborted()
  let answer = ''
  let complete = false
  for await (const chunk of llm.stream({
    ...chosen, messages: [{role:'user',content:[{type:'text',text:prompt}]}],
    maxTokens: 2048, signal,
  })) {
    signal.throwIfAborted()
    if (chunk.type === 'text-delta') answer += chunk.text
    if (chunk.type === 'finish') complete = chunk.reason.kind === 'stop'
    check(chunk.type !== 'tool-call-delta' && answer.length <= 16_384)
  }
  check(complete && answer.trim())
  return answer
}

export function taskBridge(ctx: Context, root: string): TaskBridge | undefined {
  try {
    const runtime = runtimeRoot()
    const selected = modelOf(ctx)
    if (!runtime || !selected || !ctx.get('llm')) return
    const model = selected.provider + '/' + selected.model
    const runner = fileURLToPath(new URL('../scripts/brainpilot-tasks/runner.mjs', import.meta.url))
    check(lstatSync(runner).isFile())
    return {
      model,
      async ask(role, prompt, signal) {
        signal.throwIfAborted()
        check(runtime === runtimeRoot() && prompt.length < 96_000)
        const home = mkdtempSync(join(root,'worker-'))
        try {
          return await runChild(runner, home, runtime, role, prompt, signal,
            childSignal => generate(ctx, model, prompt, childSignal))
        } finally {
          rmSync(home,{recursive:true, force:true})
        }
      },
    }
  } catch {
    return undefined
  }
}

async function runChild(runner: string, home: string, runtime: string, role: Role, prompt: string,
  signal: AbortSignal, infer: (signal: AbortSignal)=>Promise<string>) {
  const child = spawn(process.execPath,[runner], {
    stdio:['pipe','pipe','ignore','pipe'], cwd:home,
    env: { HOME:home, TMPDIR:home, BRAINPILOT_ROLE_FD:'3', BRAINPILOT_RUNTIME_ROOT:runtime },
  })
  const pipe = child.stdio[3]
  const lifetime = new AbortController()
  const link = AbortSignal.any([signal,lifetime.signal])
  const sent = JSON.stringify({ role, prompt })
  let handled = false
  let out = ''
  let query = ''
  let pending: Promise<void> | undefined
  let killTimer: NodeJS.Timeout | undefined
  const cancel = () => {
    if (child.exitCode === null && child.signalCode === null && !killTimer) {
      child.kill('SIGTERM')
      killTimer = setTimeout(()=>child.kill('SIGKILL'),2000)
    }
  }
  const fail = () => lifetime.abort()
  const exited = new Promise<number|null>(resolve=>{
    child.on('error',fail)
    child.once('close',resolve)
  })
  link.addEventListener('abort',cancel,{once:true})
  try {
    check(pipe instanceof Duplex && child.stdout && child.stdin)
    pipe.on('error',fail)
    pipe.setEncoding('utf8')
    pipe.on('data',(part:string)=>{
      query+=part
      if (handled || query.length>sent.length+1 || link.aborted) return fail()
      if (!query.includes('\n')) return
      if (query!==sent+'\n') return fail()
      handled=true
      pending = infer(link).then(answer=>{
        if (!link.aborted) pipe.write(JSON.stringify({answer})+'\n')
      }).catch(fail)
    })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',(part:string)=>{out+=part;if (out.length>65_536) fail()})
    child.stdin.on('error',fail)
    child.stdin.end(sent+'\n')
    if (link.aborted) cancel()
    const code = await exited
    if (!handled || code!==0) fail()
    await pending
    link.throwIfAborted()
    const value = JSON.parse(out) as RoleAnswer
    check(typeof value.answer==='string' && value.receipt.runtime==='0.4.1' && value.receipt.role===role
      && value.receipt.inputHash===digest(prompt) && value.receipt.outputHash===digest(value.answer))
    return value
  } finally {
    fail()
    await exited
    await pending
    clearTimeout(killTimer)
    link.removeEventListener('abort',cancel)
  }
}
