import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdir, mkdtemp, readFile, readdir, writeFile, rm, symlink, link } from "node:fs/promises";
import { createServer } from "../server.js";

const fault=vi.hoisted(()=>({binding:false}));
vi.mock("../managed-files.js", async original => {
  const files=await original<typeof import("../managed-files.js")>();
  return {...files,writeManagedFile:async(...args:Parameters<typeof files.writeManagedFile>)=>{
    if(fault.binding && args[1].endsWith("draft-handoff.json"))throw new Error("simulated failure");
    return files.writeManagedFile(...args);
  }};
});
const roots:string[]=[];
const root=async()=>{
  const dir=await mkdtemp(join(tmpdir(),"handoff-"));
  roots.push(dir);
  return dir;
};
afterEach(async()=>{
  fault.binding=false;
  for(const path of roots.splice(0))await rm(path,{recursive:true,force:true});
});
type Ticket={name:string;size:number;receipt:string};
const upload="/sessions/local/files/drafts/";
const start="/sessions/draft/start";
const check="/sessions/draft/check";
const remove="/sessions/draft/remove";
const base64=(data:string)=>Buffer.from(data).toString("base64");
const post=(body:object)=>({method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
const submit=(attachments:Ticket[])=>({version:1,confirmed:true,draftId:randomUUID(),attachments});
const stage=(root:string,item:Ticket)=>join(root,".bp-composer-v1",createHash("sha256").update(item.receipt).digest("hex"),"bytes");
const client=(dataRoot:string)=>{
  const {app,manager}=createServer({dataRoot,persist:true,uploadMaxBytes:128});
  const put=async(name:string,body:string,receipt=randomUUID())=>{
    const response=await app.request(upload+receipt,post({name,contentBase64:base64(body)}));
    expect(response.status).toBe(201);
    return await response.json() as Ticket;
  };
  const change=(url:string,body:object)=>app.request(url,post(body));
  const verify=(...items:Ticket[])=>change(check,{version:1,attachments:items});
  return {app,manager,put,change,verify};
};

describe("Isolated handoff to ordinary sessions",()=>{
  it("does not touch the previous client, another session or another owner",async()=>{
    const dir=await root(), second=await root();
    const legacy=join(dir,"workspaces/local/.attachments");
    await mkdir(legacy,{recursive:true});await writeFile(join(legacy,"sample.txt"),"legacy");
    let a=client(dir);
    const other=client(second);
    try {
      const before=await readdir(dir,{recursive:true});
      for(const path of [start,upload+"status"]){
        expect(await (await a.app.request(path+"?token=")).json()).toEqual({version:1,isolatedDrafts:true});
        expect((await a.app.request(path+"?flag=1")).status).toBe(400);
      }
      expect((await a.verify()).status).toBe(200);
      expect(await readdir(dir,{recursive:true})).toEqual(before);
      const first=await a.put("sample.txt","first");
      const sibling=await a.put("sample.txt","other");
      expect((await other.verify(first)).status).toBe(409);
      expect((await other.change(start,submit([first]))).status).toBe(409);
      expect(await other.manager.listSessions()).toHaveLength(0);
      const empty=submit([]);
      expect((await a.change(start,empty)).status).toBe(201);
      expect(await readdir(join(dir,"workspaces",empty.draftId))).not.toContain(".attachments");
      await a.manager.shutdownAndSave();
      a=client(dir);
      expect((await a.verify(first)).status).toBe(200);
      expect((await a.verify(sibling)).status).toBe(200);
      const req=submit([first]);
      expect((await a.change(start,req)).status).toBe(201);
      expect(await readFile(join(dir,"workspaces",req.draftId,".attachments",first.name),"utf8")).toBe("first");
      expect((await a.verify(first)).status).toBe(409);
      expect((await a.verify(sibling)).status).toBe(200);
      expect((await a.change(start,submit([first]))).status).toBe(409);
      const same=await a.change(start,req);
      expect((await same.json()).id).toBe(req.draftId);
      const file=join(dir,"workspaces",req.draftId,".attachments",first.name);
      await writeFile(file,"wrong");
      expect((await a.change(start,req)).status).toBe(409);
      expect(await readFile(file,"utf8")).toBe("wrong");
      expect((await a.change(remove,{version:1,attachment:sibling,confirmed:false})).status).toBe(400);
      expect((await a.change(remove,{version:1,attachment:sibling,confirmed:true})).status).toBe(200);
      expect((await a.verify(sibling)).status).toBe(409);
      expect(await readFile(join(legacy,"sample.txt"),"utf8")).toBe("legacy");
      const old=await a.manager.createSession();
      expect(await readFile(join(dir,"workspaces",old.id,".attachments","sample.txt"),"utf8")).toBe("legacy");
    } finally {await a.manager.shutdownAndSave();await other.manager.shutdownAndSave();}
  });

  it("bounds upload data, disallows arbitrary destinations, mismatches and preexisting workspaces",async()=>{
    const dir=await root(),{put,manager,change,app,verify}=client(dir);
    try {
      const data=base64("ok"),name="one.txt";
      for(const bad of ["../x","a/b","a\\b",".hidden"," ","x ","a:b","x".repeat(256)])
        expect((await change(upload+randomUUID(),{name:bad,contentBase64:data})).status).toBe(400);
      for(const body of [{name,contentBase64:data,path:"/data/one"},{name,contentBase64:"!!"},
        {name,contentBase64:base64("x".repeat(129))}])expect((await change(upload+randomUUID(),body)).status).toBe(400);
      const foreign="/sessions/"+randomUUID()+"/files/drafts/";
      expect((await change(foreign+randomUUID(),{name,contentBase64:data})).status).toBe(404);
      const stream = new ReadableStream<Uint8Array>({start(c){c.enqueue(new Uint8Array([1]));c.error(new Error("aborted"));}});
      const raw={method:"POST",headers:{"content-type":"application/octet-stream"},duplex:"half"};
      expect((await app.request(upload+randomUUID()+"?name=x",{...raw,body:stream})).status).toBe(400);
      expect((await app.request(upload+randomUUID()+"?name=x",{...raw,body:new Uint8Array(129)})).status).toBe(400);
      const first=await put(name,"ok"),item=await put("ONE.txt","x");
      expect((await change(upload+first.receipt,{name,contentBase64:base64("other")})).status).toBe(409);
      for(const bad of [{owner:"x"},{providerId:"x"},{modelId:"x"},{thinkingLevel:"empty"},{resources:{other:[]}},
        {confirmed:false},{version:0},{id:randomUUID()},{draftId:name},{attachments:[first,item]},
        {attachments:[first,first]},{attachments:[{...first,extra:true}]}]) {
        expect((await change(start,{...submit([first]),...bad})).status).toBe(400);
      }
      const conflict=submit([first]);
      const workspace=join(dir,"workspaces",conflict.draftId);
      await mkdir(workspace,{recursive:true});
      expect((await change(start,conflict)).status).toBe(409);
      expect(await readdir(workspace)).toEqual([]);
      expect((await verify({...first,size:first.size+1})).status).toBe(409);
      expect((await change(start,submit([item,{...first,name:"two.txt"}]))).status).toBe(409);
      expect(await readFile(stage(dir,first),"utf8")).toBe("ok");
      expect(await manager.listSessions()).toHaveLength(0);
    } finally {await manager.shutdownAndSave();}
  });

  it("does not transfer or delete unverified links or modified drafts",async()=>{
    const dir=await root(),{put,change,manager}=client(dir),outside=join(await root(),"untouched");
    await writeFile(outside,"ok");
    try {
      for(const mode of ["symbolic","hard","same-size-edit"]) {
        const f=await put("data","ok");
        const p=stage(dir,f);
        await rm(p);
        if(mode==="symbolic")await symlink(outside,p);
        else if(mode==="hard")await link(outside,p);
        else await writeFile(p,"no");
        expect((await change(start,submit([f]))).status).toBe(409);
        expect((await change(remove,{version:1,attachment:f,confirmed:true})).status).toBe(409);
        expect(await readFile(outside,"utf8")).toBe("ok");
      }
      expect(await manager.listSessions()).toHaveLength(0);
    } finally {await manager.shutdownAndSave();}
  });

  it.each(["session","before-receipt"])("leaves recoverable originals when failure occurs at %s",async stageName=>{
    const dir=await root(),{manager,put,verify,change}=client(dir);
    try {
      const a=await put("a","first"),b=await put("b","second"),request=submit([a,b]);
      const dest=join(dir,"workspaces",request.draftId,".attachments");
      const create=manager.createIsolatedSession.bind(manager);
      if(stageName==="session")vi.spyOn(manager,"createIsolatedSession").mockImplementationOnce(async input=>{
        const session=await create(input);
        await mkdir(dest);await writeFile(join(dest,"other"),"unrelated");
        return session;
      });
      fault.binding=stageName==="before-receipt";
      expect((await change(start,request)).status).toBe(409);
      fault.binding=false;
      expect((await verify(a,b)).status).toBe(200);
      expect((await change(start,request)).status).toBe(409);
      expect(await manager.listSessions()).toHaveLength(1);
      expect(await readFile(stage(dir,a),"utf8")).toBe("first");
      expect(await readFile(stage(dir,b),"utf8")).toBe("second");
      if(stageName==="session"){
        expect(await readdir(dest)).toEqual(["other"]);
        expect(await readFile(join(dest,"other"),"utf8")).toBe("unrelated");
      } else {
        expect(await readFile(join(dest,"a"),"utf8")).toBe("first");
        expect(await readFile(join(dest,"b"),"utf8")).toBe("second");
      }
    } finally {await manager.shutdownAndSave();}
  });
});
