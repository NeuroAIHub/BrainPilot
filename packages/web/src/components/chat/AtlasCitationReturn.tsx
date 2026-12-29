import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {FileText,ChevronDown} from "lucide-react";
import type {ChatMessage} from "../../contracts/backend";
import {draftStore} from "../../contexts/draftStore";
import {AtlasCitationLocate} from "./AtlasCitationLocate";
import {CitationText} from "./AtlasCitationCards";
import {workspaceReferenceStore,splitDraftPayload} from "./workspaceReferences";
import {splitCitations,type AtlasCitation} from "./atlasCitationState";
import {readDraft,writeDraft,forgetDraft,readSent,writeSent,subscribeSent,resetReferences} from "./atlasReferenceIndex";
import "./atlasCitationReturn.css";

export type CitationOwner={owner:string;sandbox:string;active:boolean};

// A live owner only exists inside the already authorized desktop workspace.
// The underlying draft remains plain, including while an async read is running.
export function useCitationOwner(user?:string,sandbox?:string,scope?:string|null,enabled=false){
 const owner=useMemo<CitationOwner|undefined>(()=>
   enabled&&user&&user!=="local"&&user!=="user"&&sandbox?{owner:user,sandbox,active:false}:undefined,
   [user,sandbox,enabled]);
 const last=useRef<CitationOwner>();
 const known=useRef(new Set<string>());
 useLayoutEffect(()=>{
   const previous=last.current;
   if(previous&&(previous.owner!==user||previous.sandbox!==sandbox)){
     known.current.clear();
     resetReferences();
   }
   last.current=owner??previous;
   if(!owner)return;
   owner.active=true;
   const detach=draftStore.observeCitations((id,raw,cards)=>{
     if(!cards.length){
       if(known.current.delete(id))void forgetDraft(owner.owner,owner.sandbox,id);
       return;
     }
     known.current.add(id);
     const revision=draftStore.revision(id);
     // Workspace chips may be updated in the same edit after the text write.
     queueMicrotask(()=>{
       if(!owner.active||draftStore.revision(id)!==revision||draftStore.getCitations(id)!==cards)return;
       const {body,matched}=splitDraftPayload(raw,workspaceReferenceStore.get(id));
       if(!matched)return void forgetDraft(owner.owner,owner.sandbox,id);
       void writeDraft(owner.owner,owner.sandbox,id,raw,cards,body);
     });
   });
   return ()=>{
     owner.active=false;
     detach();
     draftStore.revealCitations();
   };
 },[owner,sandbox,user]);
 useLayoutEffect(()=>{
   if(!scope||!owner||draftStore.getCitations(scope).length)return;
   const raw=draftStore.get(scope);
   if(!raw)return;
   const revision=draftStore.revision(scope);
   const refs=workspaceReferenceStore.get(scope);
   const {body,matched}=splitDraftPayload(raw,refs);
   if(!matched)return;
   known.current.add(scope);
   let current=true;
   void readDraft(owner.owner,owner.sandbox,scope,raw,body).then(cards=>{
     if(!current||!owner.active||workspaceReferenceStore.get(scope)!==refs)return;
     draftStore.restoreCitations(scope,raw,revision,cards);
   });
   return ()=>{current=false;};
 },[owner,scope]);
 return owner;
}

// Only a confirmed, intact suffix supplies the first-turn title. The caller
// passes all of the content to sendPrompt and the usual title limit still runs.
export function citationTitle(content:string,cards:readonly AtlasCitation[]){
 if(!cards.length||!cards.every(card=>card.source))return;
 const {matched,text}=splitCitations(content,cards);
 if(matched)return text.trim()||cards[0].title;
}

export function recordSent(target:CitationOwner,session:string,id:string,content:string,cards:readonly AtlasCitation[]){
 if(!target.active||!cards.length||!splitCitations(content,cards).matched)return;
 void writeSent(target.owner,target.sandbox,session,id,content,cards);
}

