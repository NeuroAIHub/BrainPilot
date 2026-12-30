import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-user-approval'
import { exact, safeText } from '../brainpilot/tasks/paired.js'

interface Proposal { id: string; question: string; expires: number }
export class Proposals {
  private pending = new Map<string,Proposal>()
  private inProgress = new Set<string>()
  private turns = new WeakMap<object,number>()

  constructor(private readonly now:()=>number=Date.now) {}

  private current(sessionId:string) {
    for(const [id,p] of this.pending) if(p.expires<=this.now())this.pending.delete(id)
    return this.pending.get(sessionId)
  }

  handle(p:Record<string,unknown>) {
    const session=p.sessionId
    if(typeof session!=='string'||!session||session.length>180) return {}
    const found=this.current(session)
    if(p.action==='proposal') return found?{proposal:{...found}}:{}
    return {dismissed:Boolean(found && found.id===p.id && this.pending.delete(session))}
  }

  register(ctx:Context) {
    const name='brainpilot_propose_study'
    ctx.tools.register({
      name,
      description:'Only if the user asks to carry a plain study question to BrainPilot Lab: request approval to leave one temporary proposal in this conversation. Never include files, identifiers or commands. This does not start research, spend a research call or provide results. Never retry a refusal.',
      parameters:{type:'object',required:['question'],additionalProperties:false,properties:{
        question:{type:'string',description:'Plain research question only, maximum 600 characters.'},
      }},
      output:{schema:{type:'string'},render:(_args,v)=>[{type:'text',text:String(v)}]},
      async execute(input,exec){
        const denied='No proposal saved. No task started. Do not retry.'
        if(!exact(input,['question'])||!safeText(input.question,600)||/((?:^|\s)(?:~?\/|[A-Za-z]:)|\.\.\/|\$\(|`)/u.test(input.question)||!exec.agent?.session||exec.parent)return denied
        return submit(input.question,exec)
      },
    })
    const self=this
    async function submit(question:string,exec:import('@deepseek-ai/dsh-tools').ToolRunContext){
      const denied='No proposal saved. No task started. Do not retry.'
      const agent=exec.agent
      if(!agent||!ctx.get('connection'))return denied
      const session=agent.session
      const turn=()=>ctx.get('agents')?.turnBoundaryOf(session).openTurnStartSeq
      const seq=turn()
      const approval=ctx.get('approval')
      if(!approval||seq==null||!session.id||self.turns.get(session)===seq||
         self.inProgress.has(session.id)||self.current(session.id)||self.pending.size>=100)return denied
      self.turns.set(session,seq)
      self.inProgress.add(session.id)
      try{
        const answer=await approval.request({agent,toolName:name,callId:exec.callId,signal:exec.signal,
          reason:'将以下问题作为临时提议送到研究台？不提交任务，不运行模型。 Save this question for review only?\n'+question})
        if(answer!=='allowed-once'||exec.signal.aborted||turn()!==seq)return denied
        self.pending.set(session.id,{id:randomUUID(),question:question.trim(),expires:self.now()+600000})
        return 'Question held for review for 10 minutes. Open BrainPilot Lab → Research tasks from this conversation to review it. No research task started.'
      }catch{return denied}
      finally{self.inProgress.delete(session.id)}
    }
  }
}
