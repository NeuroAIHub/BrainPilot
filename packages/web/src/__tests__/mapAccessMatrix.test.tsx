import {act,create,type ReactTestRenderer} from "react-test-renderer";
import {vi,it,expect,afterEach} from "vitest";
import {BrainDataEntry} from "../components/shell/BrainDataEntry";

const config=vi.hoisted(()=>({localMode:false}));
vi.mock("../config",()=>({runtimeConfig:config}));
vi.mock("../contexts/SandboxContext",()=>({useSandbox:()=>({currentSandbox:{id:"fixture"}})}));
vi.mock("../contexts/PreferencesContext",()=>({usePreferences:()=>({language:"zh-CN"})}));
let ui:ReactTestRenderer|undefined;
afterEach(()=>{act(()=>ui?.unmount());ui=undefined;vi.unstubAllGlobals();});
const read={local:true,lab:false,events:false};
const write={...read,lab:true};
it.each([
 [false,read,200,"公开脑图"],
 [false,{...read,events:true},200,"公开脑图"],
 [false,write,200,"脑数据"],
 [true,write,200,"公开脑图"],
 [true,read,200,"公开脑图"],
 [false,{...write,local:false},200,""],
 [false,{...read,unexpected:true},200,""],
 [false,{local:true,lab:true},200,""],
 [false,write,403,""],
 [true,read,503,""],
] as const)("gates map actions without a query string, case %#", async(local,access,status,label)=>{
 config.localMode=local;
 const origin="https://sandbox.invalid";
 vi.stubGlobal("window",new EventTarget());
 vi.stubGlobal("document",new EventTarget());
 vi.stubGlobal("location",{origin});
 const query=vi.fn(async (key:string)=>({
  url:origin+key,redirected:false,status,headers:new Headers({"content-type":"application/json"}),
  text:async()=>JSON.stringify(access),
 }));
 vi.stubGlobal("fetch",query);
 const onAtlasAccess=vi.fn();
 await act(async()=>{ui=create(<BrainDataEntry onAtlasAccess={onAtlasAccess}/>);});
 const names=()=>ui!.root.findAllByType("button").filter(b=>b.props.className==="brain-entry")
   .map(b=>b.children.filter(c=>typeof c==="string").join(""));
 expect(names()).toEqual(label?[label]:[]);
 expect(onAtlasAccess).toHaveBeenLastCalledWith(label==="脑数据");
 expect(query).toHaveBeenCalledOnce();
 act(()=>{window.dispatchEvent(new Event("offline"));});
 expect(names()).toEqual([]);
 expect(onAtlasAccess).toHaveBeenLastCalledWith(false);
});
