import { renderToStaticMarkup } from "react-dom/server";
import { SystemMessageBubble, type SystemMessageRecoveryProps } from "../../packages/web/src/components/chat/SystemMessageBubble";
import type { SystemMessageView } from "../../packages/web/src/contracts/backend";

/** Render the real user-facing error card to static HTML for assertions. */
export function renderBubble(
  view: SystemMessageView,
  props: SystemMessageRecoveryProps = {},
): { html: string; primary: string } {
  const html = renderToStaticMarkup(<SystemMessageBubble view={view} {...props} />);
  const detailsAt = html.indexOf("<details");
  return {
    html,
    primary: detailsAt >= 0 ? html.slice(0, detailsAt) : html,
  };
}
