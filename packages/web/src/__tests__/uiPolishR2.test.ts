import { describe, expect, it } from "vitest";
import { messages } from "../i18n/messages";

const zh = messages["zh-CN"];
const en = messages["en-US"];

// Round-2 copy consistency: the workspace surfaces call this view "过程/Process"
// since round 1, so secondary copy must not reintroduce "轨迹/Trace".
describe("round-2 copy consistency", () => {
  it("uses 过程/Process for the trace-updated notice in both locales", () => {
    expect(zh["shell.view.trace"]).toBe("过程");
    expect(en["shell.view.trace"]).toBe("Process");
    expect(zh["shell.view.traceUpdated"]).toBe("过程有新更新");
    expect(en["shell.view.traceUpdated"]).toBe("Process has new updates");
    expect(zh["shell.view.traceUpdated"]).toBe(`${zh["shell.view.trace"]}有新更新`);
    expect(en["shell.view.traceUpdated"]).toBe(`${en["shell.view.trace"]} has new updates`);
    expect(zh["shell.view.traceUpdated"]).not.toContain("轨迹");
    expect(en["shell.view.traceUpdated"]).not.toContain("Trace");
  });

  it("names the persistent mention scope like the File sidebar's data tier", () => {
    expect(zh["files.tier.data"]).toBe("长期资料库");
    expect(en["files.tier.data"]).toBe("Long-term library");
    expect(zh["chat.mention.scope.persistent"]).toBe(zh["files.tier.data"]);
    expect(en["chat.mention.scope.persistent"]).toBe(en["files.tier.data"]);
  });
});
