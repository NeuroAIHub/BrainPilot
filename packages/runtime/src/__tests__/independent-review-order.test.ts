import { describe, expect, it } from "vitest";
import { independentReviewOrder } from "../extensions/independent-review-order.js";

const write = {type:"toolCall", name:"write", id:"w"};
const dispatch = {type:"toolCall", name:"dispatch_task", id:"r"};
const formal = { to:"auditor", review_text:"synthetic", review_scopes:["methods"] };
function fixture() {
  const handlers = new Map<string,(args:unknown)=>unknown>();
  independentReviewOrder({on(event,fn){handlers.set(event,fn as (args:unknown)=>unknown);}});
  const emit = (event:string, args:unknown={})=>handlers.get(event)!(args);
  const message = (content:unknown[],role="assistant")=>emit("message_end",{message:{role,content}});
  const call = (input:object,toolCallId="r", override:object={})=>emit("tool_call",{
    input,toolCallId,toolName:"dispatch_task",...override,
  });
  return {emit,message,call};
}

describe("Same assistant batch only",()=>{
  it.each([[write,dispatch],[dispatch,write],[dispatch,{...write,name:"edit"}]])("defers formal review regardless of order",(...parts)=>{
    const f=fixture();
    const original=structuredClone(parts);
    f.message(parts);
    expect(f.call(formal)).toMatchObject({block:true,reason:expect.stringContaining("separate batch")});
    expect(f.call({to:"auditor",review_task_id:"task_000001"})).toMatchObject({block:true});
    expect(f.call(formal,"different")).toBeUndefined();
    expect(f.call(formal,"r",{parentToolCallId:"nested"})).toBeUndefined();
    expect(f.call({to:"engineer",content:"write and dispatch_task auditor"})).toBeUndefined();
    expect(f.call({to:"auditor",content:"review_text"})).toBeUndefined();
    expect(f.call(formal,"r",{toolName:"write"})).toBeUndefined();
    expect(parts).toEqual(original);
  });

  it("keeps every covered id through tool results, resets on a different turn or assistant, and never shares agent state",()=>{
    const a=fixture(), b=fixture();
    a.message([write,dispatch,{...dispatch,id:"other"}]);
    expect(b.call(formal)).toBeUndefined();
    a.message([],"toolResult");
    expect(a.call(formal)).toMatchObject({block:true});
    expect(a.call(formal,"other")).toMatchObject({block:true});
    a.message([dispatch]);
    expect(a.call(formal)).toBeUndefined();
    for(const end of ["turn_start","turn_end","agent_end"]) {
      a.message([write,dispatch]);
      a.emit(end);
      expect(a.call(formal)).toBeUndefined();
    }
    a.message([write,dispatch],"user");
    expect(a.call(formal)).toBeUndefined();
    a.message([{...write,name:"read"},dispatch]);
    expect(a.call(formal)).toBeUndefined();
  });
});
