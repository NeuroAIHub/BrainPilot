/**
 * Feedback case 07 — every blocked/failed step must carry a reason; when the
 * event has none the card must say so instead of leaving only an icon.
 *
 * Current behavior: `SystemMessageBubble` renders `view.message` verbatim. An
 * empty message produces an empty paragraph (icon + level label only).
 *
 * Expected behavior: the card still explains "没有记录原因". `it.fails`.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../packages/web/src/i18n/useT", async () => {
  const { translate } = await import("../../packages/web/src/i18n/translate");
  return {
    useT: () => (key: string, vars?: Record<string, string | number>) => translate("zh-CN", key, vars),
  };
});

import { SystemMessageBubble } from "../../packages/web/src/components/chat/SystemMessageBubble";
import type { SystemMessageView } from "../../packages/web/src/contracts/backend";
import { translate } from "../../packages/web/src/i18n/translate";

const t = (key: string) => translate("zh-CN", key);

function view(overrides: Partial<SystemMessageView>): SystemMessageView {
  return {
    level: "error",
    message: "",
    recoverable: true,
    code: "STEP_BLOCKED",
    ...overrides,
  };
}

function text(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}

describe("feedback-case-07 blocked step reason", () => {
  it("shows the recorded reason on a failed step", () => {
    const html = renderToStaticMarkup(
      <SystemMessageBubble view={view({ message: "工作区被占用，这一步先停下了。" })} />,
    );
    expect(text(html)).toContain("工作区被占用，这一步先停下了。");
  });

  it.fails("shows 没有记录原因 when the failure event carries no reason", () => {
    const html = renderToStaticMarkup(<SystemMessageBubble view={view({ message: "" })} />);
    // Current behavior: the reason paragraph is empty and the level label is
    // the only text. Expected behavior: an explicit "没有记录原因" fallback.
    expect(text(html)).toContain("没有记录原因");
  });
});
