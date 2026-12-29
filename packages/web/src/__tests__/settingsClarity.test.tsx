import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsDialog } from "../components/settings/SettingsDialog";
import { CustomSelect } from "../components/primitives/CustomSelect";
import { EXAMPLE_MODEL } from "@brainpilot/protocol";

const fixture = vi.hoisted(() => ({
  profiles: [] as unknown[],
  tools: [] as unknown[],
  create: vi.fn(),
  probe:vi.fn(),remove:vi.fn(),merge:vi.fn(),
  update: vi.fn(),
  addServer: vi.fn(),
  editServer: vi.fn(),
}));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: null, isAuthReady: true }) }));
vi.mock("../contexts/PreferencesContext", () => ({ usePreferences: () => ({
  language: "zh-CN", theme: "system", security: {}, notifications: {},
}) }));
vi.mock("../i18n/useT", () => ({ useT: () => (key:string) => key }));
vi.mock("../utils/api", () => ({ api: {
  getVersion: async () => ({version:"fixture"}),
  providers: {create:fixture.create,update:fixture.update,test:fixture.probe,remove:fixture.remove},
  mcpServers: {add:fixture.addServer,update:fixture.editServer},
}}));
vi.mock("../components/settings/BuiltinToolsSection", () => ({ BuiltinToolsSection: () => null }));
vi.mock("../components/settings/McpByokCard", () => ({ McpByokCard: () => null }));
vi.mock("../components/settings/useSettingsResources", () => ({
  useSettingsResources: () => {
    const empty = {status:"ready", data:[], error:null};
    return {
      providers:{...empty, data:fixture.profiles}, mcpServers:{...empty,data:fixture.tools},
      installedPlugins:empty, mcpByok:null, updateProviders:fixture.merge, updateMcpServers:vi.fn(),
    };
  },
}));

let view: ReactTestRenderer;
const noop = () => {};
beforeEach(() => {
  fixture.profiles = [];
  fixture.tools = [];
  vi.clearAllMocks();
  vi.stubGlobal("document",new EventTarget());
  vi.stubGlobal("HTMLElement",class {});
  vi.stubGlobal("window",Object.assign(new EventTarget(),{
    requestAnimationFrame:()=>1,cancelAnimationFrame:noop,
  }));
});
afterEach(() => {act(()=>view?.unmount());vi.unstubAllGlobals();});
const mount = async (tab:"mcp"|"providers") => {
  await act(async()=>{view=create(<SettingsDialog isOpen initialTab={tab} onClose={noop}/>);});
};
const button = (key:string) => view.root.findAllByType("button").find(b=>b.children.includes(key))!;
const field = (id:string) => view.root.findByProps({id});
const change = (input:ReturnType<typeof field>,value:string) => act(()=>input.props.onChange({target:{value}}));
const submit = async () => act(async()=>{
  const form=view.root.findAllByType("form").find(node=>node.props.className.includes("provider-form--modal"))!;
  await form.props.onSubmit({preventDefault:noop,currentTarget:{querySelector:()=>null}});
});
const add = () => act(()=>button("settings.providers.add").props.onClick());

it("clears an invalid output warning when only that field is corrected",async()=>{
  await mount("providers");
  add();
  const output=()=>view.root.findByProps({inputMode:"numeric"});
  change(output(),"1000001");
  await submit();
  expect(output().props["aria-invalid"]).toBe(true);
  change(output(),"2048");
  expect(output().props["aria-invalid"]).toBe(false);
  expect(fixture.create).not.toHaveBeenCalled();
});

const opts = () => view.root.findByProps({className:"provider-options"});
const toggleOptions = (open:boolean) => act(()=>opts().props.onToggle({currentTarget:{open}}));
const choose = (key:string,value:string) => act(()=>{
  const control=view.root.findAllByType(CustomSelect).find(x=>x.props.ariaLabel===key)!;
  control.props.onChange(value);
});
const profile=(id:string, overrides:Record<string,unknown>={})=>({
  id,name:id,baseUrl:"https://fixture.invalid",api:"openai-responses",models:["mock-a","mock-b"],
  iconColor:"#111111",healthStatus:"unknown",modelHealth:[],notes:"",...overrides
});
const edit=(n=0)=>act(()=>view.root.findAllByProps({title:"settings.providers.edit"})[n]!.props.onClick({currentTarget:{}}));

it("shows the prefilled service and model while keeping optional fields folded",async()=>{
  await mount("providers");add();
  expect(opts().props.open).toBe(false);
  expect(field("provider-form-baseUrl").props.value).toBe("https://api.anthropic.com");
  const model=view.root.findByProps({placeholder:EXAMPLE_MODEL});
  expect(model.props.value).toBe(EXAMPLE_MODEL);
  expect(field("provider-form-apiKey").props.type).toBe("password");
  choose("settings.providerForm.protocolAria","openai-completions");
  expect(field("provider-form-baseUrl").props.value).toBe("https://api.anthropic.com");
  change(model," ");
  await submit();
  expect(field("provider-form-models-error").props.role).toBe("alert");
  expect(field("provider-form-name-error").props.role).toBe("alert");
  expect(field("provider-form-apiKey-error").props.role).toBe("alert");
  expect(fixture.create).not.toHaveBeenCalled();
});

