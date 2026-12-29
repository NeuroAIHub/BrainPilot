import { describe, expect, it } from "vitest";
import { selectionScope, expectedCoverage } from "../extensions/selection-coverage.js";
import { makeMethodReferenceExt, selectionNoteRequest } from "../extensions/method-reference.js";

const summary = (question: string, event: number, before: number, after: number) => [
  question,
  "",
  "A · 【本地文件 · 本机计算】头皮脑电第 1 通道，起点前 0.5 秒，样点 [10, 20)，共 10 点。峰峰值 " + before + " µV，去均值 RMS 1 µV。",
  "B · 【本地文件 · 本机计算】头皮脑电第 1 通道，起点后 0.5 秒，样点 [20, 30)，共 10 点。峰峰值 " + after + " µV，去均值 RMS 2 µV。",
  "同一条本机记录、同一通道，事件 #" + event + " 起点 1 秒，采样率 20 Hz。样点从 0 起，含起点、不含终点。两窗均无其他事件重叠。",
].join("\n");
const previous = summary("看一下开灯前后的峰峰值。", 3, 2, 7);
const request = "同一条记录的关灯时刻，请把两次选段读数保存为 notes.md。";
const current = summary(request, 8, 11, 4);
const table = [
  "| 事件 | 前 (µV) | 后 (µV) | 变化量 (µV) |",
  "|---|---:|---:|---:|",
  "| 开灯 | 2 | 7 | +5 |",
  "| 关灯 | 11 | 4 | −7 |",
].join("\n");

describe("two distinct selections with two windows each", () => {
  it("requires explicit scope, a common recording and both original measurements", () => {
    expect(selectionScope(request)).toBe("pair");
    expect(selectionScope("仅记录两个窗口的读数")).toBe("current");
    expect(selectionScope("只写当前的选段，上次那条不要写")).toBe("current");
    expect(selectionScope("把两次选段写成表")).toBe("ambiguous");
    expect(selectionScope("两次选段通道一样，来自不同记录")).toBe("ambiguous");
    expect(selectionScope("Save both selections in the same recording")).toBe("pair");
    expect(selectionNoteRequest(previous)).toBeUndefined();
    for (const prior of [undefined, "Unrelated", previous.replaceAll("第 1", "第 2"), previous.replace("事件 #3","事件 #8"),
      previous.replace("20 Hz","50 Hz"), previous.replace("峰峰值 2","峰峰值 缺失"),previous.replaceAll("µV","mV")]) {
      expect(expectedCoverage(current,prior).kind).toBe("ask");
    }
  });
  it("recognizes distinct event rows with labels or IDs, column order, units and signed differences", () => {
    const plan=expectedCoverage(current,previous);
    if(plan.kind!=="check") throw Error("Expected comparable events");
    expect(plan.status(table)).toBe("covered");
    expect(plan.status(table.split("\n").filter(line => !line.includes("开灯")).join("\n"))).toBe("missing");
    expect(plan.status(table.replace("开灯","事件 #3").replace("关灯","事件 #8").replaceAll("µV","μV"))).toBe("covered");
    expect(plan.status("峰峰值 uV\n| ID | After | Before | Difference |\n| EVENT #8 | 4 | 11 | -7 |\n| event #3 | 7 | 2 | +5 |")).toBe("covered");
    expect(plan.status("事件 #8，单位 µV。\n|前后窗|峰峰值|\n|前|11|\n|后|4|")).toBe("missing");
    for(const body of [
      table.replace("开灯","事件 #8 开灯"),
      table.replace("关灯","事件 #3 关灯"),
      table.replace("2 | 7","7 | 2"),
      table.replace("11 | 4","11 | 缺失"),
      table.replace("+5","-7").replace("−7","5"),
      table.replace("前 (","后 ("),
      table.replaceAll("µV","mV"),
      table.replace("开灯","关灯"),
      "开灯与关灯，分作多段；单位 µV。\n2 7 +5\n11 4 −7",
    ]) expect(plan.status(body)).not.toBe("covered");
  });

  it("requires a prior admitted input and keeps its content out of the check message", async () => {
    type Api = Parameters<ReturnType<typeof makeMethodReferenceExt>>[0];
    let hook!: Parameters<Api["on"]>[1];
    const create = (authorized: boolean) => makeMethodReferenceExt(async text =>
      selectionNoteRequest(text, value => authorized && value === previous))({
      getActiveTools:()=>["read","write","skill_search"],
      on:(_,handler)=>{hook=handler;},
    });
    const user = (content: string) => ({ role:"user", content });
    const note = async (middle: Array<{role:string;content:string}>) => {
      const result=await hook({messages:[user(previous),...middle,user(current)]});
      return JSON.stringify(result?.messages.at(-1));
    };
    create(true);
    const ok=await note([{role:"assistant",content:"done"}]);
    expect(ok).toContain("两个选段");
    expect(ok).not.toMatch(/开灯|关灯|notes\.md|µV|事件 #/);
    for(const block of [user("另起话题"),user("[SYSTEM-MESSAGE:trace] unknown"),{role:"compactionSummary",content:"summary"}]) {
      expect(await note([block])).toContain("无法确认");
    }
    create(false);
    expect(await note([])).toContain("无法确认");
  });
});
