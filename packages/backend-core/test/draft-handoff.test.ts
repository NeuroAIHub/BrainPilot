import {randomUUID} from "node:crypto";
import {mkdtemp,readFile,readdir,mkdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {it,expect} from "vitest";
import {createServer} from "@brainpilot/runtime/server";
import {createApp} from "../src/app.js";

it("preserves the model, thought setting and narrowed resources without draining local drafts",async()=>{
  const dataRoot=await mkdtemp(join(tmpdir(),"new-chat-"));
  const original=join(dataRoot,"workspaces/local/.attachments");
  await mkdir(original,{recursive:true});
  await writeFile(join(original,"preserve"),"legacy");
  await mkdir(join(dataRoot,"bp_template"));
  await writeFile(join(dataRoot,"bp_template","providers.json"),JSON.stringify({
    selectedProfileId:"normal",profiles:["normal","selected"].map(id=>({
      id,name:id,models:["one","two"],baseUrl:"http://fixture.invalid",apiKey:"synthetic-only",api:"anthropic-messages",
      reasoningModels:["two"],
    })),
  }));
  let rt=createServer({dataRoot,persist:true});
  const app=createApp({orchestrator:{async ensureRuntime(){return {baseUrl:"http://fixture.invalid"}},
    async stopRuntime(){},async health(){return true}},
    serveWeb:false,dataDir:dataRoot,fetchFn:async(url,init)=>{
      const u=new URL(String(url));u.searchParams.append("token","");
      return rt.app.request(u.pathname+u.search,init);
    }});
  const call=(p:string,input?:object)=>app.request("/api/"+p,input?
    {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(input)}:{});
  const upload="sandbox/local/files/drafts/",start="sessions/draft/start";
  try {
    for (const path of [upload+"status",start]) {
      expect(await (await call(path)).json()).toEqual({version:1,isolatedDrafts:true});
    }
    const receipt=randomUUID(),name="sample.txt";
    const first=await call(upload+receipt,{name,contentBase64:Buffer.from("one").toString("base64")});
    const a=await first.json();
    expect(a).toEqual({receipt,name,size:3});
    const other=randomUUID(),bytes=new Uint8Array([0,255,128,1]);
    const b=await (await app.request("/api/"+upload+other+"?name="+name,{
      method:"POST",headers:{"content-type":"application/octet-stream"},body:bytes,
    })).json();
    expect(b).toEqual({receipt:other,name,size:4});
    const config={providerId:"selected",modelId:"two",domainResources:"full",thinkingLevel:"high",
      resources:{skillIds:["router:06_fMRI_Neuroimaging/brain-connectivity-modeler"],builtinToolIds:[]}};
    const create={...config,title:"Synthetic",version:1,confirmed:true,draftId:randomUUID(),attachments:[a]};
    const initial=await call(start,create);
    expect(initial.status).toBe(201);
    expect(await initial.json()).toMatchObject({id:create.draftId,session:{...config,title:"Synthetic"}});
    const workspace=join(dataRoot,"workspaces",create.draftId);
    expect(await readFile(join(workspace,".attachments",name),"utf8")).toBe("one");
    expect(await readdir(join(workspace,".attachments"))).toEqual([name]);
    await rt.manager.shutdownAndSave();
    rt=createServer({dataRoot,persist:true});
    expect((await call(start,create)).status).toBe(201);
    expect((await call(start,{...create,attachments:[b]})).status).toBe(409);
    expect((await call(start,{...create,modelId:"one"})).status).toBe(409);
    expect((await call(start,{...create,resources:{}})).status).toBe(409);
    expect(await rt.manager.listSessions()).toHaveLength(1);
    expect((await call("sessions/draft/check",{version:1,attachments:[b]})).status).toBe(200);
    const next={...create,draftId:randomUUID(),attachments:[b]};
    expect((await call(start,next)).status).toBe(201);
    expect(await readFile(join(dataRoot,"workspaces",next.draftId,".attachments",name))).toEqual(Buffer.from(bytes));
    expect(await readFile(join(original,"preserve"),"utf8")).toBe("legacy");
    await rt.manager.updateSession(create.draftId,{thinkingLevel:"off"});
    expect((await call(start,create)).status).toBe(409);
    expect((await call("sessions/draft/check",{version:1,attachments:[b]})).status).toBe(409);
  } finally {
    await rt.manager.shutdownAndSave();
    await rm(dataRoot,{recursive:true,force:true});
  }
});