type Props={owner?:CitationOwner;sessionId?:string;message:ChatMessage;zh:boolean;children:ReactNode};
type Result={owner:CitationOwner;sessionId:string;id:string;content:string;cards:readonly AtlasCitation[]};
export function AtlasCitationHistory({owner,sessionId,message,children,zh}:Props){
 const {id,content}=message;
 const [hit,show]=useState<Result>();
 const plain=message.role==="user"&&!message.streaming&&!message.partial&&(!message.kind||message.kind==="text")&&
   (!message.agent||message.agent==="user");
 useEffect(()=>{
   if(!plain||!owner||!sessionId||!id||!content)return;
   let active=true,request=0;
   function load(target:CitationOwner,scope:string){
     const number=++request;
     void readSent(target.owner,target.sandbox,scope,id,content).then(cards=>{
       if(active&&target.active&&request===number){
        show(cards.length?{owner:target,sessionId:scope,id,content,cards}:undefined);
       }
     });
   }
   const stop=subscribeSent((account,workspace,scope,messageId)=>{
     if(account===owner.owner&&workspace===owner.sandbox&&scope===sessionId&&messageId===id)load(owner,sessionId);
   });
   load(owner,sessionId);
   return ()=>{active=false;stop();};
 },[owner,sessionId,id,content,plain]);
 if(!plain||!hit||!owner?.active||hit.owner!==owner||hit.sessionId!==sessionId||hit.id!==id||hit.content!==content)
   return <>{children}</>;
 const split=splitCitations(content,hit.cards);
 if(!split.matched||!split.cards.length)return <>{children}</>;
 return <SentReferences key={id} messageId={id} content={content} question={split.text} cards={split.cards} zh={zh}/>;
}

function SentReferences({question,cards,zh,messageId,content}:{content:string;messageId:string;question:string;cards:readonly AtlasCitation[];zh:boolean}){
 const [expanded,open]=useState<AtlasCitation>();
 const current=useRef<HTMLButtonElement|null>(null);
 // Only an explicit expansion can move this scroll container. A newly
 // delivered reply, a restore, or a redraw of another row must not do so.
 useLayoutEffect(()=>{
   const trigger=current.current;
   if(!expanded||!trigger||!trigger.isConnected)return;
   const stack=trigger.closest<HTMLElement>(".message-stack");
   const entry=trigger.closest(".atlas-history-entry");
   const bubble=trigger.closest(".atlas-history");
   if(!stack||!entry||!bubble)return;
   const frame=stack.getBoundingClientRect();
   const top=frame.top+stack.clientTop, bottom=top+stack.clientHeight;
   const article=bubble.getBoundingClientRect(), part=entry.getBoundingClientRect();
   const target=article.height<=stack.clientHeight?article:part;
   if(target.bottom>bottom)stack.scrollTop+=Math.ceil(Math.min(target.bottom-bottom,target.top-top));
   else if(target.top<top)stack.scrollTop-=Math.ceil(top-target.top);
 },[expanded]);
 return <div className="message-bubble atlas-history" onKeyDown={event=>{
   if(expanded&&event.key==="Escape"&&!event.nativeEvent.isComposing){
     event.preventDefault();event.stopPropagation();open(undefined);current.current?.focus();
   }
 }}>
  {question&&<div className="atlas-history-question">{question}</div>}
  <div className="atlas-history-list" role="group" aria-label={zh?"脑图引用":"Public map citations"}>
   {cards.map((card,i)=>{
    const selected=expanded===card;
    return <div className="atlas-history-entry" key={i}>
     <div className="atlas-history-line"><button type="button" aria-expanded={selected} onClick={event=>{
       current.current=event.currentTarget;open(selected?undefined:card);
     }}>
       <FileText size={15} aria-hidden="true"/>
       <span><b>{card.title}</b><span>{card.detail}</span></span>
       <ChevronDown size={14} aria-hidden="true"/>
     </button>
     <AtlasCitationLocate {...{card,zh,messageId,content}}/></div>
     {selected&&<CitationText text={card.text}/>}
    </div>;
   })}
  </div>
 </div>;
}
