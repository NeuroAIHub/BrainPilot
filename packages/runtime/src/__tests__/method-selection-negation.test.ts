import {expect,it} from "vitest";
import {selectionNoteRequest} from "../extensions/method-reference.js";

const fragment = "\n\nA · 【本地文件 · 本机计算】已有读数";
const zh = "同一份合成记录，保存两次选段的峰峰值到 note.md";
const en = "Save both selections and readings from the same recording in note.md";
it.each([
  zh+"，不要运行命令，不要另算。",
  "请勿执行命令。"+zh+"。",
  zh+"；无需重新计算。",
  en+". Do not run commands. Do not recalculate.",
  "Please do not execute any commands; "+en+".",
  en+". Never recompute.",
])("recognizes independent limits on the means: %s",request=>{
  const result=selectionNoteRequest(request+fragment);
  expect(result).toMatchObject({selectionNote:"note.md",multiple:true});
});

it.each([
  "不要运行命令写入文件", "不要用命令写入", "不要运行命令，也不要写入", "不要运行命令和保存结果",
  "不要运行命令，不许保存", "不要运行命令，不发送", "不要运行命令，禁止核对", "不要另算，不要检索",
  "不要运行命令，删除原件", "不要运行命令，需要正式分析", "不要另算，请独立审核", "不要另算，请复核",
  "不要运行命令，是否保存还没确定", "不要运行命令，不写文件", "不要运行命令，或保存资料",
])("retains other Chinese conditions: %s",condition=>{
  expect(selectionNoteRequest(zh+"，"+condition+"。"+fragment)).toBeUndefined();
});

it.each([
  "Do not run commands to write a file", "Never run commands and save the results",
  "Do not run commands. Do not write", "Don't run commands. Avoid saving",
  "Do not recalculate. Do not send", "Do not execute commands. No lookup",
  "Never recompute. Do not verify", "Do not run commands. Delete the file",
  "Do not run commands. Formal analysis required", "Never recompute. Review this",
  "Do not run commands. If possible", "Do not run commands or write",
])("retains other English conditions: %s",condition=>{
  expect(selectionNoteRequest(en+". "+condition+"."+fragment)).toBeUndefined();
});
it("never turns a prohibition into a request for a note or adds a path",()=>{
  expect(selectionNoteRequest("两次选段，不要另算。"+fragment)).toBeUndefined();
  expect(selectionNoteRequest(zh+"，不要运行命令。")).toBeUndefined();
  expect(selectionNoteRequest(zh+"，不要另算。再保存 other.md。"+fragment)).toBeUndefined();
});
