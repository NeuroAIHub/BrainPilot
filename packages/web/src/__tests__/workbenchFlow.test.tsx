import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposerInput } from "../components/chat/ComposerInput";
vi.mock("../components/chat/MentionPicker",()=>({MentionPicker:()=>null}));
import { SessionResourcesControl } from "../components/chat/SessionQuickControls";
vi.mock("react-dom",()=>({createPortal:(children:unknown)=>children}));
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { SettingsDialog } from "../components/settings/SettingsDialog";
import { SessionResourcesPanel } from "../components/chat/SessionResourcesPanel";
import { emptyResourceSelection, type SessionResourceItem } from "../components/chat/sessionResources";
import { FilePreviewView } from "../components/files/FilePreviewView";

const fixtures=vi.hoisted(()=>({providers:[] as unknown[],remove:vi.fn(),version:vi.fn(async()=>({version:"test"}))}));
vi.mock("../i18n/useT",()=>({useT:()=> (k:string)=>k}));
vi.mock("../contexts/AuthContext",()=>({useAuth:()=>({user:null,isAuthReady:true})}));
vi.mock("../contexts/PreferencesContext",()=>({usePreferences:()=>({
  language:"en-US",theme:"system",security:{confirmDangerousActions:true},notifications:{agentDone:true}
})}));
vi.mock("../utils/api",()=>({api:{getVersion:fixtures.version,providers:{remove:fixtures.remove}}}));
vi.mock("../components/settings/useSettingsResources",()=>({useSettingsResources:()=>{
  const empty={status:"ready",data:[],error:null};
  return {providers:{...empty,data:fixtures.providers},mcpServers:empty,installedPlugins:empty,mcpByok:null, updateProviders:vi.fn()};
}}));
vi.mock("../components/settings/BuiltinToolsSection",()=>({BuiltinToolsSection:()=>null}));
vi.mock("../components/chat/MarkdownMessage",()=>({MarkdownMessage:()=>null}));

const queue = new Map<number,FrameRequestCallback>();
let seq=0;
let host:ReactTestRenderer|undefined;
const trigger={focus:vi.fn(),matches:()=>false};
const scroll={scrollTop:165};
const flush=()=>{ const calls=[...queue.values()];queue.clear();act(()=>calls.forEach(cb=>cb(0))); };
const close=vi.fn();
function press(key: string, composing=false) {
  const ev=Object.assign(new Event("keydown",{cancelable:true}),{key,isComposing:composing});
  act(()=>{document.dispatchEvent(ev);});
  return ev.defaultPrevented;
}
function button(key:string){
  return host!.root.findAllByType("button").find(x=>x.children.includes(key))!;
}
function modal(){
  const items=host!.root.findAll(n=>typeof n.type==="string" && n.props["aria-modal"]==="true");
  expect(items).toHaveLength(1);
  return items[0]!.props;
}
beforeEach(()=>{
  vi.clearAllMocks();fixtures.providers=[];scroll.scrollTop=165;queue.clear();
  const doc=new EventTarget(),remove=doc.removeEventListener.bind(doc);
  doc.removeEventListener=(type,listener,o)=>remove(type,listener,typeof o==="boolean"?{capture:o}:o);
  vi.stubGlobal("document",doc);vi.stubGlobal("HTMLElement",class {});
  vi.stubGlobal("window",Object.assign(new EventTarget(),{
    requestAnimationFrame:(cb:FrameRequestCallback)=>{queue.set(++seq,cb);return seq;},
    cancelAnimationFrame:(n:number)=>queue.delete(n)
  }));
});
afterEach(()=>{act(()=>host?.unmount());host=undefined;vi.unstubAllGlobals();});

