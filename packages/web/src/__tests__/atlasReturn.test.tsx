import {describe,expect,it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {DraftStore} from "../contexts/draftStore";
import {AtlasCitationHistory,citationTitle} from "../components/chat/AtlasCitationReturn";
import {composeCitations} from "../components/chat/atlasCitationState";
import type {ChatMessage} from "../contracts/backend";

const row={text:"Public reference",title:"Title",detail:"Summary"};
const body=composeCitations("Question",[row]);
describe("Presentation-only citation restoration",()=>{
 it("uses only the confirmed question or first short map title, never a hand-typed match",()=>{
   const confirmed={...row,source:{id:"50291",vertex:7295,zh:true}};
   expect(citationTitle(body,[confirmed])).toBe("Question");
   expect(citationTitle(row.text,[confirmed])).toBe(row.title);
   expect(citationTitle(body,[])).toBeUndefined();
   expect(citationTitle(body,[row])).toBeUndefined();
   expect(citationTitle(body+" edited",[confirmed])).toBeUndefined();
 });
 it("restores only the current revision, and never persists a display-only change",()=>{
  let writes=0;
  const store=new DraftStore({setItem:()=>{writes++;},getItem:()=>null,removeItem:()=>{}});
  store.set("A",body);
  const version=store.revision("A");
  store.restoreCitations("A",body,version,[row]);
  expect(store.get("A")).toEqual(body);
  expect(store.getCitations("A")).toEqual([row]);
  expect(writes).toBe(1);
  store.set("A",body);
  store.restoreCitations("A",body,version,[row]);
  expect(store.getCitations("A")).toHaveLength(0);
 });
 it("does not conceal identical retyped text after clearing",()=>{
  const store=new DraftStore(null);
  store.setWithCitations("A",body,[row]);
  const version=store.revision("A");
  store.delete("A");
  store.set("A",body);
  store.restoreCitations("A",body,version,[row]);
  expect(store.getCitations("A")).toHaveLength(0);
 });
 it("does not write while reading a confirmation",()=>{
  const store=new DraftStore(null);
  store.set("A",body);
  let writes=0;
  const stop=store.observeCitations(()=>writes++);
  store.restoreCitations("A",body,store.revision("A"),[row]);
  expect(writes).toBe(0);
  stop();
  store.set("A","");
  expect(writes).toBe(0);
 });
 it.each(["user","assistant","system"] as const)("keeps the original %s view until verified",role=>{
  const message:ChatMessage={role,id:"old",createdAt:"",content:body};
  const html=renderToStaticMarkup(<AtlasCitationHistory message={message} zh sessionId="A">
   <div>{body}</div></AtlasCitationHistory>);
  expect(html).toBe("<div>"+body+"</div>");
 });
});
