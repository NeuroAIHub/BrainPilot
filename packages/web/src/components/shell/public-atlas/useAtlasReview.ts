import {useLayoutEffect,useMemo,useRef} from "react";
import {useSessions} from "../../../contexts/SessionContext";
import {useAuth} from "../../../contexts/AuthContext";
import {useSandbox} from "../../../contexts/SandboxContext";
import {useMeasurements} from "../../chat/measurements";
import {useCitationReceipt} from "../../chat/useCitationReceipt";
import {mayOpenLab} from "../labAccess";
import {draftStore} from "../../../contexts/draftStore";
import type { Ticket } from "./MapBrowser";
import type {AtlasCitation} from "../../chat/atlasCitationState";
export type AtlasProps={zh:boolean;fromDraft?:boolean;close:()=>void;denied:()=>void};
export function useAtlasReview({close,denied,fromDraft}:AtlasProps){
 const {scope,sending,incoming,offer}=useMeasurements();
 const {currentSession,isDraft,isSending,isConnected,currentView,historyLoadError}=useSessions();
 const {currentSandbox}=useSandbox();
 const {user}=useAuth();
 const owner=useMemo(()=>({}),[currentSandbox?.id,user?.id,scope]);
 const active=useRef(owner);
 const signal=useRef<AbortController>();
 const accepted=useRef(false);
 const blocked=!!(sending||incoming||offer||isSending||historyLoadError||!currentSandbox||
   (!isDraft&&(!isConnected||!currentSession||scope!==currentSession.id)));
 const createReceipt=useCitationReceipt({scope,blocked,slot:document.body,
   ...(currentView==="chat"?{}:{toChat:()=>{}})},close);
 useLayoutEffect(()=>{
   active.current=owner;
   accepted.current=false;
   return ()=>{active.current={};signal.current?.abort();};
 },[owner]);
 function review(card:AtlasCitation):Ticket|null{
   const receipt=createReceipt(card.text,card);
   if(!receipt)return null;
   return {async apply(external){
     if(active.current!==owner||accepted.current)return false;
     accepted.current=true;
     const ctrl=signal.current=new AbortController();
     const ok=await mayOpenLab(ctrl.signal);
     if(active.current!==owner)return false;
     if(ctrl.signal.aborted||external.aborted||document.hidden){accepted.current=false;return false;}
     if(!ok){denied();return false;}
     const used=receipt.apply();
     if(!used)accepted.current=false;
     return used;
   }};
 }
 return fromDraft&&scope?Object.assign(review,{
   alreadyAdded:(text:string)=>draftStore.getCitations(scope).some(card=>card.text===text),
 }):review;
}
