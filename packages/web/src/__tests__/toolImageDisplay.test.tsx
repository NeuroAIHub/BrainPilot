import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChatMessage, TraceNode } from "../contracts/backend";
import { MessageStream } from "../components/chat/MessageStream";
import { TraceNodeDetail } from "../components/session/TraceNodeDetail";
import { translate } from "../i18n/translate";
import { formatPayload, formatPayloadWithImageOmission } from "../utils/toolDisplay";

const locale = vi.hoisted(() => ({ value: "zh-CN" as "zh-CN" | "en-US" }));
vi.mock("../i18n/useT", async () => {
  const { translate } = await vi.importActual<typeof import("../i18n/translate")>("../i18n/translate");
  return { useT: () => (key: string, vars?: Record<string, string | number>) => translate(locale.value, key, vars) };
});

// Transparent 1×1 PNG. Both stringified tool results and structured values occur on the wire.
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const path = "/workspace/plots/paired.png";
const text = "ACGT".repeat(512);
const payload = Object.freeze({
  path,
  text,
  content: Object.freeze([
    Object.freeze({ type: "image", mimeType: "image/png", data: png }),
    Object.freeze({ type: "text", text: "paired result available" }),
    Object.freeze({ image: "data:image/png;base64," + png }),
  ]),
});
const raw = JSON.stringify(payload);
const forbidden = /iVBORw0KGgo|data:image\/png;base64|AAAC0lEQVR42/;

it("retains the exact raw tool payload and the legacy JSON pretty-printer", () => {
  expect(formatPayload(raw)).toBe(JSON.stringify(payload, null, 2));
  expect(formatPayload(payload)).toContain(png);
  expect(formatPayload(text)).toBe(text);
  expect(formatPayload(path)).toBe(path);
});

describe.each(["zh-CN", "en-US"] as const)("binary presentation (%s)", (lang) => {
  const t = (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars);
  it("redacts PNGs only in presentation, including nested and JSON string values", () => {
    for (const input of [payload, raw]) {
      const rendered = formatPayloadWithImageOmission(input, t("chat.imageOmitted"));
      expect(rendered).not.toMatch(forbidden);
      expect(rendered).not.toContain(lang === "zh-CN" ? "Image data omitted" : "图片数据已省略");
      expect(rendered).toContain(path);
      expect(rendered).toContain(text);
      expect(rendered).toContain("paired result available");
      expect(rendered).toContain(lang === "zh-CN" ? "图片数据已省略" : "Image data omitted");
    }
    expect(JSON.stringify(payload)).toBe(raw);
    expect(formatPayload(payload)).toContain(png);
  });

  it("does not leak image bodies into either chat or the trace technical disclosure", () => {
    locale.value = lang;
    const step: ChatMessage = {
      id: "tool", role: "assistant", kind: "tool", agent: "principal", content: "",
      createdAt: "2026-12-15T11:00:00Z", toolName: "read", toolInput: { path },
      toolResult: raw, toolStatus: "completed",
    };
    const node: TraceNode = {
      id: "trace", title: "Inspect figure", type: "task", status: "completed",
      parents: [], parentIds: [], childIds: [], artifacts: [], toolCalls: ["read"],
      metadata: { toolCalls: [{ id: "tool", name: "read", args: { path }, result: payload }] },
    };
    const chat = renderToStaticMarkup(<MessageStream messages={[step]} showToolbarCount={false} showTiming={false} />);
    const trace = renderToStaticMarkup(<TraceNodeDetail node={node} onSelectNode={() => {}} t={t} />);
    for (const html of [chat, trace]) {
      expect(html).toContain(path);
      expect(html).toContain("paired result available");
      expect(html).toContain(lang === "zh-CN" ? "图片数据已省略" : "Image data omitted");
      expect(html).not.toMatch(forbidden);
      expect(html).not.toContain(lang === "zh-CN" ? "Image data omitted" : "图片数据已省略");
    }
    expect(step.toolResult).toBe(raw);
    expect(JSON.stringify(payload)).toBe(raw);
  });
});
