import {describe,it,expect} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import type { TraceNode } from "../contracts/backend";
import { TraceNodeDetail } from "../components/session/TraceNodeDetail";
import { WorkspaceViewTabs } from "../components/shell/DesktopShell";
import { translate } from "../i18n/translate";

const root:TraceNode={
 id:"start",type:"session_start",title:"Session Start",status:"completed",parents:[],
 artifacts:[],parentIds:[],childIds:[],toolCalls:[],
};
function detail(node:TraceNode,nodes:TraceNode[],offer=true) {
 return renderToStaticMarkup(<TraceNodeDetail node={node} nodes={nodes} t={key=>key}
   onSelectNode={()=>{}} onReturnFromStart={offer?()=>{}:undefined}/>);
}
describe("progress entry",()=>{
 it("limits the single-start hint to eligible, unfiltered data",()=>{
  const view=detail(root,[root]);
  expect(view).toContain("trace.sessionStart.only");expect(view).toContain("trace-return-chat");
  expect(view).not.toContain("trace-detail__status--done");
  expect(view).toContain("trace.details.technical");expect(view).toContain(">completed<");
  expect(detail(root,[root],false)).not.toContain("trace-return-chat");
  expect(detail(root,[root,{...root,id:"step",type:"task"}])).not.toContain("trace-return-chat");
 });
 for(const status of ["failed","running","pending"]){
  it("retains "+status+" on a start event",()=>{
    const view=detail({...root,status},[root]);
    expect(view).toContain("trace-detail__status");
    expect(view).not.toContain("trace-return-chat");
  });
 }
 it("keeps ordinary completed steps visibly complete",()=>{
  expect(detail({...root,type:"task",title:"Count"},[root])).toContain("trace-detail__status--done");
 });
 for(const lang of ["en-US","zh-CN"] as const)it("names the active progress tab "+lang,()=>{
  const text=renderToStaticMarkup(<WorkspaceViewTabs t={key=>translate(lang,key)}
   currentView="trace" onSelect={()=>{}} hiddenErrorsUnread={false} traceUnread={false}/>);
  expect(text).toContain(lang==="zh-CN"?"任务进展":"Progress");
  expect(text).toContain('aria-selected="true"');
 });
});
