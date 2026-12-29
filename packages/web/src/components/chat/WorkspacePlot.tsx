import { LoadingShape } from "../LoadingShape";
import { memo, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { ExternalLink, Image as ImageIcon } from "lucide-react";
import { api } from "../../utils/api";
import { useT } from "../../i18n/useT";
import type { WorkspaceFileTarget } from "./workspaceFileLink";
import "./workspacePlot.css";

interface WorkspacePlotProps {
  path: string;
  alt: string;
  sessionId: string;
  onOpenWorkspaceFile?: (target: WorkspaceFileTarget) => void;
}

function WorkspacePlotImpl({ path, alt, sessionId, onOpenWorkspaceFile }: WorkspacePlotProps) {
  const t = useT();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [attempt, retry] = useState(0);
  const ownedUrl = useRef<string | null>(null);
  function release(url:string | null) {
    if (!url || ownedUrl.current !== url) return;
    ownedUrl.current = null;
    URL.revokeObjectURL(url);
  }

  // One request per (session, path). `disposed` guards against a late result
  // for A landing after the row switched to B, and the object URL is revoked
  // on unmount and whenever the image changes.
  useEffect(() => {
    let disposed = false;
    let objectUrl: string | null = null;
    setBlobUrl(null);
    setFailed(false);
    setReady(false);

    api.sandbox.readRawFile(sessionId, path).then(
      (blob) => {
        if (disposed) return;
        objectUrl = URL.createObjectURL(blob);
        ownedUrl.current = objectUrl;
        setBlobUrl(objectUrl);
      },
      () => {
        if (disposed) return;
        setFailed(true);
      },
    );

    return () => {
      disposed = true;
      release(objectUrl);
    };
  }, [path, sessionId, attempt]);

  const displayName = alt || path;
  const open = () => {
    if (onOpenWorkspaceFile) onOpenWorkspaceFile({path});
    else if (failed) retry(n => n+1);
  };
  const handleClick = (event: MouseEvent<HTMLElement>) => {
    // Keep the click from reaching a surrounding Markdown link, which would
    // open the same file twice.
    event.preventDefault();
    event.stopPropagation();
    open();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      open();
    }
  };
  const interactive = onOpenWorkspaceFile || failed
    ? {
        role: "button" as const,
        tabIndex: 0,
        onClick: handleClick,
        onKeyDown: handleKeyDown,
      }
    : {};

  if (failed) {
    return (
      <span
        className="workspace-plot workspace-plot--error"
        aria-label={t(onOpenWorkspaceFile ? "chat.workspacePlot.open" : "chat.workspacePlot.retry", { name: displayName })}
        {...interactive}
      >
        <ImageIcon size={16} aria-hidden="true" />
        <span className="workspace-plot__label">
          {t("files.preview.imageLoadError")} · {t(onOpenWorkspaceFile ? "chat.workspacePlot.open" : "chat.workspacePlot.retry", { name: displayName })}
        </span>
        {onOpenWorkspaceFile && <ExternalLink size={12} aria-hidden="true" />}
      </span>
    );
  }

  return (
    <span
      className={ready ? "workspace-plot" : "workspace-plot workspace-plot--loading"}
      aria-label={ready ? t("chat.workspacePlot.view", { name: displayName }) : undefined}
      {...(ready ? interactive : {})}
    >
      {!ready && <span className="workspace-plot__pending" role="status">
        <LoadingShape kind="image" />
        <span className="workspace-plot__label">{t("files.preview.loadingImage")}</span>
      </span>}
      {blobUrl && <img
        hidden={!ready}
        onLoad={() => setReady(true)}
        src={blobUrl}
        alt={displayName}
        className="workspace-plot__image"
        onError={() => {
          release(blobUrl);
          setBlobUrl(null);
          setReady(false);
          setFailed(true);
        }}
      />}
      {ready && onOpenWorkspaceFile && <span className="workspace-plot__overlay" aria-hidden="true">
        <ExternalLink size={14} aria-hidden="true" />
      </span>}
    </span>
  );
}

// Never reuse a decoded image across distinct files or chats, even for one paint.
export const WorkspacePlot = memo(function WorkspacePlot(props:WorkspacePlotProps) {
  return <WorkspacePlotImpl key={JSON.stringify([props.sessionId, props.path])} {...props}/>;
});
