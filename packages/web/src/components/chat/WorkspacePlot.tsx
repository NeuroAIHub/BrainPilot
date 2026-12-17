import { memo, useEffect, useState, type KeyboardEvent, type MouseEvent } from "react";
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

  // One request per (session, path). `disposed` guards against a late result
  // for A landing after the row switched to B, and the object URL is revoked
  // on unmount and whenever the image changes.
  useEffect(() => {
    let disposed = false;
    let objectUrl: string | null = null;
    setBlobUrl(null);
    setFailed(false);

    api.sandbox.readRawFile(sessionId, path).then(
      (blob) => {
        if (disposed) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
      },
      () => {
        if (disposed) return;
        setFailed(true);
      },
    );

    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, sessionId]);

  const displayName = alt || path;
  const open = () => onOpenWorkspaceFile?.({ path });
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
  const interactive = onOpenWorkspaceFile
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
        aria-label={t("chat.workspacePlot.open", { name: displayName })}
        {...interactive}
      >
        <ImageIcon size={16} aria-hidden="true" />
        <span className="workspace-plot__label">{displayName}</span>
        <ExternalLink size={12} aria-hidden="true" />
      </span>
    );
  }

  if (!blobUrl) {
    return (
      <span className="workspace-plot workspace-plot--loading">
        <ImageIcon size={16} aria-hidden="true" />
        <span className="workspace-plot__label">{displayName}</span>
      </span>
    );
  }

  return (
    <span
      className="workspace-plot"
      aria-label={t("chat.workspacePlot.view", { name: displayName })}
      {...interactive}
    >
      <img
        src={blobUrl}
        alt={displayName}
        className="workspace-plot__image"
        onError={() => {
          if (blobUrl) URL.revokeObjectURL(blobUrl);
          setBlobUrl(null);
          setFailed(true);
        }}
      />
      <span className="workspace-plot__overlay" aria-hidden="true">
        <ExternalLink size={14} aria-hidden="true" />
      </span>
    </span>
  );
}

export const WorkspacePlot = memo(WorkspacePlotImpl);
