import {describe} from "./summary-v5.js";

type WindowValue = {
  source:string; kind:"signal"|"event"; channel:number; count:number;
  modality?:string; unit?:string; start?:number; end?:number;
  event?:number; onset?:number; rate?:number; side?:string; overlap?:number;
};
// Shared by the hash-pinned child and its parent. Only the child can attest
// that both snapshots came from one uninterrupted comparison operation.
export function eventWindows(left:unknown,right:unknown,raw:unknown){
  describe(left);
  describe(right);
  const a=left as WindowValue,b=right as WindowValue;
  if(!raw||typeof raw!=="object"||Object.getPrototypeOf(raw)!==Object.prototype||
    Reflect.ownKeys(raw).length!==5||!["event","onset","rate","beforeOverlap","afterOverlap"].every(k=>Object.prototype.hasOwnProperty.call(raw,k)))
    throw Error("invalid clock");
  const {event,onset,rate,beforeOverlap,afterOverlap}=raw as {
    event:number;onset:number;rate:number;beforeOverlap:number;afterOverlap:number;
  };
  if(![beforeOverlap,afterOverlap].every(n=>Number.isInteger(n)&&n>=0&&n<20000))throw Error("invalid overlap");
  if(!Number.isSafeInteger(event)||event<1||event>20000||!Number.isFinite(onset)||onset<0||onset>1e7||
    !Number.isFinite(rate)||rate<2||rate>131072||a.source!=="local"||b.source!=="local"||
    a.kind!==b.kind||a.channel!==b.channel)throw Error("invalid event");
  const first=Math.round((onset-.5)*rate),pivot=Math.round(onset*rate),last=Math.round((onset+.5)*rate);
  if(first<0||a.count!==pivot-first||b.count!==last-pivot)throw Error("incomplete windows");
  if(a.kind==="event"){
    if(a.overlap!==beforeOverlap||b.overlap!==afterOverlap||a.side!=="before"||b.side!=="after"||
      [a,b].some(v=>v.event!==event||v.onset!==onset||v.rate!==rate))throw Error("mismatched event");
  }else if(a.kind!=="signal"||a.modality!==b.modality||a.unit!==b.unit||a.unit==="unknown"||
    a.start!==first/rate||a.end!==pivot/rate||b.start!==pivot/rate||b.end!==last/rate){
    throw Error("mismatched windows");
  }
  return Object.freeze({event,onset,rate,beforeOverlap,afterOverlap});
}

type Clock=ReturnType<typeof eventWindows>;

// Keep full precision for validation. The exact sample indices and reviewed text
// below are what users see, send and can later expand in their conversation.
export function windowLine(raw:unknown,clock:Clock,before:boolean){
  const v=raw as WindowValue;
  const text=describe(raw);
  if(v.kind!=="signal")return text;
  const start=Math.round((clock.onset-(before?.5:0))*clock.rate);
  const side=before?"前":"后";
  return text.replace(/，\[.+? 秒，\d+ 个采样点。/,
    "，起点"+side+" 0.5 秒，样点 ["+start+", "+(start+v.count)+")，共 "+v.count+" 点。");
}

export function windowRelation(clock:Clock,signal:boolean){
  const {event,onset,rate,beforeOverlap:a,afterOverlap:b}=clock;
  if(!signal)return "同一条本机记录、同一通道、同一事件起点前后各半秒。";
  const compact=(n:number,digits:number)=>{
    const shown=Number(n.toFixed(digits));
    return (shown===n?"":"约 ")+shown;
  };
  const overlap=(letter:string,n:number)=>letter+" "+(n?"另与 "+n+" 个事件重叠":"无其他事件重叠");
  return "同一条本机记录、同一通道，事件 #"+event+" 起点 "+compact(onset,6)+" 秒，采样率 "+compact(rate,3)+" Hz。"+
    "样点从 0 起，含起点、不含终点。"+(!a&&!b?"两窗均无其他事件重叠。":overlap("A",a)+"，"+overlap("B",b)+"。");
}
