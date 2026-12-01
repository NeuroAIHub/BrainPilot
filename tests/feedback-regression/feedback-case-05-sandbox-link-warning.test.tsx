/**
 * Feedback case 05 — a localhost link in an agent reply is unreachable from the
 * user's computer when the agent runs in a cloud sandbox.
 *
 * `cloudSandbox` is the mode signal the chat host passes from the product's
 * local/hosted mode (`!runtimeConfig.localMode`). Local `brainpilot up` replies
 * must stay unannotated.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownMessage } from "../../packages/web/src/components/chat/MarkdownMessage";
import { translate } from "../../packages/web/src/i18n/translate";

const LABEL = translate("zh-CN", "chat.link.sandboxLocal");

function visibleText(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}

describe("feedback-case-05 sandbox-local address warning", () => {
  it("warns that a sandbox-localhost link cannot be opened from the user's computer", () => {
    const html = renderToStaticMarkup(
      <MarkdownMessage
        content={"报告在 [本地预览](http://127.0.0.1:9000/report) 和 [服务](http://localhost:3000/)。"}
        cloudSandbox
      />,
    );
    const text = visibleText(html);
    // The warning lives on the icon (hover + screen reader), not as body copy.
    expect(text).not.toContain(LABEL);
    expect(html).toContain(`aria-label="${LABEL}"`);
    expect(html).toContain(`title="${LABEL}"`);
    expect(html).toContain("markdown-link-local-warning");
  });

  it("does not warn when the agent runs on the user's own machine", () => {
    const html = renderToStaticMarkup(
      <MarkdownMessage
        content={"[本地预览](http://127.0.0.1:9000/report)"}
        cloudSandbox={false}
      />,
    );
    expect(visibleText(html)).not.toContain(LABEL);
  });
});