it("retains custom values, never submits the masked key, and keeps the form on a failed save",async()=>{
  fixture.profiles=[profile("one",{contextWindow:131072,maxTokens:4096,notes:"scenario",apiKeyMasked:"••••"})];
  fixture.update.mockRejectedValueOnce(new Error("offline fixture"));
  await mount("providers");edit();
  expect(opts().props.open).toBe(true);
  const secret=field("provider-form-apiKey");
  expect(secret.props.value).toBe("");expect(secret.props.placeholder).toBe("••••");
  toggleOptions(false);
  const summary=opts().findByType("summary").findByType("small").children.join("");
  expect(summary).toContain("128K");expect(summary).toContain("settings.providerForm.hasNotes");
  await submit();
  expect(fixture.update).toHaveBeenCalledWith("one",{
    name:"one",baseUrl:"https://fixture.invalid",api:"openai-responses",models:["mock-a","mock-b"],
    iconColor:"#111111",notes:"scenario",maxTokens:4096,contextWindow:131072,
  });
  const rejection=view.root.findByProps({role:"alert"});
  expect(rejection.children).toEqual(["offline fixture"]);
  expect(rejection.parent?.type).toBe("footer");
  expect(rejection.props.tabIndex).toBe(0);
  expect(opts().props.open).toBe(false);
  expect(field("provider-form-maxTokens").props.value).toBe("4096");
});

it("does not interpret a half-entered number as an explicit clear, or carry it to a second service",async()=>{
  fixture.profiles=[profile("one",{maxTokens:2048}),profile("two")];
  await mount("providers");edit();
  const out=()=>field("provider-form-maxTokens");
  act(()=>out().props.onInput({currentTarget:{validity:{badInput:true}}}));
  change(out(),"");toggleOptions(false);
  expect(out().props["aria-invalid"]).toBe(true);
  await submit();
  expect(fixture.update).not.toHaveBeenCalled();expect(opts().props.open).toBe(true);
  act(()=>button("settings.providerForm.cancel").props.onClick());
  edit(1);
  expect(opts().props.open).toBe(false);
  expect(out().props["aria-invalid"]).toBe(false);
  expect(field("provider-form-name").props.value).toBe("two");
  expect(fixture.update).not.toHaveBeenCalled();
});

it("keeps both context advisories readable after collapse and sends null only on explicit reset",async()=>{
  fixture.profiles=[profile("one",{maxTokens:4096,contextWindow:262144})];
  fixture.update.mockResolvedValueOnce(profile("one"));
  await mount("providers");edit();
  const control="settings.providerForm.contextWindowAria";
  change(field("provider-form-maxTokens"),"");
  choose(control,"32768");toggleOptions(false);
  expect(view.root.findByProps({role:"status"}).children).toContain("settings.providerForm.smallContextWindowHint");
  toggleOptions(true);choose(control,"1000000");toggleOptions(false);
  expect(view.root.findByProps({role:"status"}).children).toContain("settings.providerForm.contextWindowHint");
  toggleOptions(true);choose(control,"");await submit();
  expect(fixture.update).toHaveBeenCalledWith("one",expect.objectContaining({maxTokens:null,contextWindow:null}));
});

it.each(["http","sse","stdio"])("submits only the fields relevant to %s",async(type)=>{
  fixture.addServer.mockRejectedValueOnce(new Error("rejected fixture"));
  await mount("mcp");
  act(()=>button("settings.mcp.addServer").props.onClick());
  change(field("mcp-form-name"),"fixture");
  change(field("mcp-form-url"),"https://example.invalid/endpoint");
  choose("settings.mcpForm.transportAria","stdio");
  expect(field("mcp-command-guide").children).toContain("settings.mcpForm.runScope");
  change(field("mcp-form-command"),"fixture-program");
  change(field("mcp-form-arguments"),"one, two,,three");
  if(type!=="stdio")choose("settings.mcpForm.transportAria",type);
  await submit();
  expect(fixture.addServer).toHaveBeenCalledWith("fixture",type==="stdio"?
    {type,command:"fixture-program",args:["one","two","three"]}:{type,url:"https://example.invalid/endpoint"});
  const rejected=view.root.findByProps({role:"alert"});
  expect(rejected.children).toContain("rejected fixture");
  expect(rejected.parent?.type).toBe("footer");
  act(()=>button("settings.mcpForm.cancel").props.onClick());
  expect(fixture.addServer).toHaveBeenCalledTimes(1);
});

