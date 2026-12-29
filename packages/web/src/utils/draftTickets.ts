/** Receipts identify staged uploads, not users. No file content or message is stored here. */
export interface DraftAttachment {name:string; size:number; receipt:string}
interface Attempt { draftId:string; fingerprint:string }
type State={owner:string; scope:string; files:DraftAttachment[]; attempt?:Attempt};
const key="bp.web.draftReceipts.v1";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const nameKey=(value:string)=>value.normalize("NFC").toLowerCase();
export function draftFilename(name:string){
  return !!name && name===name.trim() && !name.startsWith(".") && !name.endsWith(".") &&
    !/[\\/:\p{Cc}\p{Cf}]/u.test(name) && new TextEncoder().encode(name).byteLength<=255;
}
export function validTicket(x:unknown): x is DraftAttachment {
  const f=x as DraftAttachment;
  return !!f && typeof f.name==="string" && draftFilename(f.name) && Number.isSafeInteger(f.size) && f.size>=0
    && typeof f.receipt==="string" && uuid.test(f.receipt);
}
export function sameTicket(a:DraftAttachment,b:unknown){
  return validTicket(b)&&a.name===b.name&&a.size===b.size&&a.receipt===b.receipt;
}
export function listForDraft(names:readonly string[],files:readonly DraftAttachment[]){
  const rows=names.map(name=>files.find(f=>f.name===name));
  if (names.length>20 || new Set(names.map(nameKey)).size!==names.length || !rows.every(validTicket)
    || new Set(rows.map(f=>f.receipt)).size!==names.length)return;
  return rows;
}
let state:State|undefined;
let init:Promise<void>|undefined;
let durable=false;
let didSeparate=false;
function persist() {
  if(!state || !durable)return;
  try {sessionStorage.setItem(key,JSON.stringify(state));}
  catch {durable=false;}
}
function claim(owner:string) {
  // A duplicated tab can inherit a copy of sessionStorage. Hold one lock per
  // tab family; an opener must never inherit the original tab's active receipts.
  return new Promise<boolean>(resolve=>{
    void navigator.locks.request("brainpilot-draft-"+owner,{ifAvailable:true},lock=>{
      if(!lock){resolve(false);return;}
      resolve(true);
      return new Promise<void>(release=>window.addEventListener("pagehide",e=>{
        if(!e.persisted)release();
      },{once:true}));
    }).catch(()=>resolve(false));
  });
}
async function fingerprintOf(text:string){
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text)));
  return Array.from(digest,b=>b.toString(16).padStart(2,"0")).join("");
}
async function initialize(scope:string){
  let prior:State|undefined;
  try {prior=JSON.parse(sessionStorage.getItem(key)??"null")??undefined;}catch{/* private window */}
  const previous=prior && uuid.test(prior.owner) && Array.isArray(prior.files) && prior.files.every(validTicket);
  const reload=performance.getEntriesByType("navigation").some(e=>(e as PerformanceNavigationTiming).type==="reload");
  const locks=!!navigator.locks?.request;
  if (previous && prior && reload && locks
    && prior.scope===await fingerprintOf(JSON.stringify([scope,prior.owner])) && await claim(prior.owner)) {
    const files=prior.files.map(({name,size,receipt})=>({name,size,receipt}));
    const attempt=prior.attempt;
    state={owner:prior.owner,scope:prior.scope,files};
    if(attempt && uuid.test(attempt.draftId) && /^[a-f0-9]{64}$/.test(attempt.fingerprint))
      state.attempt={draftId:attempt.draftId,fingerprint:attempt.fingerprint};
    durable=true;
  } else {
    didSeparate=!!(previous && prior && (prior.files.length || prior.attempt));
    const owner=crypto.randomUUID();
    state={owner,scope:await fingerprintOf(JSON.stringify([scope,owner])),files:[]};
    durable=locks&&await claim(state.owner);
  }
  persist();
}
export const draftTickets={
  // Rendering outside a browser has no tab to own a draft. Do not cache a
  // failed bind or start an asynchronous fingerprint without that owner.
  bind:(scope:string)=>typeof window==="undefined"
    ? Promise.reject(new Error("Drafts require a browser tab"))
    : init??=initialize(scope),
  ready:async()=>{if(!init)throw new Error("Waiting for draft identity");await init;},
  canReload:()=>durable,
  separate:()=>didSeparate,
  pending:()=>!!state?.attempt,
  files:()=>state?.files.slice()??[],
  get:(name:string)=>state?.files.find(f=>f.name===name),
  register(f:DraftAttachment){
    if(!state || !validTicket(f) || state.files.length>=20 || state.files.some(a=>nameKey(a.name)===nameKey(f.name)))throw new Error("Invalid draft item");
    state.files.push({name:f.name,size:f.size,receipt:f.receipt});
    persist();
  },
  forget(f:DraftAttachment){
    if(!state)return;
    state.files=state.files.filter(x=>!sameTicket(x,f));
    persist();
  },
  async attempt(body:object){
    if(!state)throw new Error("Draft not ready");
    const fingerprint=await fingerprintOf(JSON.stringify(body));
    if(state.attempt && fingerprint!==state.attempt.fingerprint)return;
    state.attempt??={draftId:crypto.randomUUID(),fingerprint};
    persist();
    return state.attempt.draftId;
  },
  finish(){
    if(state){delete state.attempt;persist();}
  },
};
