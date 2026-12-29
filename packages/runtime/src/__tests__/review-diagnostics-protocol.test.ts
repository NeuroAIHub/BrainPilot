import {expect,it} from "vitest";
import {aggregateReview,captureReviewTarget,reviewInstruction} from "../review-evidence.js";
it("clarifies only the serialization contract and preserves all original credit gates",()=>{
  const core={workspace:process.cwd(),goalId:"synthetic",revision:1,text:"measurement"};
  const target=captureReviewTarget({...core,producer:"principal"});
  const text=reviewInstruction(target,"data");
  expect(text).toContain("serialize exactly one JSON object once");
  const reviewer="bp-review-"+"f".repeat(32);
  const task={status:"replied",outcome:"final",created_by:"principal",assigned_to:reviewer,id:"review",goal_id:core.goalId,goal_revision:1};
  const canonical={scope:"data",version:target.version,verdict:"PASS",evidence:["synthetic"],unchecked:[]};
  for(const [body,status]of [
    [canonical,"passed"],[{...canonical,verdict:"REVISE"},"revise"],[{...canonical,verdict:"BLOCK"},"blocked"],
    [{...canonical,unchecked:undefined},"blocked"],[{...canonical,version:"other"},"blocked"],
    [{...canonical,scope:"methods"},"blocked"],[{...canonical,evidence:[]},"blocked"],
    [{...canonical,unchecked:["missing"]},"blocked"],[JSON.stringify(canonical),"blocked"],
  ]as const) {
    const result=aggregateReview({...core,target,scopes:["data"],assignments:[{scope:"data",reviewer,taskId:"review"}],
      tasks:[{...task,reply:JSON.stringify(body)}]});
    expect(result.status).toBe(status);
    expect(JSON.stringify(result)).not.toMatch(/diagnostic|category|evidence":|unchecked":/);
  }
});
