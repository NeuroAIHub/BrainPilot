import {useLayoutEffect,useRef} from "react";
import {draftStore} from "../../contexts/draftStore";
import {attachmentStore} from "./attachmentScopes";
import {measurements} from "./measurements";
import {composeDraftPayload,splitDraftPayload,workspaceReferenceStore} from "./workspaceReferences";
export type CitationTarget={scope:string|null;blocked:boolean;slot:HTMLElement;toChat?:()=>void};
type Receipt={apply:()=>boolean};
import {addCitation,composeCitations,splitCitations,type AtlasCitation} from "./atlasCitationState";

// A receipt belongs to one explicit preview.
export function useCitationReceipt(target:CitationTarget|undefined,onClose:(focus?:boolean)=>void) {
 const live=useRef(target);
 useLayoutEffect(()=>{live.current=target;return ()=>{live.current=undefined;};},[target]);
 return (summary:string,card:AtlasCitation):Receipt|null=>{
  const scope=target?.scope;
  if(!scope||target.blocked||!target.slot.isConnected||!summary)return null;
  const original=draftStore.get(scope), refs=workspaceReferenceStore.get(scope);
  const stored=splitDraftPayload(original,refs);
  const cards=draftStore.getCitations(scope);
  const {text:body,matched}=splitCitations(stored.body,cards);
  if(!stored.matched||!matched||body.includes(summary)||card.text!==summary)return null;
  const addition=addCitation(stored.body,cards,card);
  if(!addition)return null;
  const attachmentNames=JSON.stringify(attachmentStore.get(scope));
  const selection=measurements().current;
  let pending=true;
  return {apply(){
   const now=live.current;
   if(!pending||!now||now.scope!==scope||target.slot!==now.slot||now.blocked||!now.slot.isConnected||
    !navigator.onLine||original!==draftStore.get(scope)||cards!==draftStore.getCitations(scope)||refs!==workspaceReferenceStore.get(scope)||
    attachmentNames!==JSON.stringify(attachmentStore.get(scope))||selection!==measurements().current)return false;
   const input=document.getElementById("prompt-input") as HTMLTextAreaElement|null;
   if(!now.toChat&&(!input||input.value!==body||input.disabled||input.readOnly))return false;
   pending=false;
   const text=body;
   const next=addition.cards;
   draftStore.setWithCitations(scope,composeDraftPayload(composeCitations(text,next),refs),next);
   now.toChat?.();
   onClose(false);
   requestAnimationFrame(()=>{
    const editor=document.getElementById("prompt-input") as HTMLTextAreaElement|null;
    if(!editor || (input && editor!==input)||editor.value!==text||!now.slot.isConnected)return;
    editor.focus({preventScroll:true});
    editor.setSelectionRange(text.length,text.length);
   });
   return true;
  }};
 };
}
