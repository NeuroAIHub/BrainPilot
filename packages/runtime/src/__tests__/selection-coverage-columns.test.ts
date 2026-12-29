import { describe, expect, it } from "vitest";
import { expectedCoverage } from "../extensions/selection-coverage.js";

const reading = (event: number, name: string, start: number, pre: number, post: number) => [
  "同一条记录的" + name + "时刻，保存两次选段的峰峰值到 readings.md。", "",
  "A · 【本地文件 · 本机计算】头皮脑电第 2 通道，起点前 1 秒，样点 [" +
    start + ", " + (start + 32) + ")。峰峰值 " + pre + " μV。",
  "B · 【本地文件 · 本机计算】头皮脑电第 2 通道，起点后 1 秒，样点 [" +
    (start + 32) + ", " + (start + 64) + ")。峰峰值 " + post + " μV。",
  "同一条本机记录、同一通道，事件 #" + event + " 起点 " + (start / 32 + 1) + " 秒，采样率 32 Hz。",
].join("\n");
const ranges = [
  "| 条件 | 起点样点 | 窗 A（起点前） | 窗 B（起点后） |",
  "| --- | --- | --- | --- |",
  "| 事件 #3（鸣响） | 64 | [32, 64) = [1, 2) s | [64, 96) = [2, 3) s |",
  "| 事件 #8（闪烁） | 128 | [96,128) | [128,160) |",
].join("\n");
const measurements = [
  "## 峰峰值（单位 µV）",
  "| 条件 | 窗 B 峰峰值 | 窗 A 峰峰值 | 变化量（B − A） | 比值（B / A） |",
  "| --- | --- | --- | --- | --- |",
  "| **事件 #8（闪烁）** | **2 µV** | **10 µV** | **−8 µV** | 0.2 |",
  "| 事件 #3（鸣响） | 15 µV | 5 µV | +10 µV | 3 |",
].join("\n");
const rms = measurements.replaceAll("峰峰值","RMS").replace("15 µV","1 µV");
const body = [ranges, measurements, rms].join("\n\n");

describe("event-keyed A and B columns", () => {
  const plan = expectedCoverage(reading(8,"闪烁",96,10,2), reading(3,"鸣响",32,5,15));
  if (plan.kind !== "check") throw Error("missing pair");
  it("uses the two named peak columns, even with different row and column order", () => {
    expect(plan.status(body)).toBe("covered");
    expect(plan.status([rms,ranges,measurements].join("\n\n"))).toBe("covered");
    expect(plan.status(measurements.replaceAll("峰峰值","P2P").replaceAll("窗","Window")
      .replaceAll("µV","uV").replace("变化量","P2P change"))).toBe("covered");
    expect(plan.status(measurements.replaceAll(" µV","").replace("单位","单位 μV"))).toBe("covered");
  });
  it.each([
    ["condition conflict","事件 #8（闪烁）**","事件 #8（鸣响）**"],
    ["foreign event","事件 #8（闪烁）**","事件 #99（闪烁）**"],
    ["wrong window range","[64, 96)","[96, 128)"],
    ["sample direction","窗 A（起点前）","窗 A（起点后）"],
    ["wrong column","窗 B 峰峰值","窗 A 峰峰值"],
    ["mixed metric","窗 B 峰峰值","窗 B RMS"],
    ["mixed unit","15 µV","15 mV"],
    ["swapped values","15 µV | 5 µV","5 µV | 15 µV"],
    ["wrong change","−8 µV","+8 µV"],
    ["reversed change","B − A","A − B"],
    ["ratio instead of change","B − A","B / A"],
    ["percentage instead of change","变化量（B − A）","相对变化量（B − A）%"],
    ["RMS change","变化量（B − A）","RMS 变化量（B − A）"],
    ["missing direction","变化量（B − A）","变化量"],
    ["missing value","15 µV","—"],
  ])("does not pass %s", (_,from,to) => {
    expect(body).toContain(from);
    expect(plan.status(body.replace(from,to))).toBe("unconfirmed");
  });
  it("does not borrow units, labels or values from other measures", () => {
    const fake = measurements.replaceAll("峰峰值","RMS");
    for (const rows of [fake, measurements.replaceAll(" µV","")+"\n\n"+rms,
      measurements+"\n\n"+measurements, measurements.split("\n").slice(0,-1).join("\n")+"\n\n"+rms,
      measurements.replaceAll("事件 #8（闪烁）","无法确认")]) {
      expect(plan.status(rows)).not.toBe("covered");
    }
  });
});
