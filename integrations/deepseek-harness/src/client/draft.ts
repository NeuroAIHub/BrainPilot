// The public session and conversation services are optional. Use the same
// append operation as DSH's queue dock. Never write to the DOM or submit.
type Session = {id:string; retainedBy:{mainView?:number}}
type InputState = {
  draft:string; draftRev:number; phase:string
  attachmentIds:readonly unknown[]; occurrences:readonly unknown[]
}
type Editor = {state:{getSnapshot():InputState};canInsertReferences():boolean}
type Input = {
  for(scope:Services):Editor
  requestDraftInitialization(binding:object,options:{prompt:string;whenDraftExists:'append'}):string
}
type Sessions = {
  list:{getSnapshot():{byId:Record<string,Session>};subscribe(listener:()=>void):()=>void}
  binding(id:string):object|undefined
  scope(id:string):Services|undefined
}
type Services={get(name:string):unknown}

export interface DraftAction {
  readonly sessionId:string
  readonly existing:boolean
  valid():boolean
  append(text:string):boolean
  watch(invalidate:()=>void):()=>void
}

export function captureDraft(host:Services,composing:()=>boolean=()=>false):DraftAction|undefined {
  try {
    if(composing())return
    const sessions = host.get('sessions') as Sessions
    const current = (source:Sessions) => {
      const visible = Object.values(source.list.getSnapshot().byId).filter(x=>(x.retainedBy.mainView??0)>0)
      return visible.length===1?visible[0]?.id:undefined
    }
    const id=current(sessions)
    if(!id)return
    const binding=sessions.binding(id)
    const scope=sessions.scope(id)
    if(!binding||!scope)return
    const conversation=scope.get('conversation') as {input:Input}
    const input=conversation.input
    const editor=input.for(scope)
    const {draftRev,draft}=editor.state.getSnapshot()
    if(!Number.isInteger(draftRev))return
    let invalid=false
    const valid=()=>{
      if(invalid)return false
      try {
        const s=editor.state.getSnapshot()
        // Cordis wraps each service read. Compare retained bindings and the
        // concrete per-session input, never service proxy object identity.
        const live=host.get('sessions') as Sessions
        const now=live.scope(id)
        const active=now?.get('conversation') as {input:Input}|undefined
        invalid=composing()||current(live)!==id||live.binding(id)!==binding||!now||active?.input.for(now)!==editor||s.draftRev!==draftRev||
          s.phase!=='plain'||s.attachmentIds.length!==0||s.occurrences.length!==0||!editor.canInsertReferences()
      }catch{invalid=true}
      return !invalid
    }
    if(!valid())return
    return {
      sessionId:id,existing:draft.length>0,valid,
      append(text){
        if(!text.trim()||!valid())return false
        try{if(editor.state.getSnapshot().draft.includes(text))return false}catch{return false}
        invalid=true
        try{return input.requestDraftInitialization(binding!,{prompt:text,whenDraftExists:'append'})==='applied'}
        catch{return false}
      },
      watch(invalidate){
        try {
          const check=()=>{if(!valid())invalidate()}
          const stop=sessions.list.subscribe(check)
          check()
          return ()=>stop()
        }catch{invalid=true;invalidate();return ()=>{}}
      },
    }
  }catch{return}
}
