import { useState } from "react";
import { LoadingShape } from "../LoadingShape";
import type { WorkspaceDocument } from "../chat/workspaceFileLink";
import { MarkdownMessage } from "../chat/MarkdownMessage";
import { TranslateVars } from "../../i18n/translate";
import { codeLanguage, isMarkdown } from "./filePreview";
import "./workspace-panels.css";

/** Skip highlighting very large files to avoid blocking the main thread. */
const MAX_HIGHLIGHT_BYTES = 200_000;

/** A fence longer than any backtick run in the text, so content can't break out. */
function fenceFor(text: string): string {
  let max = 0;
  const runs = text.match(/`+/g);
  if (runs) {
    for (const r of runs) {
      max = Math.max(max, r.length);
    }
  }
  return "`".repeat(Math.max(3, max + 1));
}

export type PreviewSource =
  | { kind: "text"; text: string; truncated?: boolean }
  | { kind: "image"; blobUrl?: string }
  | { kind: "pdf"; blobUrl?: string }
  | { kind: "download"; blobUrl?: string }
  | { kind: "tooLarge" }
  | { kind: "missing" }
  | { kind: "unreadable"; detail?: string }
  | { kind: "loading"; fileName: string };

interface FilePreviewViewProps {
  name: string;
  source: PreviewSource;
  /** Render markdown (.md) text as formatted HTML instead of raw <pre>. */
  renderMarkdown?: boolean;
  workspaceDocument?: WorkspaceDocument;
  /** Error loading the bytes (image/pdf), shown instead of the media. */
  error?: string | null;
  t: (key: string, vars?: TranslateVars) => string;
  /** When provided, "too large" / "not previewable" notices offer a download. */
  onDownload?: () => void;
  /** Disables the download button while a download is in flight. */
  isDownloading?: boolean;
  /** Callback to retry loading after an error. */
  onRetry?: () => void;
}

function PreviewImage({src,name,t,onRetry}: Pick<FilePreviewViewProps,"name"|"t"|"onRetry"> & {src:string}) {
  const [state, setState] = useState<"waiting"|"ready"|"failed">("waiting");
  if (state === "failed") return (
    <div className="file-preview__notice" role="alert">
      <p>{t("files.preview.imageLoadError")}</p>
      {onRetry && <button type="button" className="file-preview__download" onClick={onRetry}>
        {t("files.preview.retry")}
      </button>}
    </div>
  );
  return <>
    {state === "waiting" && <PreviewWait label={t("files.preview.loadingImage")} />}
    <img src={src} alt={name} hidden={state !== "ready"}
      onLoad={() => setState("ready")} onError={() => setState("failed")} />
  </>;
}

function PreviewWait({label,document = false}: {label:string; document?:boolean}) {
  return <div className="file-preview__waiting" role="status">
    <LoadingShape kind={document ? "document" : "image"} />
    <span>{label}</span>
  </div>;
}

/** Notice text + an optional download fallback for un-previewable files. */
function NoticeWithDownload({
  text,
  onDownload,
  isDownloading,
  t,
}: {
  text: string;
  onDownload?: () => void;
  isDownloading?: boolean;
  t: (key: string, vars?: TranslateVars) => string;
}) {
  return (
    <div className="file-preview__notice">
      <p>{text}</p>
      {onDownload ? (
        <button
          className="file-preview__download"
          disabled={isDownloading}
          onClick={() => onDownload()}
          type="button"
        >
          {isDownloading ? t("files.preview.downloading") : t("files.preview.download")}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Presentational file-content body — image / pdf / text / markdown / notices.
 * Extracted from FileSidebar's FilePreviewPanel so the live preview and the
 * demo player (which feeds embedded bytes) render identically. Callers own
 * blob-URL lifecycle and byte loading; this component only renders.
 */
export function FilePreviewView({
  name,
  source,
  renderMarkdown,
  workspaceDocument,
  error,
  t,
  onDownload,
  isDownloading,
  onRetry,
}: FilePreviewViewProps) {
  if (source.kind === "loading") {
    return (
      <PreviewWait document label={t("files.preview.loadingFile", { name: source.fileName })} />
    );
  }
  if (source.kind === "tooLarge") {
    return (
      <NoticeWithDownload
        text={t("files.preview.tooLarge")}
        onDownload={onDownload}
        isDownloading={isDownloading}
        t={t}
      />
    );
  }
  if (source.kind === "missing") {
    return (
      <div className="file-preview__notice">
        <p>{t("files.preview.missing")}</p>
        {onRetry ? (
          <button className="file-preview__download" onClick={onRetry} type="button">
            {t("files.preview.retry")}
          </button>
        ) : null}
      </div>
    );
  }
  if (source.kind === "unreadable") {
    const isNotFound = source.detail?.includes("404") || source.detail?.toLowerCase().includes("not found");
    const isAccessDenied = source.detail?.includes("403") || source.detail?.toLowerCase().includes("forbidden");
    let message = t("files.preview.unreadable");
    if (isNotFound) {
      message = t("files.preview.fileNotFound");
    } else if (isAccessDenied) {
      message = t("files.preview.accessDenied");
    }
    return (
      <div className="file-preview__notice">
        <p>
          {message}
          {source.detail && !isNotFound && !isAccessDenied ? (
            <small className="file-preview__notice-detail"> · {source.detail}</small>
          ) : null}
        </p>
        {onRetry ? (
          <button className="file-preview__download" onClick={onRetry} type="button">
            {t("files.preview.retry")}
          </button>
        ) : null}
      </div>
    );
  }
  if (source.kind === "image") {
    return (
      <div className="file-preview__media">
        {error ? (
          <div className="file-preview__notice">
            <p>{t("files.preview.imageLoadError")}</p>
            {onRetry ? (
              <button className="file-preview__download" onClick={onRetry} type="button">
                {t("files.preview.retry")}
              </button>
            ) : null}
          </div>
        ) : source.blobUrl ? (
          <PreviewImage key={source.blobUrl} src={source.blobUrl} name={name} t={t} onRetry={onRetry} />
        ) : (
          <PreviewWait label={t("files.preview.loadingImage")} />
        )}
      </div>
    );
  }
  if (source.kind === "pdf") {
    return (
      <div className="file-preview__media">
        {error ? (
          <div className="file-preview__notice">
            <p>{t("files.preview.pdfLoadError")}</p>
            {onRetry ? (
              <button className="file-preview__download" onClick={onRetry} type="button">
                {t("files.preview.retry")}
              </button>
            ) : null}
          </div>
        ) : source.blobUrl ? (
          <iframe src={source.blobUrl} title={name} />
        ) : (
          <PreviewWait document label={t("files.preview.loadingPdf")} />
        )}
      </div>
    );
  }
  if (source.kind === "download") {
    return (
      <NoticeWithDownload
        text={t("files.preview.notPreviewable")}
        onDownload={onDownload}
        isDownloading={isDownloading}
        t={t}
      />
    );
  }
  // text
  if (renderMarkdown && isMarkdown(name)) {
    return (
      <div className="file-preview__markdown">
        <MarkdownMessage content={source.text} workspaceDocument={workspaceDocument} />
      </div>
    );
  }
  // Syntax-highlight code/text by rendering it as a fenced code block through
  // the markdown pipeline (reuses rehype-highlight + the chat code theme; no
  // extra bundle weight). Falls back to plain text for unknown or huge files.
  const lang = codeLanguage(name);
  if (lang !== "plaintext" && source.text.length <= MAX_HIGHLIGHT_BYTES) {
    const fence = fenceFor(source.text);
    return (
      <div className="file-preview__markdown file-preview__code">
        <MarkdownMessage content={`${fence}${lang}\n${source.text}\n${fence}`} />
      </div>
    );
  }
  return (
    <pre className="file-preview__content">
      <code>{source.text}</code>
    </pre>
  );
}
