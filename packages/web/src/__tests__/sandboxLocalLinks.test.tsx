import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../contracts/backend";
import { MarkdownMessage } from "../components/chat/MarkdownMessage";
import { MessageStream } from "../components/chat/MessageStream";
import { isSandboxLocalAddress } from "../components/chat/sandboxLink";
import { translate } from "../i18n/translate";

vi.mock("../i18n/useT", () => ({
  useT: () => (key: string) => translate("zh-CN", key),
}));

const LABEL = translate("zh-CN", "chat.link.sandboxLocal");

function renderMarkdown(content: string, cloudSandbox: boolean): string {
  return renderToStaticMarkup(
    <MarkdownMessage content={content} cloudSandbox={cloudSandbox} sandboxLocalLabel={LABEL} />,
  );
}

describe("sandbox-local link detection", () => {
  it.each([
    "http://127.0.0.1:8081",
    "https://localhost:3000/report",
    "http://0.0.0.0:9000",
    "http://[::1]:5173/app",
  ])("treats %s as a sandbox-local address", (href) => {
    expect(isSandboxLocalAddress(href)).toBe(true);
  });

  it.each([
    "https://example.com/report",
    "http://127.0.0.1.example.com:8081",
    "http://192.168.1.20:8080",
    "mailto:someone@localhost",
  ])("does not treat %s as a sandbox-local address", (href) => {
    expect(isSandboxLocalAddress(href)).toBe(false);
  });
});

describe("agent Markdown links in sandbox mode", () => {
  it("annotates all four loopback forms with the same icon label", () => {
    const html = renderMarkdown(
      "[a](http://127.0.0.1:8081) [b](http://localhost:3000) [c](http://0.0.0.0:9000) <http://[::1]:5173>",
      true,
    );
    expect(html.match(/class="markdown-link-local-warning"/g) ?? []).toHaveLength(4);
    expect(html.match(new RegExp(`aria-label="${LABEL}"`, "g")) ?? []).toHaveLength(4);
    expect(html).not.toContain(`<p>${LABEL}`);
  });

  it("annotates a bare URL that GFM autolinked", () => {
    const html = renderMarkdown("预览地址 http://127.0.0.1:8081/report 打开即可", true);
    expect(html).toContain('<a href="http://127.0.0.1:8081/report">');
    expect(html).toContain('class="markdown-link-local-warning"');
    // The label is attached to the icon, not injected as a sentence.
    expect(html.replace(/<[^>]*>/g, " ")).not.toContain(LABEL);
  });

  it("leaves fenced code blocks untouched", () => {
    const html = renderMarkdown("```text\nhttp://127.0.0.1:8081\n```", true);
    expect(html).toContain("<code");
    expect(html).not.toContain("markdown-link-local-warning");
    expect(html).not.toContain(`aria-label="${LABEL}"`);
  });

  it("does not annotate ordinary external links", () => {
    const html = renderMarkdown("[report](https://example.com/report)", true);
    expect(html).toContain('href="https://example.com/report"');
    expect(html).not.toContain("markdown-link-local-warning");
  });
});

describe("local mode stays quiet", () => {
  it("does not annotate a loopback link when the agent runs on this machine", () => {
    const html = renderMarkdown("[local](http://127.0.0.1:8081)", false);
    expect(html).toContain('href="http://127.0.0.1:8081"');
    expect(html).not.toContain("markdown-link-local-warning");
  });

  it("does not annotate a user-authored message", () => {
    const message: ChatMessage = {
      id: "u1",
      role: "user",
      content: "http://127.0.0.1:8081 我自己起好了",
      createdAt: "2026-11-30T00:00:00.000Z",
    };
    const html = renderToStaticMarkup(
      <MessageStream messages={[message]} showToolbarCount={false} showTiming={false} />,
    );
    expect(html).not.toContain("markdown-link-local-warning");
    expect(html).not.toContain(`aria-label="${LABEL}"`);
  });
});