describe("single settings panel",()=>{
  it.each([["providers","settings.providers.add"],["mcp","settings.mcp.addServer"]] as const)(
    "preserves the list position and exact opener in %s",async(tab,action)=>{
      await act(async()=>{
        host=create(<SettingsDialog isOpen onClose={close} initialTab={tab}/>,{createNodeMock(el){
          if(el.props.className==="settings-overview")return {contains:(x:unknown)=>x===trigger,hidden:false,querySelector:()=>scroll};
          return null;
        }});
      });
      act(()=>button(action).props.onClick({currentTarget:trigger}));
      expect(modal()["aria-labelledby"]).toBe(tab==="mcp"?"mcp-form-title":"provider-form-title");
      expect(host!.root.findAllByProps({className:"settings-modal__backdrop"})).toHaveLength(1);
      expect(press("Escape",true)).toBe(false);
      expect(host!.root.findByProps({className:"settings-overview"}).props.hidden).toBe(true);
      scroll.scrollTop=0;
      expect(press("Escape")).toBe(true);flush();
      expect(modal()["aria-labelledby"]).toBe("settings-dialog-title");
      expect(trigger.focus).toHaveBeenCalledTimes(1);
      expect(scroll.scrollTop).toBe(165);
      expect(close).not.toHaveBeenCalled();
      expect(fixtures.version).toHaveBeenCalledTimes(1);
    });
  it("keeps clearing the last service behind a separate explicit choice",async()=>{
    fixtures.providers=[{id:"only",name:"Mock",api:"anthropic-messages",baseUrl:"https://example.invalid",healthStatus:"unknown",models:["local"],modelHealth:[],reasoningModels:[],isActive:true}];
    await act(async()=>{host=create(<SettingsDialog isOpen onClose={close} initialTab="providers"/>);});
    act(()=>button("settings.providers.remove").props.onClick({currentTarget:trigger}));
    expect(modal().role).toBe("alertdialog");
    expect(modal()["aria-describedby"]).toBe("provider-remove-confirm-message");
    expect(button("settings.providers.removeLastConfirm")).toBeDefined();
    expect(press("Escape")).toBe(true);
    expect(modal().role).toBe("dialog");expect(close).not.toHaveBeenCalled();
    expect(fixtures.remove).not.toHaveBeenCalled();
  });
});
it("reserves an image preview until decoding, then allows recovery after a broken image",()=>{
  const retry=vi.fn();
  const next=(url?:string)=><FilePreviewView name="fixture.png" t={k=>k} onRetry={retry} source={{kind:"image",blobUrl:url}}/>;
  host=create(next());expect(host.root.findByProps({"data-kind":"image"})).toBeDefined();
  host.update(next("blob:first"));expect(host.root.findByType("img").props.hidden).toBe(true);
  act(()=>host!.root.findByType("img").props.onError());
  expect(host.root.findByProps({role:"alert"})).toBeDefined();
  act(()=>button("files.preview.retry").props.onClick());expect(retry).toHaveBeenCalledOnce();
  host.update(next("blob:second"));
  act(()=>host!.root.findByType("img").props.onLoad());
  expect(host.root.findByType("img").props.hidden).toBe(false);
  expect(host.root.findAllByProps({"data-kind":"image"})).toHaveLength(0);
});
it("distinguishes first load, cached data, search miss and transport error",()=>{
  const toggle=vi.fn(),settings=vi.fn();
  const row:SessionResourceItem={id:"one",name:"ABC",source:"installed",description:"Test",disabled:true,runtimeState:"failed",runtimeError:"offline"};
  const view=(tools:SessionResourceItem[],loading:boolean,query="",error=false)=>
    <SessionResourcesPanel catalog={{skills:[],tools,datasets:[],knowledgeBases:[],loading,errors:error?{tools:"offline"}:{}}}
      tab="tools" selection={emptyResourceSelection()} t={k=>k} query={query} onOpenSettings={settings}
      onClear={vi.fn()} onClose={vi.fn()} onQueryChange={vi.fn()} onTabChange={vi.fn()} onToggle={toggle}/>;
  host=create(view([],true));expect(host.root.findByProps({"data-kind":"resources"})).toBeDefined();
  host.update(view([row],true));expect(host.root.findByProps({type:"checkbox"}).props.disabled).toBe(true);
  host.update(view([row],false));
  const action=button("chat.resources.tool.openSettings");
  expect(action.parent!.type).toBe("div");
  act(()=>action.props.onClick({preventDefault(){},stopPropagation(){},currentTarget:trigger}));
  expect(settings).toHaveBeenCalledOnce();expect(toggle).not.toHaveBeenCalled();
  host.update(view([row],false,"xyz"));
  expect(host.root.findByProps({role:"status"}).children).toContain("chat.resources.noMatches");
  host.update(view([],false,"",true));
  expect(host.root.findByProps({role:"alert"})).toBeDefined();
  expect(host.root.findAllByProps({role:"status"})).toHaveLength(0);
});

