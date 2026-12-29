import { strict as assert } from "node:assert";
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeMethodReferenceExt, sameNotePath, selectionNoteRequest } from "../extensions/method-reference.js";
import type { ManagedPathRoots } from "../managed-path-rewrite.js";

describe("workspace-bound measurement note", () => {
  let dir: string;
  let roots: ManagedPathRoots;
  const file = "notes.md";
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "bp-note-path-"));
    roots = {cwd:join(dir, "workspaces", "one"), persistentDir: join(dir,"data"), sharedDir:join(dir,"shared")};
    await mkdir(roots.cwd,{recursive:true});
    await writeFile(join(roots.cwd,file),"fixture");
  });
  afterEach(async () => { await rm(dir,{recursive:true,force:true}); });

  it("uses a complete managed workspace path, never a similar basename", async () => {
    for (const path of [file, "./notes.md", join(roots.cwd,file), "/workspace/notes.md"]) {
      expect(sameNotePath(file,path,roots)).toBe(true);
    }
    for (const path of [undefined, null, "", 123, " notes.md", "../one/notes.md", "part/../notes.md",
      "../two/notes.md", "/data/notes.md", "/attachments/notes.md", "/shared/notes.md",
      "/workspace/elsewhere/notes.md", "/workspace/../workspace/notes.md", "/tmp/notes.md",
      join(roots.cwd+"-2",file), join(roots.cwd,".attachments",file), join(roots.cwd,"extra",file),
      "file:///workspace/notes.md", "notes.md\0"]) {
      expect(sameNotePath(file,path,roots)).toBe(false);
    }
    await symlink(join(roots.cwd,file),join(roots.cwd,"indirect.md"));
    expect(sameNotePath("indirect.md","indirect.md",roots)).toBe(false);
    await link(join(roots.cwd,file),join(roots.cwd,"alias.md"));
    expect(sameNotePath(file,file,roots)).toBe(false);
  });

  it("retains the coverage check through unrelated tools and reports gaps on write as well as read", async () => {
    type Api = Parameters<ReturnType<typeof makeMethodReferenceExt>>[0];
    let hook!: Parameters<Api["on"]>[1];
    type Msg = Parameters<typeof hook>[0]["messages"][number];
    const sample = (event: number, text: string) => text+
      "\n\nA · 【本地文件 · 本机计算】头皮脑电第 1 通道，起点前 0.5 秒，峰峰值 4 µV，"+
      "\nB · 【本地文件 · 本机计算】头皮脑电第 1 通道，起点后 0.5 秒，峰峰值 7 µV，"+
      "\n同一条本机记录、同一通道，事件 #"+event+" 起点 1 秒，采样率 200 Hz";
    const first=sample(1,"first selection");
    const text=sample(2,"同一条记录，请把两次选段读数写入 notes.md。");
    const report="事件 #2\n| 事件 | 前 | 后 | 变化量 |\n| 事件 #2 | 4 µV | 7 µV | +3 µV |";
    const messages: Msg[] = [{role:"user", content:first}, {role:"assistant",content:"OK"}, {role:"user",content:text}];
    makeMethodReferenceExt(async current => selectionNoteRequest(current, previous=>previous===first),undefined,roots)({
      getActiveTools:()=>["skill_search","read","write","bash"],
      on:(_,fn)=>{hook=fn;},
    });
    const exchange = (name: string, path?: string, content=report) => {
      const id = String(messages.length);
      messages.push({role:"assistant",content:[{type:"toolCall",name,id,arguments:{path,content}}]},
        {role:"toolResult",toolCallId:id,toolName:name,isError:false,content:[{type:"text",text:content}]});
    };
    const check = async () => {
      const r = await hook({messages});
      const last = r?.messages.at(-1);
      assert(last?.role==="custom");
      const value = JSON.stringify(last);
      expect(value).not.toContain("notes.md");
      expect(value).not.toContain("µV");
      return value;
    };
    expect(await check()).toContain("两个选段");
    exchange("bash");
    expect(await check()).toContain("两个选段");
    exchange("write",join(roots.cwd,file));
    const justWritten=await check();
    expect(justWritten).toContain("先用 read");
    expect(justWritten).toContain("补齐");
    expect(justWritten).not.toContain("同一文件已读回");
    exchange("read","/workspace/notes.md");
    expect(await check()).toContain("补齐");
    exchange("bash");
    expect(await check()).toContain("补齐");
    messages.push({role:"user",content:"继续处理另一个话题"});
    expect(await hook({messages})).toBeUndefined();
  });
});
