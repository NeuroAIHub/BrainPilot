import {describe,expect,it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {draftStore} from "../contexts/draftStore";
import {AtlasCitationCards} from "../components/chat/AtlasCitationCards";
import {LocateContext,hasVertex,requestFor} from "../components/chat/atlasLocate";
import type {AtlasCitation} from "../components/chat/atlasCitationState";

const scope="scope-L";
const card:AtlasCitation={title:"Map",detail:"Parcel 12",text:"Card 1",source:{id:"50291",vertex:7295,zh:true}};
const host={scope,owner:{owner:"identity",sandbox:"study",active:true},open:()=>{throw Error("No implicit navigation");}};
function row(value:AtlasCitation){
 return renderToStaticMarkup(<LocateContext.Provider value={host}><AtlasCitationCards zh cards={[value]} change={()=>{}}/></LocateContext.Provider>);
}
describe("Confirmed map navigation",()=>{
 it.each([null,-1,20484,1.2,Number.NaN])("has no locate control without a valid vertex: %s",vertex=>{
   const value={...card,source:{...card.source!,vertex}};
   expect(hasVertex(value)).toBe(false);
   expect(row(value)).not.toContain("在图中查看");
 });
 it("renders separate actions with permission only",()=>{
   const html=row(card);
   expect(html).toContain('aria-label="在图中查看 · Map · Parcel 12"');
   expect(html.match(/type="button"/g)).toHaveLength(3);
   const unbound=renderToStaticMarkup(<AtlasCitationCards zh cards={[card]} change={()=>{}}/>);
   expect(unbound.match(/type="button"/g)).toHaveLength(2);
 });
 it("does not bind manually typed text or reuse a removed confirmation",async()=>{
   const origin={isConnected:true} as HTMLButtonElement;
   const ctrl=new AbortController();
   draftStore.set(scope,card.text);
   expect(await requestFor(host,card,origin,ctrl.signal).verify()).toBe(false);
   draftStore.setWithCitations(scope,card.text,[card]);
   const request=requestFor(host,card,origin,ctrl.signal);
   expect(await request.verify()).toBe(true);
   draftStore.set(scope,card.text);
   expect(await request.verify()).toBe(false);
   draftStore.delete(scope);
 });
 it("refuses stale identity and disconnected controls before loading",()=>{
   const ctrl=new AbortController();
   const origin={isConnected:true} as HTMLButtonElement;
   expect(requestFor({...host,owner:{...host.owner,active:false}},card,origin,ctrl.signal).current()).toBe(false);
   expect(requestFor(host,card,{isConnected:false} as HTMLButtonElement,ctrl.signal).current()).toBe(false);
   const request=requestFor(host,card,origin,ctrl.signal);
   ctrl.abort();expect(request.current()).toBe(false);
 });
});
