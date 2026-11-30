import { memo, type MouseEvent } from "react";
import { AlertTriangle } from "lucide-react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import { DEFAULT_LOCALE } from "../../i18n/messages";
import { translate } from "../../i18n/translate";
import { normalizeMarkdownForRendering } from "./normalizeMarkdown";
import { isSandboxLocalAddress } from "./sandboxLink";
import {
  buildWorkspaceFileDeepLink,
  parseWorkspaceFileHref,
  type WorkspaceFileTarget,
} from "./workspaceFileLink";

interface MarkdownMessageProps {
  content: string;
  workspaceFileSessionId?: string;
  onOpenWorkspaceFile?: (target: WorkspaceFileTarget) => void;
  /**
   * True when the agent runs in a sandbox that is not the browser's machine.
   * Local (`brainpilot up`) replies must not carry the loopback-address warning.
   */
  cloudSandbox?: boolean;
  /** Translated warning label; the host passes the active locale. */
  sandboxLocalLabel?: string;
}

function MarkdownMessageImpl({
  content,
  workspaceFileSessionId,
  onOpenWorkspaceFile,
  cloudSandbox = false,
  sandboxLocalLabel,
}: MarkdownMessageProps) {
  const normalizedContent = normalizeMarkdownForRendering(content);
  const localAddressLabel = sandboxLocalLabel
    ?? translate(DEFAULT_LOCALE, "chat.link.sandboxLocal");

  return (
    <div className="message-card__content">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }]]}
        rehypePlugins={[rehypeHighlight, rehypeKatex]}
        urlTransform={(url) => {
          const target = parseWorkspaceFileHref(url);
          if (!target) return defaultUrlTransform(url);
          return workspaceFileSessionId
            ? buildWorkspaceFileDeepLink(workspaceFileSessionId, target)
            : url;
        }}
        components={{
          a: ({ href, children, node: _node, ...props }) => {
            const target = href ? parseWorkspaceFileHref(href) : null;
            const warnLocal = cloudSandbox && isSandboxLocalAddress(href);
            const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
              if (!target) return;
              event.preventDefault();
              onOpenWorkspaceFile?.(target);
            };
            return (
              <>
                <a
                  {...props}
                  href={href}
                  data-workspace-file={target ? target.path : undefined}
                  onClick={handleClick}
                >
                  {children}
                </a>
                {warnLocal ? (
                  <span
                    aria-label={localAddressLabel}
                    className="markdown-link-local-warning"
                    role="img"
                    title={localAddressLabel}
                  >
                    <AlertTriangle aria-hidden="true" size={12} />
                  </span>
                ) : null}
              </>
            );
          },
        }}
      >
        {normalizedContent}
      </ReactMarkdown>
    </div>
  );
}

// Memoized so re-renders driven by unrelated parent state (e.g. a sibling
// component changing) don't re-parse markdown for every visible message —
// `content` is a string so default shallow-equal compare is precise.
export const MarkdownMessage = memo(MarkdownMessageImpl);
