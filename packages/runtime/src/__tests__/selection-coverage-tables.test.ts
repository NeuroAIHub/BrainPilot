import { describe, expect, it } from "vitest";
import { expectedCoverage } from "../extensions/selection-coverage.js";
import { makeMethodReferenceExt, selectionNoteRequest } from "../extensions/method-reference.js";

const sample = (question: string, event: number, a: number, b: number) => [
  question, "",
  "A · 【本地文件 · 本机计算】头皮脑电第 3 通道，起点前 1 秒，峰峰值 " + a + " µV。",
  "B · 【本地文件 · 本机计算】头皮脑电第 3 通道，起点后 1 秒，峰峰值 " + b + " µV。",
  "同一条本机记录、同一通道，事件 #" + event + " 起点 2 秒，采样率 32 Hz。",
].join("\n");
const first = sample("合成亮灯时刻", 7, 4, 13);
const now = sample("同一条记录的熄灯时刻，请保存两次选段读数到 check.md。", 9, 12, 2);
const report = [
  "# 熄灯时刻", "",
  "| 事件 | 选段 | 峰峰值（µV） | RMS (µV) |",
  "|---|---|---|---|",
  "| #7 亮灯 | A 起点前 | 4 | 1 |",
  "| #9 熄灯 | B 起点后 | 2 | 1 |",
  "| #9 熄灯 | A 起点前 | 12 | 3 |",
  "| #7 亮灯 | B 起点后 | 13 | 4 |", "",
  "## 变化量（B − A）",
  "| 事件 | RMS 变化 (μV) | 峰峰值变化（μV） | 相对变化 |",
  "|---|---|---|---|",
  "| #9 熄灯 | −2 | −10（12 → 2） | ×0.17 |",
  "| #7 亮灯 | 3 | +9（4 → 13） | ×3.25 |",
].join("\n");

describe("separate window and signed change tables", () => {
  const plan = expectedCoverage(now, first);
  if (plan.kind !== "check") throw Error("missing synthetic pair");
  it("joins by event and side independently of order, title and unrelated columns", () => {
    expect(plan.status(report)).toBe("covered");
    expect(plan.narrowTitle(report)).toBe(true);
    expect(plan.narrowTitle(report.replace("# 熄灯", "# 亮灯与熄灯"))).toBe(false);
    expect(plan.narrowTitle(report.replace("# 熄灯", "# 汇总"))).toBe(false);
    expect(plan.status(report.replaceAll("事件","Event").replace("选段","Window")
      .replaceAll("起点前","before").replaceAll("起点后","post")
      .replaceAll("峰峰值变化","P2P change").replace("峰峰值","peak-to-peak")
      .replaceAll("µV","uV").replace("（4 → 13）",""))).toBe("covered");
    expect(plan.status(report.replaceAll("#7 ","").replaceAll("#9 ",""))).toBe("covered");
  });
  it.each([
    ["reversed label", "#7 亮灯", "#7 熄灯"],
    ["repeated ID", "#9 熄灯", "#9 #7 熄灯"],
    ["other event", "#9 熄灯", "#17 熄灯"],
    ["duplicate side", "B 起点后", "A 起点前"],
    ["conflicted side", "A 起点前", "B 起点前"],
    ["wrong reading", "12 | 3", "11 | 3"],
    ["ambiguous reading", "12 | 3", "10~12 | 3"],
    ["invalid change", "+9（", "−9（"],
    ["wrong direction", "B − A", "A − B"],
    ["contradictory annotation", "4 → 13", "13 → 4"],
    ["different unit", "峰峰值（µV）", "峰峰值（mV）"],
    ["missing measurement unit", "峰峰值（µV）", "峰峰值"],
    ["RMS only", "峰峰值变化", "RMS 变化"],
    ["missing window", "| #7 亮灯 | B 起点后 | 13 | 4 |", ""],
    ["missing change", "| #7 亮灯 | 3 | +9（4 → 13） | ×3.25 |", ""],
  ])("does not confirm %s", (_,from,to) => {
    expect(plan.status(report.replace(from,to))).toBe("unconfirmed");
  });
  it("rejects duplicate tables and incomplete or oversized readback", () => {
    for (const body of [report+"\n"+report,report.slice(0,-25),report+" ".repeat(65536)]) {
      expect(plan.status(body)).toBe("unconfirmed");
    }
  });

  it("checks explicitly reported half-open sample intervals against the matching event and side", () => {
    const ranges = (q: string, start: number) => q
      .replace("前 1 秒", "前 1 秒，样点 [" + start + ", " + (start+32) + ")")
      .replace("后 1 秒", "后 1 秒，样点 [" + (start+32) + ", " + (start+64) + ")");
    const input = expectedCoverage(ranges(now, 96), ranges(first, 32));
    if (input.kind !== "check") throw Error("missing pair");
    const rows = report.replace("选段 |", "选段 | 样点区间 |")
      .replace("前 | 4", "前 | [32, 64) | 4")
      .replace("后 | 13", "后 | [64, 96) | 13")
      .replace("前 | 12", "前 | [96,128) | 12")
      .replace("后 | 2", "后 | [128,160) | 2");
    expect(input.status(report)).toBe("covered");
    expect(input.status(rows)).toBe("covered");
    expect(plan.status(rows)).toBe("unconfirmed");
    for (const interval of ["[96,128)", "[64,96]", "", "[32,64) or [64,96)"]) {
      expect(input.status(rows.replace("[64, 96)", interval))).toBe("unconfirmed");
    }
  });

  it("limits automatic advice to the approved current conversation and exact readback", async () => {
    type Api = Parameters<ReturnType<typeof makeMethodReferenceExt>>[0];
    let hook!: Parameters<Api["on"]>[1];
    type Msg = Parameters<typeof hook>[0]["messages"][number];
    let admitted = true;
    let tools = ["skill_search","read","write"];
    makeMethodReferenceExt(async text => selectionNoteRequest(text, value => admitted && value === first))({
      getActiveTools: () => tools, on: (_, fn) => { hook = fn; },
    });
    const user = (content: string): Msg => ({role:"user",content});
    const exchange = (name: string, text: string): Msg[] => [
      {role:"assistant",content:[{type:"toolCall",id:name,name,arguments:{path:"check.md",content:report}}]},
      {role:"toolResult",toolCallId:name,toolName:name,isError:false,content:[{type:"text",text}]},
    ];
    const read = async (prior: Msg[], body = report) => {
      const messages = [...prior,user(now),...exchange("write","ok"),...exchange("read",body)];
      const before = JSON.stringify(messages);
      const result = await hook({messages});
      expect(JSON.stringify(messages)).toBe(before);
      return JSON.stringify(result?.messages.at(-1) ?? "");
    };
    const delivered = await read([user(first)]);
    for (const phrase of ["系统自查","勿归因给用户","先给原文件预览链接","标题似乎","波形形态","仅作草稿"]) {
      expect(delivered).toContain(phrase);
    }
    for (const phrase of ["亮灯","熄灯","µV","check.md","未能确认"]) expect(delivered).not.toContain(phrase);
    expect(await read([user(first)],report.slice(0,60))).toContain("尚未核对一致");
    for (const prior of [[], [user(first),user("另一个话题")], [user(first),{role:"custom",content:"summary"} as Msg]]) {
      expect(await read(prior)).toContain("无法确认");
    }
    admitted = false;
    expect(await read([user(first)])).toContain("无法确认");
    tools = ["read","write"];
    expect(await read([user(first)])).toBe('""');
  });
});
