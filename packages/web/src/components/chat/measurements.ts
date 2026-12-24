import {eventWindows,windowLine,windowRelation} from "./eventWindows";
import {useSyncExternalStore} from "react";
import {permitted} from "../shell/labAccess";
import {describe,relation} from "./summary-v5.js";

type Peer = {
  local?: boolean; channel?: MessagePort; deadline: number; ready: boolean; timer: number;
  seen: Set<string>; stopped: boolean;
};
export type Selection = Readonly<{id:string; peer:Peer; summary:string; label:string; value:unknown}>;
export type Measurement = Readonly<{
  items:readonly Selection[];
  lines:readonly string[];
  relationship:string; comparison?:ReturnType<typeof eventWindows>;
  summary:string;
}>;
function group(a:Selection,b?:Selection,comparison?:ReturnType<typeof eventWindows>):Measurement {
  const items=Object.freeze(b?[a,b]:[a]);
  const lines=Object.freeze(b?[
    "A · "+(comparison?windowLine(a.value,comparison,true):a.summary),
    "B · "+(comparison?windowLine(b.value,comparison,false):b.summary)
  ]:[a.summary]);
  const relationship=comparison?windowRelation(comparison,(a.value as {kind:string}).kind==="signal"):
    b?relation(a.value,b.value):"";
  return Object.freeze({items,lines,relationship,comparison,summary:[...lines,relationship].filter(Boolean).join("\n")});
}
export type PublicView = Readonly<{peer:Peer; resume?:unknown}>;
type State = {
  localPeer?:Peer; localOpen?:boolean; publicView?:PublicView; offer?:Measurement;
  scope:string|null; current?:Measurement; incoming?:Selection; history:ReadonlyMap<string,Measurement>;
  expired:ReadonlySet<Selection>; notice?:string; sending?:boolean;
};
const empty = (scope:string|null):State => ({scope,history:new Map(),expired:new Set()});
let state=empty(null);
let sandbox:string|undefined;
const peers=new Set<Peer>();
const listeners=new Set<()=>void>();
function update(change:Partial<State>){
  state={...state,...change};
  listeners.forEach(fn=>fn());
}
export const measurements=()=>state;
export const useMeasurements=()=>useSyncExternalStore(
  subscribe, measurements, measurements
);
function subscribe(listener:()=>void){
  listeners.add(listener);
  return ()=>{listeners.delete(listener);};
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function exact(value:Record<string,unknown>,keys:string[]){
  return Object.keys(value).length===keys.length&&keys.every(key=>Object.prototype.hasOwnProperty.call(value,key));
}
function post(peer:Peer, msg:object) {
  if(!peer.stopped) peer.channel?.postMessage(msg);
}
function live(peer:Peer){
  return !peer.stopped && peers.has(peer) && Date.now()<peer.deadline;
}
const pending=new Map<string,{item:Selection;resolve:(ok:boolean)=>void}>();
const restoring=new Map<Peer,{item:Selection;resolve:(ok:boolean)=>void}>();
function stored(){
  return [state.current,...state.history.values()].flatMap(group=>group?.items??[]);
}
function expire(peer:Peer,id?:string){
  const matches=(m?:Selection)=>m?.peer===peer&&(!id||id===m.id);
  for(const req of pending.values())if(matches(req.item))req.resolve(false);
  const jump=restoring.get(peer);
  if(jump&&matches(jump.item))jump.resolve(false);
  const offer=state.offer;
  if(offer?.items.some(matches)){
    respondPair(offer,false);
    update({offer:undefined});
  }
  const expired=new Set(state.expired);
  for(const m of stored())if(matches(m))expired.add(m);
  update({expired,incoming:matches(state.incoming)?undefined:state.incoming,
    ...(state.current?.items.some(matches)&&!state.sending?{notice:undefined}:{})});
}
function stop(peer:Peer) {
  if(peer.stopped)return;
  post(peer,{type:"end"});
  peer.stopped=true;clearTimeout(peer.timer);
  peer.channel?.close();peers.delete(peer);
  expire(peer);
  if(peer===state.localPeer)update({localPeer:undefined,localOpen:false});
  if(peer===publicPeer){
    publicPeer=undefined;lastValue=undefined;
    update({publicView:undefined,...(state.offer?.items[0].peer===peer?{offer:undefined}:{})});
  }
}
export function revokeAccess(){for(const peer of peers)stop(peer);}
export function bindMeasurements(scope:string|null,sandboxId?:string){
  if(scope===state.scope&&sandbox===sandboxId)return;
  revokeAccess();sandbox=sandboxId;
  update({...empty(scope),current:undefined,incoming:undefined,notice:undefined,sending:false});
}
if(typeof window!=="undefined")window.addEventListener("pagehide",()=>{
  revokeAccess();update({current:undefined,incoming:undefined,history:new Map(),expired:new Set(),notice:undefined});
});

function usable(item:Selection){return live(item.peer)&&!state.expired.has(item);}
function ping(item:Selection){
  if(!usable(item))return Promise.resolve(false);
  if(!item.peer.channel)return Promise.resolve(item.peer===publicPeer&&describe(item.value)===item.summary);
  const nonce=crypto.randomUUID();
  return new Promise<boolean>(resolve=>{
    const timer=window.setTimeout(()=>finish(false),6000);
    const finish=(valid:boolean)=>{
      window.clearTimeout(timer);
      pending.delete(nonce);
      resolve(valid&&usable(item));
    };
    pending.set(nonce,{item,resolve:finish});
    post(item.peer,{type:"check",id:item.id,nonce});
  });
}
async function verify(items:readonly Selection[]){
  if(!items.every(usable))return false;
  const ok=await permitted(new AbortController().signal, items.some(item => !item.peer.local));
  if(!items.every(usable))return false;
  if(!ok){revokeAccess();return false;}
  const results=await Promise.all(items.map(ping));
  return results.every(Boolean)&&items.every(usable);
}
export const checkMeasurement=(ticket:Measurement)=>verify(ticket.items);

const names:Record<string,string>={signal:"连续信号",eeg:"头皮脑电",meg:"脑磁",seeg:"SEEG",ecog:"ECoG",calcium:"钙成像",nifti:"脑影像",spike:"Spike",matrix:"连接矩阵"};
// Called only on the frozen value that passed describe() above.
function locationLabel(v:Readonly<Record<string,unknown>>){
  switch(v.kind){
    case "bipolar":return v.lead+" · "+Number(v.start)/500+"–"+Number(v.end)/500+" s";
    case "event":return "#"+v.channel+" · 事件 "+v.event+" · "+(v.side==="before"?"前":"后")+" 0.5 s";
    case "signal":return names[String(v.modality)]+" #"+v.channel+" · "+v.start+"–"+v.end+" s";
    case "nifti":return "体素 "+v.i+","+v.j+","+v.k+" · 帧 "+v.frame;
    case "calcium":return "荧光 #"+v.cell+" · "+v.first+"–"+v.last+" 帧";
    case "spike":return "Spike #"+v.unit+" · "+v.start+"–"+v.end+" s";
    case "matrix":return "矩阵 · 行 "+v.row+" 列 "+v.col;
    default:throw new Error("不支持的选段");
  }
}
function respondPair(pair:Measurement,ok:boolean){
  if(!pair.comparison)return;
  for(const item of pair.items)post(item.peer,{type:ok?"ack":"rejected",id:item.id});
}
async function receivePair(peer:Peer,id:string,m:Record<string,unknown>){
  const second=m.second;
  if(!peer.local||state.localPeer!==peer||!exact(m,["type","id","second","left","right","clock"])||
     typeof second!=="string"||!uuid.test(second)||id===second||peer.seen.has(id)||peer.seen.has(second))return;
  peer.seen.add(id);peer.seen.add(second);
  const reject=()=>{for(const key of [id,second])post(peer,{type:"rejected",id:key});};
  const before=state.current;
  const allowed=()=>live(peer)&&state.localOpen&&state.localPeer===peer&&state.scope&&
    state.current===before&&!state.incoming&&!state.offer&&!state.sending;
  if(!allowed())return reject();
  let pair:Measurement;
  try{
    const clock=eventWindows(m.left,m.right,m.clock);
    function make(raw:unknown,key:string,when:string):Selection{
      const value=Object.freeze(raw as {channel:number});
      return Object.freeze({peer,id:key,value,summary:describe(value),
        label:"通道 "+value.channel+" · 事件 "+clock.event+" · "+when+" 0.5 s"});
    }
    pair=group(make(m.left,id,"前"),make(m.right,second,"后"),clock);
  }catch{return reject();}
  if(!await checkMeasurement(pair)||!allowed())return reject();
  if(before){update({offer:pair,notice:undefined});return;}
  update({current:pair,notice:undefined});
  respondPair(pair,true);
}
async function receive(peer:Peer,m:Record<string,unknown>){
  if(!live(peer)||!m||typeof m!=="object"||Object.getPrototypeOf(m)!==Object.prototype)return;
  if(m.type==="end"&&exact(m,["type"])){stop(peer);return;}
  if(m.type==="ready"&&exact(m,["type"])&&!peer.ready){
    peer.ready=true;post(peer,{type:"connected"});return;
  }
  const id=m.id;
  if(!peer.ready||typeof id!=="string"||!uuid.test(id))return;
  if(m.type==="pair")return receivePair(peer,id,m);
  if (peer.local && m.type === "attach") {
    const value = m.value;
    if (!value || typeof value !== "object" || !("source" in value) || value.source !== "local") return;
    if ("other" in value && value.other !== null && value.other !== "local") return;
  }
  if(m.type==="valid"&&typeof m.nonce==="string"&&exact(m,["type","id","nonce"])){
    const reply=pending.get(m.nonce);
    if(reply?.item.peer===peer&&reply.item.id===id)reply.resolve(true);
    return;
  }
  if(m.type==="expired"&&exact(m,["type","id"])){
    expire(peer,id);return;
  }
  if(m.type==="shown"&&exact(m,["type","id"])){
    const request=restoring.get(peer);
    if(request?.item.id===id)request.resolve(true);
    return;
  }
  if(m.type!=="attach"||!exact(m,["type","id","value"])||peer.seen.has(id))return;
  peer.seen.add(id);
  const reject=()=>post(peer,{type:"rejected",id});
  if(!state.scope||state.incoming||state.offer||state.sending)return reject();
  let item:Selection;
  try {
    const summary=describe(m.value);
    const value=Object.freeze(m.value as {kind:string;modality?:string;lead?:string});
    // Paired personal tabs are not authorities for the public event record.
    if(value.kind==="event"&&(m.value as {source:string}).source!=="local")return reject();
    const label=locationLabel(value);
    item=Object.freeze({id,peer,summary,label,value});
  }catch{return reject();}
  const before=state.current;
  if(!await verify([item])||state.current!==before||state.incoming||state.offer||state.sending||!live(peer))return reject();
  if(before){
    update({incoming:item,notice:undefined});return;
  }
  update({current:group(item),notice:undefined});
  post(peer,{type:"ack",id});
}

// One private MessagePort per opaque frame. Keep the frame mounted while collapsed
// so reopening never needs file references in the parent. Dispose on scope change.
export function openLocalView(){
  if(!state.scope)return;
  if(state.localPeer&&live(state.localPeer)){
    update({localOpen:true,publicView:undefined,notice:undefined});return;
  }
  if(state.localPeer)stop(state.localPeer);
  const peer:Peer={local:true,ready:false,stopped:false,deadline:Date.now()+1800000,timer:0,seen:new Set()};
  peers.add(peer);
  peer.timer=window.setTimeout(()=>stop(peer),1800000);
  update({localPeer:peer,localOpen:true,publicView:undefined,notice:undefined});
}
export function endLocalView(peer:Peer){if(state.localPeer===peer)stop(peer);}
export function connectLocal(peer:Peer,port:MessagePort,onReady:()=>void){
  if(state.localPeer!==peer||!live(peer)||peer.channel){port.close();return false;}
  peer.channel=port;
  port.onmessage=event=>{if(!event.ports.length){void receive(peer,event.data);if(peer.ready)onReady();}};
  port.onmessageerror=()=>stop(peer);
  post(peer,{type:"start"});
  return true;
}
function release(item:Selection){post(item.peer,{type:"release",id:item.id});}
export function removeMeasurement(item:Selection){
  if(state.sending||state.incoming||state.offer||!state.current?.items.includes(item))return;
  const other=state.current.items.find(s=>s!==item);
  release(item);
  update({current:other?group(other):undefined,notice:undefined});
}
export async function replaceMeasurement(item:Selection,action:"cancel"|"pair"|0|1){
  const before=state.current;
  if(state.incoming!==item||state.sending||!before)return;
  if(action==="cancel"){
    post(item.peer,{type:"rejected",id:item.id});update({incoming:undefined});return;
  }
  const [a,b]=before.items;
  if(action==="pair"&&(b||!usable(a))||action===1&&!b)return;
  const next=action==="pair"?group(a,item):action===0?group(item,b):group(a,item);
  const accepted=await verify(action==="pair"?next.items:[item]);
  if(state.current!==before||state.incoming!==item||state.sending)return;
  if(!accepted){
    await replaceMeasurement(item,"cancel");
    update({notice:"未能核对新选段。请检查数据来源后重选。"});
    return;
  }
  if(action!=="pair")release(before.items[action]);
  update({current:next,incoming:undefined,notice:undefined});
  post(item.peer,{type:"ack",id:item.id});
}

// Restoring two positions in the same viewer concurrently would invalidate
// the first snapshot during its local verification. Serialize per source tab.
const queue=new WeakMap<Peer,Promise<void>>();
export function showMeasurement(item:Selection){
  const peer=item.peer;
  if(!peer.channel){
    if(!stored().includes(item)||!usable(item))return Promise.resolve();
    openPublicView(item);
    return Promise.resolve();
  }
  const next=(queue.get(peer)??Promise.resolve()).then(async()=>{
    if(!stored().includes(item))return;
    if(!await verify([item])||!stored().includes(item)){
      if(stored().includes(item))update({notice:"原选段暂时无法定位。请确认数据来源仍可用。"});
      return;
    }
    openLocalView();
    const shown=await new Promise<boolean>(resolve=>{
      const timer=window.setTimeout(()=>done(false),9000);
      function done(ok:boolean){clearTimeout(timer);restoring.delete(peer);resolve(ok);}
      restoring.set(peer,{item,resolve:done});
      post(peer,{type:"jump",id:item.id});
    });
    if(usable(item)&&stored().includes(item))update({notice:shown?"已定位到本机选段。":"暂时无法定位，请检查原数据页。"});
  });
  queue.set(peer,next);
  return next;
}
export function active(item:Measurement){
  return state.current===item&&!state.incoming&&!state.offer&&item.items.every(usable);
}
export function startTransfer(item:Measurement){
  if(!active(item)||state.sending)return false;
  update({sending:true,notice:undefined});return true;
}
export function adopt(item:Measurement,id:string){
  if(!state.sending||!active(item))return false;
  update({scope:id});return true;
}
// Keep the exact reviewed question only as long as the associated receipt survives.
const reviewedQuestions=new WeakMap<Measurement,string>();
export function eventReceipt(item:Measurement,text:string){
  const question=reviewedQuestions.get(item);
  if(!question||text!==question+"\n\n"+item.summary||item.items.length!==2)return;
  if(item.comparison)return {question,event:item.comparison.event};
  const [a,b]=item.items.map(part=>part.value as EventValue);
  if(a.kind==="event"&&b.kind==="event"&&a.source==="public"&&b.source==="public"&&
     a.channel===b.channel&&a.event===b.event&&a.side==="before"&&b.side==="after"){
    return {question,event:a.event};
  }
}
export function settle(item:Measurement,messageId?:string,delivery:"unsent"|"unknown"|"rejected"="unsent",question?:string){
  if(state.current!==item)return;
  if(messageId){
    if(question)reviewedQuestions.set(item,question);
    const history=new Map(state.history);history.set(messageId,item);
    update({current:undefined,sending:false,history,notice:undefined});
  }else{
    const notice=delivery==="unknown"?"未确认送达。请核对后以相同内容重试。":
      item.items.some(m=>state.expired.has(m))?"未发送。问题已保留，请重新选择数据。":
      delivery==="rejected"?"未发送。请求被拒绝，请核对问题后再试。":
      "未发送。请确认数据来源仍可用，再核对选段和模型。";
    update({sending:false,notice});
  }
}

// A public selection has no file handles and no BroadcastChannel. Its original
// numeric snapshot is all the verified viewer needs to restore the same range.
let publicPeer:Peer|undefined;
let lastValue:unknown;
type EventValue = {
  kind:"event";source:"public";version:1;channel:number;event:number;onset:number;
  rate:number;side:"before"|"after";
};
function eventValue(raw:unknown){
  describe(raw);
  const value=raw as EventValue;
  if(value.kind!=="event"||value.source!=="public"||value.version!==1||
      value.channel<1||value.channel>16||value.rate!==3051.76)throw Error("invalid public record");
  return Object.freeze(value);
}
export function rememberEvent(peer:Peer,value:unknown){
  if(state.publicView?.peer===peer&&live(peer))lastValue=value?eventValue(value):undefined;
}
export function openPublicView(item?:Selection){
  if(!state.scope)return;
  if(item&&(!usable(item)||item.peer!==publicPeer))return;
  if(!publicPeer||!live(publicPeer)){
    if(publicPeer)stop(publicPeer);
    const peer:Peer={ready:true,stopped:false,deadline:Date.now()+1800000,timer:0,seen:new Set()};
    publicPeer=peer;peers.add(peer);peer.timer=window.setTimeout(()=>stop(peer),1800000);
  }
  update({localOpen:false,publicView:{peer:publicPeer,resume:item?.value??lastValue},notice:undefined});
}
export function closePublicView(){update({publicView:undefined,localOpen:false});}
function makeItem(peer:Peer,value:EventValue):Selection{
  return Object.freeze({id:crypto.randomUUID(),peer,value,label:locationLabel(value),summary:describe(value)});
}
export async function stageEventPair(peer:Peer,values:unknown[],stillCurrent:()=>boolean){
  const view=state.publicView,old=state.current;
  if(!view||view.peer!==peer||!live(peer)||!state.scope||state.incoming||state.offer||state.sending)return false;
  if(!Array.isArray(values)||values.length!==2)return false;
  const [before,after]=values.map(eventValue);
  if(before.side!=="before"||after.side!=="after"||before.channel!==after.channel||
     before.event!==after.event||before.onset!==after.onset||before.rate!==after.rate)return false;
  const next=group(makeItem(peer,before),makeItem(peer,after));
  if(!await checkMeasurement(next)||!stillCurrent()||state.publicView!==view||
     state.current!==old||state.sending||state.incoming||state.offer)return false;
  if(old)update({offer:next,notice:undefined});
  else update({current:next,notice:undefined});
  return true;
}
export async function decidePair(offer:Measurement,accept:boolean){
  const old=state.current;
  if(state.offer!==offer||!old||state.sending)return;
  if(!accept){respondPair(offer,false);update({offer:undefined});return;}
  const ok=await checkMeasurement(offer);
  if(state.offer!==offer||state.current!==old||state.sending)return;
  if(!ok){respondPair(offer,false);update({offer:undefined,notice:"未能核对新选段，原选段已保留。"});return;}
  old.items.forEach(release);
  update({offer:undefined,current:offer,notice:undefined});
  respondPair(offer,true);
}
