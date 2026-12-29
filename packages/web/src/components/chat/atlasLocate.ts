import {createContext} from "react";
import {draftStore} from "../../contexts/draftStore";
import {workspaceReferenceStore,splitDraftPayload} from "./workspaceReferences";
import {splitCitations,type AtlasCitation} from "./atlasCitationState";
import type {CitationOwner} from "./AtlasCitationReturn";
import {readSent} from "./atlasReferenceIndex";

export type LocateRequest={
 card:AtlasCitation;
 origin:HTMLButtonElement;
 scope:string;
 owner:CitationOwner;
 signal:AbortSignal;
 fromDraft:boolean;
 current:()=>boolean;
 verify:()=>Promise<boolean>;
};
export type LocateHost={scope:string;owner:CitationOwner;open:(request:LocateRequest)=>void};
export const LocateContext=createContext<LocateHost|null>(null);

export function hasVertex(card:AtlasCitation){
 const source=card.source;
 return !!source&&typeof source.zh==="boolean"&&/^\d+$/.test(source.id)
   &&source.vertex!==null&&Number.isInteger(source.vertex)&&source.vertex>=0&&source.vertex<20484;
}

// This request never becomes a route or a serialized message. Only the live
// rendered control can create one and any replacement invalidates it.
export function requestFor(host:LocateHost,card:AtlasCitation,origin:HTMLButtonElement,signal:AbortSignal,
  sent?:{id:string;content:string}):LocateRequest{
 const {owner,scope}=host;
 const revision=draftStore.revision(scope);
 const current=()=>owner.active&&origin.isConnected&&!signal.aborted&&hasVertex(card)
   &&(!!sent||draftStore.revision(scope)===revision);
 return {origin,scope,card,owner,current,signal,fromDraft:!sent,async verify(){
   if(!current())return false;
   if(!sent){
     const raw=draftStore.get(scope);
     const stored=splitDraftPayload(raw,workspaceReferenceStore.get(scope));
     return stored.matched&&splitCitations(stored.body,draftStore.getCitations(scope)).cards.includes(card);
   }
   const verified=await readSent(owner.owner,owner.sandbox,scope,sent.id,sent.content);
   return current()&&verified.some(candidate=>candidate.text===card.text&&
     candidate.source?.id===card.source?.id&&candidate.source?.zh===card.source?.zh&&
     candidate.source?.vertex===card.source?.vertex);
 }};
}