function deferred() {
  let resolve!: (value:unknown)=>void;
  let reject!: (reason: Error)=>void;
  const promise = new Promise((pass,fail)=>{resolve=pass;reject=fail;});
  return {resolve,reject,promise};
}
const passed=(id:string)=>profile(id,{healthStatus:"healthy",healthCheckedAt:10,modelHealth:[{model:"mock-a",status:"healthy"}]});
const row=(i:number)=>view.root.findAllByType("article")[i]!;
const testButton=(i:number)=>row(i).findByProps({"aria-label":"settings.providers.test"});
const start=(i:number)=>act(()=>{testButton(i).props.onClick();});
const inProgress=(i:number)=>testButton(i).props["aria-busy"];
const notices=(i:number)=>row(i).findAllByProps({role:"status"});
const redraw=(isOpen:boolean)=>act(()=>view.update(<SettingsDialog isOpen={isOpen} initialTab="providers" onClose={noop}/>));

it.each([0,1])("keeps both services busy until their own response, first completion %i",async(first)=>{
  fixture.profiles=[profile("a"),profile("b")];
  const pending=[deferred(),deferred()];
  fixture.probe.mockImplementation((id:string)=>pending[id==="a"?0:1].promise);
  await mount("providers");
  act(()=>{testButton(0).props.onClick();testButton(0).props.onClick();});
  start(1);
  expect(fixture.probe).toHaveBeenCalledTimes(2);
  expect([inProgress(0),inProgress(1)]).toEqual([true,true]);
  await act(async()=>pending[first].resolve(passed(first?"b":"a")));
  expect(inProgress(first)).toBe(false);expect(inProgress(1-first)).toBe(true);
  await act(async()=>pending[1-first].reject(new Error("fixture error")));
  expect(notices(1-first)[0]!.props.className).toContain("--error");
  fixture.probe.mockResolvedValueOnce(passed(first?"a":"b"));
  await act(async()=>start(1-first));
  expect(notices(1-first)[0]!.props.className).not.toContain("--error");
});

it("retains a completed test on cancel and failed save; drops it on accepted change",async()=>{
  fixture.profiles=[profile("a")];fixture.probe.mockResolvedValueOnce(passed("a"));
  await mount("providers");await act(async()=>start(0));
  edit();act(()=>button("settings.providerForm.cancel").props.onClick());
  expect(notices(0)).toHaveLength(1);
  fixture.update.mockRejectedValueOnce(new Error("synthetic"));edit();await submit();
  act(()=>button("settings.providerForm.cancel").props.onClick());expect(notices(0)).toHaveLength(1);
  fixture.update.mockResolvedValueOnce(profile("a"));edit();await submit();
  expect(notices(0)).toHaveLength(0);
});

it.each(["save","remove","reopen","changed"])("never lets a retired test replace a later one after %s",async(kind)=>{
  fixture.profiles=[profile("a"),profile("b")];
  const older=deferred(),later=deferred();
  fixture.probe.mockReturnValueOnce(older.promise).mockReturnValueOnce(later.promise);
  await mount("providers");start(0);
  if(kind==="save"){
    fixture.update.mockResolvedValueOnce(profile("a"));edit();await submit();
  }else if(kind==="remove"){
    fixture.remove.mockResolvedValueOnce(undefined);
    await act(async()=>button("settings.providers.remove").props.onClick({currentTarget:{}}));
  }else if(kind==="reopen"){
    redraw(false);redraw(true);
  }else{
    fixture.profiles=[profile("a",{updatedAt:2}),profile("b")];redraw(true);
  }
  expect(notices(0)).toHaveLength(0);
  fixture.merge.mockClear();
  const notify=vi.fn();window.addEventListener("provider-profiles-updated",notify);
  start(0);
  await act(async()=>older.resolve(passed("a")));
  expect(inProgress(0)).toBe(true);
  expect(notify).not.toHaveBeenCalled();
  expect(fixture.merge).not.toHaveBeenCalled();
  await act(async()=>later.resolve(passed("a")));
  expect(fixture.merge).toHaveBeenCalledOnce();expect(notify).toHaveBeenCalledOnce();
  expect(inProgress(0)).toBe(false);
});

it("ignores a previous error arriving after the next round succeeds",async()=>{
  fixture.profiles=[profile("a")];
  const older=deferred();
  fixture.probe.mockReturnValueOnce(older.promise).mockResolvedValueOnce(passed("a"));
  await mount("providers");start(0);redraw(false);redraw(true);
  await act(async()=>start(0));
  expect(notices(0)).toHaveLength(1);
  await act(async()=>older.reject(new Error("outdated failure")));
  expect(notices(0)[0]!.props.className).not.toContain("--error");
  expect(fixture.merge).toHaveBeenCalledOnce();
});

it("keeps service B's completed result when deleting A fails",async()=>{
  fixture.profiles=[profile("a"),profile("b")];
  fixture.probe.mockResolvedValueOnce(passed("a")).mockResolvedValueOnce(passed("b"));
  fixture.remove.mockRejectedValueOnce(new Error("not removed"));
  await mount("providers");await act(async()=>start(0));await act(async()=>start(1));
  await act(async()=>button("settings.providers.remove").props.onClick({currentTarget:{}}));
  expect(notices(0)).toHaveLength(1);expect(notices(1)).toHaveLength(1);
  expect(fixture.probe).toHaveBeenCalledTimes(2);
});