it("locks early rows, group activation and clear until all resource kinds can be restored",()=>{
  const toggle=vi.fn(),clear=vi.fn();
  const item:SessionResourceItem={id:"a",name:"Test",description:"Note",source:"builtin"};
  const view=(loading:boolean)=><SessionResourcesPanel tab="skills" t={k=>k} query=""
    selection={{...emptyResourceSelection(),toolIds:["old"]}} catalog={{loading,errors:{},
      skills:[item],datasets:[],knowledgeBases:[],tools:[]}} onToggle={toggle} onClear={clear}
    onClose={vi.fn()} onTabChange={vi.fn()} onQueryChange={vi.fn()}/>;
  host=create(view(true));
  const box=()=>host!.root.findByProps({type:"checkbox"});
  expect(box().props.disabled).toBe(true);
  act(()=>box().props.onChange({target:{checked:true}}));
  expect(toggle).not.toHaveBeenCalled();
  expect(button("chat.resources.clear").props.disabled).toBe(true);
  for (const key of ["Enter"," ","click"]) {
    const event={key, preventDefault:vi.fn(),stopPropagation:vi.fn()};
    const list=host.root.findByProps({role:"list"});
    if (key==="click") list.props.onClickCapture(event);
    else list.props.onKeyDownCapture(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopPropagation).toHaveBeenCalledOnce();
  }
  host.update(view(false));
  expect(box().props.disabled).toBe(false);
  act(()=>box().props.onChange({target:{checked:true}}));
  expect(toggle).toHaveBeenCalledWith("skills","a",true);
  expect(button("chat.resources.clear").props.disabled).toBe(false);
  expect(clear).not.toHaveBeenCalled();
});

it("hands a failed tool to settings through the persistent trigger and retires the popup",()=>{
  const open=vi.fn(), change=vi.fn();
  const restore={focus:vi.fn()};
  const entry:SessionResourceItem={id:"broken",name:"Unavailable tool",source:"installed",
    description:"Offline",disabled:true,runtimeState:"failed",runtimeError:"unavailable"};
  act(()=>{
    host=create(<SessionResourcesControl selection={emptyResourceSelection()}
      catalog={{skills:[],datasets:[],tools:[entry],knowledgeBases:[],loading:false,errors:{}}}
      onSelectionChange={change} onOpenSettings={open}/>,{
        createNodeMock:el=>el.props["aria-label"]==="chat.resources.button" ? restore : null
      });
  });
  const triggerButton=()=>host!.root.findByProps({"aria-label":"chat.resources.button"});
  act(()=>triggerButton().props.onClick());
  act(()=>button("chat.resources.tab.tools").props.onClick());
  const popupAction=button("chat.resources.tool.openSettings");
  act(()=>popupAction.props.onClick({currentTarget:{},preventDefault(){},stopPropagation(){}}));
  expect(host!.root.findAllByProps({role:"dialog"})).toHaveLength(0);
  expect(triggerButton().props["aria-expanded"]).toBe(false);
  expect(open).toHaveBeenCalledExactlyOnceWith(restore);
  expect(change).not.toHaveBeenCalled();
  expect(restore.focus).not.toHaveBeenCalled();
});

it("dismisses @ on the complete Escape gesture, without selecting, sending or consuming IME Escape",()=>{
  Object.assign(window,{setTimeout,clearTimeout,setInterval,clearInterval});
  const requestSubmit=vi.fn(),target={value:"科研问题 @",selectionStart:6,form:{requestSubmit}};
  const sessionId="mention-gesture";
  act(()=>{
    host=create(<ComposerInput sessionId={sessionId} ariaLabel="Prompt" placeholder="Write"
      mentionSources={{plugins:{state:"ready",items:[]},files:{state:"ready",items:[]}}}/>);
  });
  const field=()=>host!.root.findByType("textarea").props;
  const type=()=>act(()=>field().onChange({target}));
  const escape=(ime=false)=>{
    const event={key:"Escape",nativeEvent:{isComposing:ime},stopPropagation:vi.fn(),preventDefault:vi.fn(),
      target,currentTarget:target};
    act(()=>field().onKeyDown(event));
    act(()=>field().onKeyUp(event));
    return event;
  };
  type();expect(field()["aria-expanded"]).toBe(true);
  const handled=escape();
  expect(field()["aria-expanded"]).toBe(false);
  expect(handled.stopPropagation).toHaveBeenCalledOnce();
  expect(field().value).toBe("科研问题 @");
  target.value+="文";target.selectionStart++;
  type();expect(field()["aria-expanded"]).toBe(true);
  act(()=>field().onCompositionStart());
  const composing=escape(true);
  expect(composing.preventDefault).not.toHaveBeenCalled();
  expect(field()["aria-expanded"]).toBe(true);
  act(()=>field().onCompositionEnd());escape();
  expect(field()["aria-expanded"]).toBe(false);
  expect(field().value).toBe("科研问题 @文");
  expect(requestSubmit).not.toHaveBeenCalled();
});
