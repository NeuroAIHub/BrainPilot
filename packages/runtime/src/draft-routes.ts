import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { SessionManager } from "./session-manager.js";
import {
  checkDraft, draftId, draftName, DraftConflict, remove, removeDraft,
  start, startDraft, uploadDraft, verify,
} from "./draft-files.js";

const capabilities={version:1,isolatedDrafts:true};
const smallFile=z.strictObject({name:draftName,contentBase64:z.string().max(6*1024*1024)});
const fail=(c:Context)=>c.json({error:"invalid draft request"},400);
const conflict=(c:Context)=>c.json({error:"draft unavailable"},409);
function queryOk(c:Context,raw=false) {
  c.header("Cache-Control","private, no-store");
  const keys=Array.from(new URL(c.req.url).searchParams.keys());
  return keys.length===new Set(keys).size && keys.every(k=>k==="token" || (raw && k==="name"));
}
const mime=(c:Context)=>c.req.header("content-type")?.split(";")[0]?.trim();

// Start consuming the web stream only when the bounded staging file is ready.
// An early client abort must not emit an unhandled Node stream error.
async function* parts(stream:ReadableStream<Uint8Array>) {
  const reader=stream.getReader();
  try {
    for (;;) {
      const chunk=await reader.read();
      if (chunk.done) return;
      yield chunk.value;
    }
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

export function mountDrafts(app:Hono,manager:SessionManager) {
  const files="/sessions/local/files/drafts";
  for(const path of ["/sessions/draft/start",files+"/status"]) {
    app.get(path,c=>{
      if(!queryOk(c)) return fail(c);
      return manager.researchDataRoot ? c.json(capabilities) : c.json({error:"unavailable"},503);
    });
  }
  const jsonLimit=bodyLimit({maxSize:64*1024,onError:c=>c.json({error:"request too large"},413)});
  for(const action of ["start","check","remove"]) {
    app.post("/sessions/draft/"+action,jsonLimit,async c=>{
      if(!queryOk(c) || mime(c)!=="application/json") return fail(c);
      const root=manager.researchDataRoot;
      if(!root) return c.json({error:"unavailable"},503);
      const input=await c.req.json().catch(()=>null);
      try {
        if(action==="check") {
          const parsed=verify.safeParse(input);
          if(!parsed.success) return fail(c);
          await checkDraft(root,parsed.data.attachments);
          return c.json({version:1,matched:true});
        }
        if(action==="remove") {
          const parsed=remove.safeParse(input);
          if(!parsed.success) return fail(c);
          await removeDraft(root,parsed.data.attachment);
          return c.json({version:1,removed:true});
        }
        const parsed=start.safeParse(input);
        if(!parsed.success) return fail(c);
        const session=await startDraft(manager,root,parsed.data);
        return c.json({id:session.id,session},201);
      } catch {return conflict(c);}
    });
  }

  const limitSmall=bodyLimit({maxSize:6*1024*1024,onError:c=>c.json({error:"request too large"},413)});
  app.post(files+"/:receipt",(c,next)=>mime(c)==="application/json"?limitSmall(c,next):next(),async c=>{
    const root=manager.researchDataRoot;
    const receipt=draftId.safeParse(c.req.param("receipt"));
    const raw=mime(c)==="application/octet-stream";
    if(!queryOk(c,raw)||!receipt.success) return fail(c);
    if(!root) return c.json({error:"unavailable"},503);
    const limit=manager.draftUploadLimit;
    try {
      if(raw) {
        const name=draftName.safeParse(c.req.query("name"));
        if(!name.success || !c.req.raw.body) return fail(c);
        const body=parts(c.req.raw.body);
        return c.json(await uploadDraft(root,name.data,receipt.data,body,limit),201);
      }
      if(mime(c)!=="application/json") return fail(c);
      const input=smallFile.safeParse(await c.req.json());
      if(!input.success) return fail(c);
      const bytes=Buffer.from(input.data.contentBase64,"base64");
      if(bytes.toString("base64")!==input.data.contentBase64) return fail(c);
      return c.json(await uploadDraft(root,input.data.name,receipt.data,[bytes],limit),201);
    } catch(error) {return error instanceof DraftConflict ? conflict(c) : fail(c);}
  });
}
