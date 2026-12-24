import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ResearchProgressLine } from "../components/chat/ResearchProgressLine";

const version = "a1b2c3d4e5".repeat(6) + "beef";
const data = { label:"数据", state:"pass" as const, source:false, reviewer:"独立复核助手" };
const sources = { label:"出处", state:"blocked" as const, source:true };
const reply = { label:"答复文字", producer:"主助手", version, state:"reviewed" as const, scopes:[data] };

describe("researcher's view of this review", () => {
  it("renders nothing on older sessions", () => {
    expect(renderToStaticMarkup(<ResearchProgressLine en={false} people={[]} />)).toBe("");
  });
  it("renders the team even before its first hand-off", () => {
    const html = renderToStaticMarkup(<ResearchProgressLine en people={[{label:"Specialist",state:"partial"}]} />);
    expect(html).toContain("Partial results");
    expect(html).not.toContain("areas checked");
  });
  it("names the only checked area on a solo reply; no checksum in collapsed text", () => {
    const html = renderToStaticMarkup(<ResearchProgressLine en={false} review={reply} people={[]} />);
    expect(html).toContain("仅核对了数据");
    expect(html).toContain("版本标识");
    expect(html).toContain("主助手");
    expect(html.match(/<summary[^>]*>(.*?)<\/summary>/s)?.[1]).not.toContain("a1b2c3d4e5");
    expect(html).toContain(version);
  });
  it("marks the source as unchecked even when the producer claims a pass", () => {
    const html = renderToStaticMarkup(<ResearchProgressLine en={false} people={[]} review={{ ...reply, scopes:[data,sources] }} />);
    expect(html).toContain("草稿 · 出处待核");
    expect(html).toContain("尚未对照外部记录");
    expect(html).not.toContain("已核对 2 项");
  });
  it("requires a positive review verdict in addition to all scope results", () => {
    const html = renderToStaticMarkup(<ResearchProgressLine en={false} people={[]} review={{ ...reply, state:"checking" }} />);
    expect(html).toContain("草稿 · 核对中");
    expect(html).not.toContain("仅核对了数据");
  });
});
