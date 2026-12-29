import {describe,it,expect} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {AtlasCitationCards} from "../components/chat/AtlasCitationCards";
import {draftCitation} from "../components/shell/public-atlas/records";
import {catalog} from "../components/shell/public-atlas/catalog";
import {DraftStore} from "../contexts/draftStore";
import {composeCitations,splitCitations,editCitation,removeCitation} from "../components/chat/atlasCitationState";
import {recoverFailedSubmission} from "../components/chat/composerRecovery";

const study=catalog.maps.find(x=>x.id==="50291")!;
const card={text:draftCitation(study,"Left · 7295",true),title:study.titleZh,detail:"左半球 · 躯体运动网络 · 分区 12 · T 值 ≈ -20.27",image:"data:image/png;base64,placeholder"};
const other={...card,text:draftCitation(study,"Right · 1434",true),detail:"右半球 · 分区 61"};
const question="问题？\n保留换行\n";
describe("Confirmed public references",()=>{
 it.each([true,false])("displays an explicit expandable action distinct from removal (%s)",zh=>{
  const html=renderToStaticMarkup(<AtlasCitationCards zh={zh} cards={[card,other]} change={()=>{throw Error();}}/>);
  expect(html).toContain(card.detail);
  expect(html).toContain(other.detail);
  expect(html).toContain(zh?"移除引用 2":"Remove citation 2");
  expect(html.match(/type="button"/g)).toHaveLength(4);
  expect(html.match(/aria-expanded="false"/g)).toHaveLength(2);
  expect(html).not.toContain(card.text);
 });
 it("never invents a thumbnail for a citation-only record",()=>{
  const html=renderToStaticMarkup(<AtlasCitationCards zh cards={[{title:"词项",detail:"仅出处",text:"public term"}]} change={()=>{}}/>);
  expect(html).not.toContain("<img");
 });
 it("retains an identical handwritten copy when a card is removed",()=>{
  const body=question+card.text;
  expect(removeCitation(composeCitations(body,[card]),[card],card)).toEqual({text:body,cards:[]});
 });
 it("keeps a separate card while converting a selection to editable text",()=>{
  const raw=composeCitations(question,[card,other]);
  const next=editCitation(raw,[card,other],card)!;
  expect(next.cards).toEqual([other]);expect(next.text).toBe(question+"\n\n"+card.text);
  expect(composeCitations(next.text,next.cards)).toBe(raw);
 });
 it("restores plain retry text and never resurrects a thumbnail after a rejected send",()=>{
  const drafts=new DraftStore(null);
  const raw=composeCitations(question,[card]);
  drafts.setWithCitations("A",raw,[card]);drafts.set("A","");
  recoverFailedSubmission({submittedScopeId:"A",content:raw,attachmentNames:[],drafts,attachments:{restoreIfEmpty:()=>{}}});
  expect(drafts.get("A")).toBe(raw);
  expect(drafts.getCitations("A")).toHaveLength(0);
  expect(splitCitations(drafts.get("A"),drafts.getCitations("A")).text).toBe(raw);
 });
 it("reveals the original text on workspace changes even if the scope repeats",()=>{
  const drafts=new DraftStore(null);const raw=composeCitations(question,[card]);
  drafts.setWithCitations("__draft__",raw,[card]);drafts.revealCitations();
  expect(drafts.get("__draft__")).toBe(raw);expect(drafts.getCitations("__draft__")).toHaveLength(0);
 });
});
