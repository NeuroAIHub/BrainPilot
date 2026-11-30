/**
 * Feedback case 05 — a localhost link in an agent reply is unreachable from the
 * user's computer when the agent runs in the cloud sandbox.
 *
 * Current behavior: Markdown links render exactly as written; there is no
 * sandbox-mode awareness in the message renderer, so the user is invited to
 * click an address that only exists inside the sandbox.
 *
 * Expected behavior: in cloud sandbox mode a `127.0.0.1` / `localhost` link is
 * annotated with "这是沙箱里的地址，你的电脑打不开". Recorded as `it.fails`.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownMessage } from "../../packages/web/src/components/chat/MarkdownMessage";

function visibleText(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}

describe("feedback-case-05 sandbox-local address warning", () => {
  it.fails("warns that a sandbox-localhost link cannot be opened from the user's computer", () => {
    // `cloudSandbox` is the desired mode signal; the current component has no
    // mode prop and ignores it.
    const html = renderToStaticMarkup(
      <MarkdownMessage
        content={"报告在 [本地预览](http://127.0.0.1:9000/report) 和 [服务](http://localhost:3000/)。"}
        cloudSandbox
      />,
    );
    const text = visibleText(html);
    expect(text).toContain("这是沙箱里的地址，你的电脑打不开");
  });
});
