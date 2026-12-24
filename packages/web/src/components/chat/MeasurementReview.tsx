import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LocateFixed, X, Activity } from "lucide-react";
import { eventReceipt, decidePair, active, measurements, Measurement, removeMeasurement, replaceMeasurement, showMeasurement, useMeasurements } from "./measurements";
import "./measurementReview.css";

export type Review = {item:Measurement; scope:string; model:string; provider:string; question:string};
export const finalText=(r:Review)=>r.question+"\n\n"+r.item.summary;
function Overlay({children, close, label,wide=false}:{wide?:boolean;children:React.ReactNode;close:()=>void;label:string}){
 const ref=useRef<HTMLDialogElement>(null);
 useLayoutEffect(()=>{
   const dialog=ref.current!;
   dialog.showModal();
   return ()=>dialog.close();
 },[]);
 return createPortal(<dialog ref={ref} className={"measurement-review"+(wide?" is-paired":"")} aria-label={label}
   onCancel={e=>{e.preventDefault(); close();}} onKeyDown={e=>e.stopPropagation()}>
   {children}
 </dialog>,document.body);
}
// Split the already validated display string, keeping every original character.
// Never parse data out of the display DOM for the message sent to the assistant.
function ReviewLine({line}:{line:string}){
 const event=/^([AB] · 【(?:公开实测|本地文件) · 本机计算】)(ECoG 第 \d+ 通道，事件 #\d+)(（记录第 [\d.]+ 秒），)(起点[前后] .+?秒，)([\d.]+ Hz，\d+ 点。)(峰峰值 )([\d.e+-]+ µV)(，去均值 RMS )([\d.e+-]+ µV)(。)(.*)$/.exec(line);
 if(event)return <div className="measure-reading">
   <span className="measure-source">{event[1]}</span><strong className="measure-lead">{event[2]}</strong>
   <span>{event[3]}{event[4]}</span><span>{event[5]}</span>
   <span>{event[6]}<b>{event[7]}</b>{event[8]}<b>{event[9]}</b>{event[10]}</span>
   <span>{event[11]}</span>
 </div>;
 const signal=/^([AB] · 【本地文件 · 本机计算】)(.+?第 \d+ 通道，)(\[.+? 秒，|起点[前后] 0\.5 秒，)(\d+ 个采样点。|样点 \[\d+, \d+\)，共 \d+ 点。)(峰峰值 )(.+?)(，去均值 RMS )(.+?)(。)$/.exec(line);
 if(signal)return <div className="measure-reading">
   <span className="measure-source">{signal[1]}</span><strong className="measure-lead">{signal[2]}</strong>
   <span>{signal[3]}{signal[4]}</span>
   <span>{signal[5]}<b>{signal[6]}</b>{signal[7].slice(0,1)}</span>
   <span>{signal[7].slice(1)}<b>{signal[8]}</b>{signal[9]}</span>
 </div>;
 const parts=/^([AB] · 【合成示例 · 本机计算】)((?:SEEG|ECoG) 双极导联 [A-G]\d+-[A-G]\d+)(（[^）]+），)(500 Hz，\[.+?秒，共 \d+ 点。)(.+)$/.exec(line);
 if(!parts)return <div>{line}</div>;
 const [,source,lead,definition,range,metrics]=parts;
 const split=/^(峰峰值 )([\d.e+-]+ µV)(，)(未去均值 RMS )([\d.e+-]+ µV)(。)$/.exec(metrics);
 return <div className="measure-reading">
  <span className="measure-source">{source}</span>
  <strong className="measure-lead">{lead}</strong>
  <span className="measure-definition">{definition}</span>
  <span>{range}</span>
  {split?<><span>{split[1]}<b>{split[2]}</b>{split[3]}</span><span>{split[4]}<b>{split[5]}</b>{split[6]}</span></>:<strong>{metrics}</strong>}
 </div>;
}
export function MeasurementBar({review,begin,close,confirm,problem,zh}:{
 review:Review|null;begin:()=>void;close:()=>void;confirm:()=>void;problem:string;zh:boolean;
}){
 const {current,incoming,offer,expired,notice,sending}=useMeasurements();
 const tr=(cn:string,en:string)=>zh?cn:en;
 const [feedback,setFeedback]=useState("");
 const focusRequest=useRef(0);
 useLayoutEffect(()=>{focusRequest.current++;setFeedback("");},[review]);
 async function locate(index:number){
   if(!review)return;
   const letter=index?"B":"A";
   const serial=++focusRequest.current;
   setFeedback(tr("正在定位 ","Locating ")+letter+"…");
   const part=review.item.items[index];
   if(!part.peer.channel||part.peer.local){close();void showMeasurement(part);return;}
   await showMeasurement(part);
   if(serial===focusRequest.current){
     const result=measurements().notice;
     setFeedback(result?.startsWith("已定位")?tr("已定位 "+letter+"，请切回原数据标签页查看。","Located "+letter+". Switch to the data tab to view it."):tr("未能定位 "+letter+"，请确认数据页仍打开。","Could not locate "+letter+". Check the data tab."));
   }
 }
 const pair=current?.items.length===2;
 const stale=current?.items.some(item=>expired.has(item));
 if(!current&&!incoming&&!notice)return null;
 return <>
   {current&&<div className="measurement-bar" role="group" aria-label={tr("本次问题的选段","Selection for this question")}>
    {current.items.map((item,i)=>{
      const letter=pair?(i===0?"A":"B"):"";
      const removed=expired.has(item);
      return <div className="measurement-tag" key={item.id}>
       <button type="button" className="measure-locate" onClick={()=>void showMeasurement(item)} disabled={removed||sending}
          title={item.peer.channel&&!item.peer.local?tr("定位到原数据标签页","Locate in the original data tab"):tr("同屏定位","Locate here")}>
        <LocateFixed size={15}/>{letter&&<b>{letter}</b>}{item.label}{removed?tr(" · 已失效"," · Expired"):""}
       </button>
       <button type="button" aria-label={tr("移除选段","Remove selection")+(letter?" "+letter:"")} disabled={sending} onClick={()=>removeMeasurement(item)}><X size={15}/></button>
      </div>;
    })}
    <button type="button" className="measure-check" disabled={!!sending} onClick={begin}>{tr("核对摘要","Review summary")}</button>
    <span>{stale?tr("请移除或重新选择失效项","Remove or reselect the expired item"):tr("确认后才发送","Approval required")}</span>
   </div>}
   {notice&&<p className="measurement-notice" role="status">{notice}</p>}
   {incoming&&current&&<Overlay close={()=>void replaceMeasurement(incoming,"cancel")} label={tr("选择如何加入","Add selection")}>
     <h2>{pair?tr("两处选段已满","Two selections already attached"):tr("如何加入新选段？","How should this selection be added?")}</h2>
     <p>{tr("原来的问题会保留。","Your question stays unchanged.")}</p>
     {current.items.map((m,i)=><div className="measure-existing" key={m.id}>
       <span>{i?"B":"A"} · {m.label}{expired.has(m)?tr(" · 已失效"," · Expired"):""}</span>
       {pair&&<button type="button" className="measure-replace" onClick={()=>void replaceMeasurement(incoming,i===0?0:1)}>
        {tr("替换","Replace")} {i?"B":"A"}
       </button>}
     </div>)}
     <h3>{tr("新选段","New selection")}</h3>
     <div className="measure-text">{incoming.summary}</div>
     <footer><button type="button" onClick={()=>void replaceMeasurement(incoming,"cancel")}>{pair?tr("取消","Cancel"):tr("保留原选段","Keep original")}</button>
      {!pair&&<button type="button" className="measure-replace" onClick={()=>void replaceMeasurement(incoming,0)}>{tr("替换选段","Replace selection")}</button>}
      {!pair&&!stale&&<button type="button" className="measure-yes" onClick={()=>void replaceMeasurement(incoming,"pair")}>{tr("一起比较","Compare both")}</button>}
     </footer>
   </Overlay>}
   {offer&&current&&<Overlay wide close={()=>void decidePair(offer,false)} label={tr("替换选段","Replace selections")}>
    <h2>{tr("用事件前后两个选段替换当前选段？","Replace current selections with both event windows?")}</h2>
    <p>{tr("将替换","Replace")} {current.items.map(item=>item.label).join(" / ")} · {tr("问题保留","Question unchanged")}</p>
    <div className="measure-lines">{offer.lines.map(line=><div key={line} className="measure-text"><ReviewLine line={line}/></div>)}</div>
    <p className="measure-relation">{offer.relationship}</p>
    <footer><button type="button" onClick={()=>void decidePair(offer,false)}>{tr("取消","Cancel")}</button>
     <button type="button" className="measure-yes" onClick={()=>void decidePair(offer,true)}>{tr("替换选段","Replace selections")}</button></footer>
   </Overlay>}
   {review&&!offer&&!incoming&&review.item===current&&<Overlay wide={pair} close={()=>{if(!sending)close();}} label={tr("核对本次发送","Review this message")}>
     <h2><Activity size={20}/>{tr("核对本次发送","Review this message")}</h2>
     <p>{tr("当前对话 · ","This chat · ")}<strong>{review.model||tr("未选择模型","No model selected")}</strong></p>
     <h3>{tr("你的问题","Your question")}</h3>
     <div className="measure-question" dir="auto">{review.question||tr("请先在对话框中写下问题。","Write your question in the chat first.")}</div>
     <h3>{tr("选区和计算摘要","Selection and measurements")}</h3>
     <div className="measure-lines">
      {review.item.lines.map((line,i)=><div key={i} className="measure-text">
        <ReviewLine line={line}/>
        {pair&&<button type="button" className="measure-jump" disabled={sending||expired.has(review.item.items[i])} onClick={()=>void locate(i)}>
          <LocateFixed size={14}/>{expired.has(review.item.items[i])?tr("已失效","Expired"):tr("定位","Locate")} {i?"B":"A"}
        </button>}
      </div>)}
     </div>
     {pair&&<p className="measure-relation">{review.item.relationship}</p>}
     {pair&&feedback&&<p className="measure-located" role="status">{feedback}</p>}
     <p>{pair?tr("问题、两条摘要和以上说明将发送给当前模型并保存在对话中，不附原文件。","Your question, both summaries and the comparison note go to the model and stay in this chat. No files are attached."):tr("以上问题和摘要会发给当前模型，并保存在这条对话里。不会附上原文件。","This question and summary go to the selected model and stay in this chat. The original file is not attached.")}</p>
     {problem&&!sending&&<p role="alert">{problem}</p>}
     <footer>
      <button type="button" disabled={sending} onClick={close}>{tr("返回编辑","Back to edit")}</button>
      <button type="button" className="measure-yes" disabled={!!problem||sending||!active(current)} onClick={confirm}>{sending?tr("正在核对…","Checking…"):tr("确认并发送","Confirm and send")}</button>
     </footer>
   </Overlay>}
 </>
}
export function MeasurementReceipt({sessionId,id,text,fallback}:{sessionId?:string;id:string;text:string;fallback:string}){
 const state=useMeasurements();
 const item=state.scope===sessionId?state.history.get(id):undefined;
 const [expanded,setExpanded]=useState(false);
 const event=item&&eventReceipt(item,text);
 const bubble=<div className="message-bubble">{event&&!expanded?event.question:text||fallback}</div>;
 if(!item){
   return <>{bubble}{/\n\n(?:A · )?【(?:本地文件|合成示例|公开示例|公开实测) · 本机计算】/.test(text)&&
    <span className="measurement-notice">原选段仅在原数据页与对话保持连接时可回看。</span>}</>;
 }
 return <>{bubble}<div className={event?"measurement-history event-receipt":"measurement-history"}>
   {event&&<button type="button" className="event-reading" aria-label={`事件 #${event.event} · 前后对照 · ${expanded?"收起":"展开读数"}`} aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
     #{event.event} · {expanded?"收起":"展开读数"}
   </button>}
   {item.items.map((part,i)=>{
      const suffix=item.items.length===2?(i?" B":" A"):"";
      return state.expired.has(part)?<span key={part.id}>原选段{suffix}已失效</span>:
        <button type="button" key={part.id} onClick={()=>void showMeasurement(part)}>
          <LocateFixed size={14}/> {suffix?"回看"+suffix:"回看原选段"}
        </button>;
   })}
 </div></>;
}
