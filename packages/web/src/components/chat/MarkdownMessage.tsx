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
  documentFileTarget,
  relativeFileTarget,
  type WorkspaceDocument,
  parseWorkspaceFileHref,
  type WorkspaceFileTarget,
} from "./workspaceFileLink";
import { WorkspacePlot } from "./WorkspacePlot";

interface MarkdownMessageProps {
  content: string;
  workspaceDocument?: WorkspaceDocument;
  workspaceFileSessionId?: string;
  onOpenWorkspaceFile?: (target: WorkspaceFileTarget) => void;
  /**
   * True when the agent runs in a sandbox that is not the browser's machine.
   * Local (`brainpilot up`) replies must not carry the loopback-address warning.
   */
  cloudSandbox?: boolean;
  /** Translated warning label; the host passes the active locale. */
  sandboxLocalLabel?: string;
  /**
   * Host opt-in for inline workspace PNGs. Only set for finished assistant
   * messages whose session matches the workspace file session.
   */
  showWorkspacePlots?: boolean;
  /** Legacy flag; inline images are disabled while a message is streaming. */
  streaming?: boolean;
}

const WORKSPACE_ROOT = "/workspace";

// An href that addresses a managed file (workspace, session file route, or the
// /data tree) must never be rewritten into a navigable app URL when it is
// rendered as an image source.
function isManagedHref(src: string | undefined): boolean {
  const trimmed = src?.trim() ?? "";
  return trimmed.startsWith(`${WORKSPACE_ROOT}/`)
    || trimmed.startsWith("/sessions/")
    || trimmed.startsWith("/data/");
}

// Only an explicit /workspace/ path that still normalises under /workspace and
// names a PNG is eligible for inline rendering. Relative paths, deep links and
// /data files are not current-workspace images.
function inlineWorkspaceImagePath(src: string | undefined): string | null {
  const trimmed = src?.trim();
  if (!trimmed || !trimmed.startsWith(`${WORKSPACE_ROOT}/`)) return null;
  const target = parseWorkspaceFileHref(trimmed);
  if (!target || !target.path.startsWith(`${WORKSPACE_ROOT}/`)) return null;
  return target.path.toLowerCase().endsWith(".png") ? target.path : null;
}

function MarkdownMessageImpl({
  content,
  workspaceFileSessionId,
  workspaceDocument,
  onOpenWorkspaceFile,
  cloudSandbox = false,
  sandboxLocalLabel,
  showWorkspacePlots = false,
  streaming = false,
}: MarkdownMessageProps) {
  const normalizedContent = normalizeMarkdownForRendering(content);
  const localAddressLabel = sandboxLocalLabel
    ?? translate(DEFAULT_LOCALE, "chat.link.sandboxLocal");

  const canShowInlineImage = showWorkspacePlots
    && !streaming
    && !!workspaceFileSessionId
    && !!onOpenWorkspaceFile;

  return (
    <div className="message-card__content">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }]]}
        rehypePlugins={[rehypeHighlight, rehypeKatex]}
        urlTransform={(url, key) => {
          if (workspaceDocument) return defaultUrlTransform(url);
          // Image sources are never rewritten into navigation addresses: the
          // img renderer decides whether the file can be loaded.
          if (key === "src") {
            return parseWorkspaceFileHref(url) ? url : defaultUrlTransform(url);
          }
          const target = parseWorkspaceFileHref(url);
          if (!target) return defaultUrlTransform(url);
          return workspaceFileSessionId
            ? buildWorkspaceFileDeepLink(workspaceFileSessionId, target)
            : url;
        }}
        components={{
          a: ({ href, children, node: _node, ...props }) => {
            if (workspaceDocument) {
              const file = documentFileTarget(workspaceDocument.path, href);
              if (file) {
                return <a {...props} href={buildWorkspaceFileDeepLink(workspaceDocument.sessionId, file)}
                  data-workspace-file={file.path}
                  onClick={event => { event.preventDefault(); workspaceDocument.open(file); }}>{children}</a>;
              }
              if (href && /^https?:\/\//i.test(href)) {
                return <a {...props} href={href} rel="noreferrer noopener">{children}</a>;
              }
              return <span>{children}</span>;
            }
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
          img: ({ src, alt, node: _node, ...props }) => {
            if (workspaceDocument) {
              const file = documentFileTarget(workspaceDocument.path, src);
              if (file?.path.toLowerCase().endsWith(".png")) {
                return <WorkspacePlot path={file.path} alt={alt || ""} sessionId={workspaceDocument.sessionId}
                  onOpenWorkspaceFile={workspaceDocument.open} />;
              }
              return <span className="markdown-image-alt">{alt || ""}</span>;
            }
            // An assistant's relative PNG is a link, never an automatic file read.
            if ((canShowInlineImage || streaming) && src && !/^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(src)) {
              const file = relativeFileTarget(src);
              if (file?.path.toLowerCase().endsWith(".png") && canShowInlineImage && workspaceFileSessionId) {
                return <a href={buildWorkspaceFileDeepLink(workspaceFileSessionId, file)}
                  data-workspace-file={file.path}
                  onClick={event => {
                    event.preventDefault();
                    event.stopPropagation();
                    onOpenWorkspaceFile?.(file);
                  }}>{alt || file.path.split("/").pop()}</a>;
              }
              if (!file || file.path.toLowerCase().endsWith(".png")) {
                return <span className="markdown-image-alt">{alt || ""}</span>;
              }
            }
            if (isManagedHref(src)) {
              const path = inlineWorkspaceImagePath(src);
              if (canShowInlineImage && path && workspaceFileSessionId) {
                return (
                  <WorkspacePlot
                    path={path}
                    alt={alt || ""}
                    sessionId={workspaceFileSessionId}
                    onOpenWorkspaceFile={onOpenWorkspaceFile}
                  />
                );
              }
              // Streaming, user text, cross-session and /data images: show the
              // description only and issue no request.
              return <span className="markdown-image-alt">{alt || ""}</span>;
            }

            return <img {...props} src={src} alt={alt} />;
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
