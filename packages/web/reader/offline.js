// This entry is compiled into a hash-pinned opaque document. It never runs in the app.
import {eventWindows} from './ui/src/components/chat/eventWindows.ts';
import {mount} from 'local-data';
import {mountMRI} from 'local-mri';
import {describe} from './ui/src/components/chat/summary-v5.js';

const [host,nonce] = window.name.split('|');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
if (self.origin!=='null'||self===parent||!uuid.test(nonce)||new URL(host).origin!==host) throw Error('Isolated view required');
const {port1:port,port2}=new MessageChannel();
const slots=new Map();
let view,closed=false;
const post=msg=>{if(!closed)port.postMessage(msg)};
const exact=(obj,...keys)=>obj&&typeof obj==='object'&&Object.getPrototypeOf(obj)===Object.prototype&&
  Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
function forget(id,expired){
  const slot=slots.get(id);
  if(!slot)return;
  slots.delete(id);
  if(!expired)view.release(slot.key);
  slot.resolve(false);
  if(expired)post({type:'expired',id});
}
function onClear(){for(const id of slots.keys())forget(id,true)}
function dispose(){
  if(closed)return;
  post({type:'end'});
  closed=true;
  port.close();
  onClear();
  view?.dispose();
}
async function onSelection(value,key){
  if(closed||!view||typeof key!=='string'||!/^\d{1,16}$/.test(key)||!view.has(key)||slots.size>=100)return false;
  try{
    describe(value);
    if(value.source!=='local'||(value.kind==='matrix'&&value.other!==null&&value.other!=='local'))return false;
  }catch{return false}
  const id=crypto.randomUUID();
  return new Promise(resolve=>{
    slots.set(id,{key,resolve});
    post({type:'attach',id,value});
  });
}
async function onPair(items,clock){
  if(closed||!view||slots.size>98||!Array.isArray(items)||items.length!==2)return false;
  const [a,b]=items;
  if(items.some(x=>typeof x?.id!=='string'||!/^\d{1,16}$/.test(x.id)||!view.has(x.id))||a.id===b.id)return false;
  let verified;
  try{verified=eventWindows(a.value,b.value,clock)}catch{return false}
  const id=crypto.randomUUID(),second=crypto.randomUUID();
  const wait=(token,key)=>new Promise(resolve=>slots.set(token,{key,resolve}));
  const pair=Promise.all([wait(id,a.id),wait(second,b.id)]);
  post({type:'pair',id,second,left:a.value,right:b.value,clock:verified});
  const ok=(await pair).every(Boolean);
  if(!ok){forget(id,false);forget(second,false)}
  return ok;
}
port.onmessage=async ({data:m,ports})=>{
  if(closed||ports.length)return;
  if(exact(m,'type')){
    if(m.type==='end')dispose();
    if(!view&&m.type==='start'){
      view=mount(document.getElementById('local-root'),{mountMRI,onSelection,onPair,onClear});
      post({type:'ready'});
    }
    return;
  }
  if(!view||typeof m?.id!=='string')return;
  const {id,type}=m;
  const slot=slots.get(id);
  if(!slot){
    if(type==='check'&&uuid.test(id))post({type:'expired',id});
    return;
  }
  if(type==='check'&&exact(m,'type','id','nonce')&&typeof m.nonce==='string'&&uuid.test(m.nonce)){
    if(view.has(slot.key))post({type:'valid',id,nonce:m.nonce});
    else forget(id,true);
  }else if(exact(m,'type','id')){
    if(type==='release'||type==='rejected')forget(id,false);
    if(type==='ack')slot.resolve(true);
    if(type==='jump'){
      let restored=false;
      try { restored = await view.reopen(slot.key); } catch {}
      if(restored&&slots.get(id)===slot&&view.has(slot.key))post({type:'shown',id});
      else forget(id,true);
    }
  }
};
for(const type of ['dragstart','dragover','drop','submit'])addEventListener(type,e=>e.preventDefault(),true);
addEventListener('click',e=>{if(e.target.closest?.('a'))e.preventDefault()},true);
addEventListener('pagehide',dispose,{once:true});
parent.postMessage({type:'local-port',nonce},host,[port2]);
