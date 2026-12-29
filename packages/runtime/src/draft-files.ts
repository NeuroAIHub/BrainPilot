/** Draft attachments are private to a manager root. A receipt correlates one
 * completed upload with a visible chip. It never selects an account or root. */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, open, readdir, rename, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { CreateSessionRequestSchema, SessionResourcesSchema, type Session } from "@brainpilot/protocol";
import { checkManagedPath, openManagedFile, writeManagedFile } from "./managed-files.js";
import type { SessionManager } from "./session-manager.js";

export const draftId = z.uuidv4().refine(id => id === id.toLowerCase());
export const draftName = z.string().min(1).max(255).refine(name =>
  name === name.trim() && !name.startsWith(".") && !name.endsWith(".")
  && !/[\\/:\p{Cc}\p{Cf}]/u.test(name) && Buffer.byteLength(name) <= 255);
const key = (name: string) => name.normalize("NFC").toLowerCase();
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
export const attachment = z.strictObject({ name: draftName, size: z.number().int().nonnegative(), receipt: draftId });
const list = z.array(attachment).max(20).refine(items =>
  new Set(items.map(f => key(f.name))).size === items.length &&
  new Set(items.map(f => f.receipt)).size === items.length);
export const verify = z.strictObject({ version: z.literal(1), attachments: list });
export const remove = z.strictObject({ version: z.literal(1), confirmed: z.literal(true), attachment });
export const start = CreateSessionRequestSchema.omit({id:true}).strict().extend({
  version: z.literal(1), confirmed: z.literal(true), draftId, attachments: list,
  resources: SessionResourcesSchema.strict().optional(),
}).refine(input => {
  const fields = [input.modelId, input.providerId];
  return fields.every(f=>f===undefined) ||
    fields.every(f=>f && f===f.trim() && f.length<=256 && !/\p{Cc}/u.test(f));
});
type Item = z.infer<typeof attachment>;
const stored = attachment.extend({ digest:z.string().regex(/^[0-9a-f]{64}$/) });
const rootFor = (root:string) => join(root, ".bp-composer-v1");
const location = (root:string, receipt:string) => join(rootFor(root), sha(receipt));

export class DraftConflict extends Error {}
function requireMatch(condition:unknown): asserts condition {
  if (!condition) throw new DraftConflict();
}

async function smallJson(root:string,path:string) {
  const handle=await openManagedFile(root,path);
  try {
    const info=await handle.stat();
    requireMatch(info.nlink===1 && info.size<=2048);
    return JSON.parse(await handle.readFile("utf8"));
  } finally { await handle.close(); }
}

async function digest(root:string,path:string,size:number) {
  const handle=await openManagedFile(root,path);
  try {
    const info=await handle.stat();
    requireMatch(info.nlink===1 && info.size===size);
    const hash=createHash("sha256");
    for await(const chunk of handle.createReadStream({autoClose:false})) hash.update(chunk);
    return hash.digest("hex");
  } finally { await handle.close(); }
}

// Lock only publication and ownership checks, never a network upload. The
// previous client cannot drain this directory into an ordinary new session.
async function exclusive<T>(root:string,fn:()=>Promise<T>) {
  const lock=join(root, ".bp-composer-v1.lock");
  checkManagedPath(root,lock);
  const lease=await open(lock,"wx",0o600).catch((e:NodeJS.ErrnoException)=>{
    if(e.code==="EEXIST") throw new DraftConflict();
    throw e;
  });
  try {return await fn();}
  finally {
    const own=await lease.stat();
    await lease.close();
    const current=checkManagedPath(root,lock);
    if(current?.isFile() && current.nlink===1 && own.ino===current.ino && own.dev===current.dev) await unlink(lock);
  }
}

async function stage(root:string) {
  const dir=rootFor(root);
  checkManagedPath(root,dir);
  await mkdir(dir,{recursive:true,mode:0o700});
  checkManagedPath(root,dir);
  return mkdtemp(join(dir,"pending-"));
}

// Only discard files created by this request or checked against its receipt.
// Never recursively clear a directory or follow links.
async function discard(root:string,dir:string,names:string[]) {
  for(const name of names) {
    const path=join(dir,name);
    const file=checkManagedPath(root,path);
    if(file?.isFile() && file.nlink===1) await unlink(path);
  }
  await rmdir(dir);
}

export async function uploadDraft(root:string, name:string, receipt:string,
    source:AsyncIterable<Uint8Array>|Uint8Array[], limit:number) {
  const dest=location(root,receipt);
  requireMatch(!checkManagedPath(root,dest));
  const temp=await stage(root);
  let published=false;
  try {
    const hash=createHash("sha256");
    async function* count() {
      for await(const part of source) {hash.update(part);yield part;}
    }
    const size=await writeManagedFile(root,join(temp,"bytes"),count(),limit);
    const item={name,size,receipt};
    await writeManagedFile(root,join(temp,"info"),[Buffer.from(JSON.stringify({...item,digest:hash.digest("hex")}))],2048);
    return await exclusive(root,async()=>{
      requireMatch(!checkManagedPath(root,dest));
      await rename(temp,dest);
      published=true;
      return item;
    });
  } finally {
    if (!published) await discard(root,temp,["bytes","info"]);
  }
}

async function checked(root:string,item:Item) {
  const dir=location(root,item.receipt);
  requireMatch(checkManagedPath(root,dir)?.isDirectory());
  const meta=stored.parse(await smallJson(root,join(dir,"info")));
  requireMatch(meta.receipt===item.receipt && meta.name===item.name && meta.size===item.size);
  const path=join(dir,"bytes");
  const file=checkManagedPath(root,path);
  requireMatch(file?.isFile() && file.nlink===1 && file.size===item.size);
  return {dir,path,meta};
}

export async function checkDraft(root:string,items:Item[]) {
  for(const item of items) await checked(root,item);
}

export async function removeDraft(root:string,item:Item) {
  await exclusive(root,async()=>{
    const {dir,path,meta}=await checked(root,item);
    requireMatch(await digest(root,path,item.size)===meta.digest);
    await discard(root,dir,["bytes","info"]);
  });
}

function sessionBinding(session:Session) {
  const {id,createdAt,providerId,modelId,domainResources,resources,thinkingLevel}=session;
  return sha(JSON.stringify({id,createdAt,providerId,modelId,domainResources,resources,thinkingLevel}));
}

export async function startDraft(manager:SessionManager,root:string,input:z.infer<typeof start>) {
  return exclusive(root,async()=>{
    const {draftId:id,attachments,version,confirmed,...options}=input;
    const fingerprint=sha(JSON.stringify(input));
    const binding=join(root,".bp",id,"draft-handoff.json");
    const dest=join(root,"workspaces",id,".attachments");
    if(checkManagedPath(root,binding)) {
      // A session id alone is not a successful retry. Check the exact request,
      // the original creation and the content still available to that session.
      const prior=await smallJson(root,binding);
      requireMatch(prior.fingerprint===fingerprint && await manager.ensureLoaded(id));
      const session=manager.getSession(id);
      requireMatch(session && sessionBinding(session)===prior.binding);
      const directory=checkManagedPath(root,dest);
      if (directory) requireMatch(directory.isDirectory() && (await readdir(dest)).length===attachments.length);
      const digests:string[]=[];
      for(const item of attachments) digests.push(await digest(root,join(dest,item.name),item.size));
      requireMatch(sha(JSON.stringify(digests))===prior.data && manager.researchDataRoot===root);
      return session;
    }
    const temp=attachments.length ? await stage(root) : undefined;
    const pending:string[]=[];
    const hashes:string[]=[];
    let promoted=false;
    try {
      // Assemble a complete, checked directory off-workspace. A failed copy
      // must leave every registered draft available to its original client.
      for(const item of attachments) {
        const {dir,path,meta}=await checked(root,item);
        const fresh=join(temp!,item.name);
        requireMatch(!checkManagedPath(root,fresh));
        const handle=await openManagedFile(root,path);
        try {
          await writeManagedFile(root,fresh,handle.createReadStream({autoClose:false}),item.size);
        } finally {await handle.close();}
        pending.push(dir);
        const hash=await digest(root,fresh,item.size);
        requireMatch(hash===meta.digest);
        hashes.push(hash);
      }
      requireMatch(manager.researchDataRoot===root);
      const session=await manager.createIsolatedSession({...options,id});
      requireMatch(session && manager.researchDataRoot===root && !checkManagedPath(root,binding));
      if(temp) {
        requireMatch(!checkManagedPath(root,dest));
        await rename(temp,dest);
        promoted=true;
      }
      await writeManagedFile(root,binding,[Buffer.from(JSON.stringify({
        fingerprint,binding:sessionBinding(session),data:sha(JSON.stringify(hashes)),
      }))],2048);
      for(const dir of pending) await discard(root,dir,["bytes","info"]);
      return session;
    } finally {
      if(temp && !promoted) await discard(root,temp,attachments.slice(0,pending.length).map(a=>a.name));
    }
  });
}
