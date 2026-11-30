import { useEffect, useRef, useState } from "react";
import {
  PREVIEW_RPC_VERSION,
  isPreviewPluginMessage,
  type PreviewHostToPluginMessage,
} from "@brainpilot/plugin-sdk/preview";
import { useT } from "../../i18n/useT";
import { api } from "../../utils/api";
import type { EnabledPreviewer } from "./previewerRegistry";

const MAX_RANGE_BYTES = 8 * 1024 * 1024;
const MAX_WHOLE_FILE_BYTES = 50 * 1024 * 1024;

type PreviewFailure = {
  key: string;
  vars?: Record<string, string | number>;
  /** Raw provider/plugin detail, shown only as a tooltip. */
  detail?: string;
};

class PreviewCopyError extends Error {
  constructor(readonly failure: PreviewFailure) {
    super(failure.detail ?? failure.key);
  }
}

export function PluginPreviewHost({ previewer, sandboxId, path, name, size, onRendered }: {
  previewer: EnabledPreviewer;
  sandboxId: string;
  path: string;
  name: string;
  size: number;
  onRendered?: () => void;
}) {
  const t = useT();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const tokenRef = useRef(crypto.randomUUID());
  const onRenderedRef = useRef(onRendered);
  onRenderedRef.current = onRendered;
  const [statusKey, setStatusKey] = useState<string | null>("files.preview.pluginLoading");
  const [failure, setFailure] = useState<PreviewFailure | null>(null);
  const [height, setHeight] = useState(480);

  useEffect(() => {
    let cancelled = false;
    let delivered = false;
    const handles = new Map<string, string>([["primary", path]]);
    const send = (message: PreviewHostToPluginMessage, transfer: Transferable[] = []) => {
      iframeRef.current?.contentWindow?.postMessage(message, "*", transfer);
    };
    const fail = (cause: unknown) => {
      if (cancelled) return;
      setFailure(cause instanceof PreviewCopyError
        ? cause.failure
        : { key: "files.preview.pluginFailed", detail: cause instanceof Error ? cause.message : String(cause) });
    };
    const timeout = window.setTimeout(() => {
      if (!delivered && !cancelled) setFailure({ key: "files.preview.pluginTimeout" });
    }, 10_000);

    const openRangePreview = async () => {
      const rule = typeof previewer.previewer.match?.dataset === "object"
        ? previewer.previewer.match.dataset
        : undefined;
      let candidates = [{ path, handle: "primary", name }];
      if (rule?.kind === "stem-siblings") {
        const selectedSuffix = rule.companions.find((suffix) => path.toLowerCase().endsWith(suffix.toLowerCase()));
        if (selectedSuffix) {
          const stem = path.slice(0, -selectedSuffix.length);
          candidates = rule.companions.map((suffix, index) => {
            const candidatePath = `${stem}${suffix}`;
            return { path: candidatePath, handle: candidatePath === path ? "primary" : `companion:${index}`, name: candidatePath.split("/").pop()! };
          });
        }
      }
      const resolved = await Promise.all(candidates.map(async (candidate) => ({
        candidate,
        info: await api.sandbox.readRawFileRange(sandboxId, candidate.path, 0, 1)
          .catch((cause) => candidate.handle === "primary" ? Promise.reject(cause) : null),
      })));
      const missingRequired = (rule?.required ?? []).find((suffix) =>
        resolved.some(({ candidate, info }) => candidate.path.toLowerCase().endsWith(suffix.toLowerCase()) && info === null),
      );
      if (missingRequired) {
        throw new PreviewCopyError({
          key: "files.preview.pluginMissingMember",
          vars: { member: missingRequired },
        });
      }
      const members = resolved.filter((item) => item.info !== null).map(({ candidate, info }) => {
        handles.set(candidate.handle, candidate.path);
        return { name: candidate.name, size: info!.totalSize, handle: candidate.handle };
      });
      const primary = members.find((member) => member.handle === "primary");
      if (!primary) throw new PreviewCopyError({ key: "files.preview.pluginUnavailable" });
      const buffer = new ArrayBuffer(0);
      const message: PreviewHostToPluginMessage = {
        type: "preview/open",
        rpcVersion: PREVIEW_RPC_VERSION,
        token: tokenRef.current,
        requestId: crypto.randomUUID(),
        file: { name, size: primary.size, handle: "primary" },
        buffer,
        ...(rule ? { dataset: { kind: rule.kind, primaryHandle: "primary", members } } : {}),
      };
      send(message, [buffer]);
    };

    const openWholePreview = async () => {
      if (size > MAX_WHOLE_FILE_BYTES) throw new PreviewCopyError({ key: "files.preview.pluginTooLarge" });
      const blob = await api.sandbox.readRawFile(sandboxId, path);
      const buffer = await blob.arrayBuffer();
      const message: PreviewHostToPluginMessage = {
        type: "preview/open",
        rpcVersion: PREVIEW_RPC_VERSION,
        token: tokenRef.current,
        requestId: crypto.randomUUID(),
        file: { name, size: buffer.byteLength, mime: blob.type || undefined, handle: "primary" },
        buffer,
      };
      send(message, [buffer]);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow || !isPreviewPluginMessage(event.data) || event.data.token !== tokenRef.current) return;
      const message = event.data;
      if (message.type === "preview/read-range") {
        const sourcePath = handles.get(message.handle);
        if (!sourcePath) {
          send({ type: "preview/range-error", rpcVersion: PREVIEW_RPC_VERSION, token: tokenRef.current, requestId: message.requestId, handle: message.handle, message: "Unknown preview file handle." });
          return;
        }
        const length = Math.min(message.length, MAX_RANGE_BYTES);
        void api.sandbox.readRawFileRange(sandboxId, sourcePath, message.offset, length)
          .then(async ({ blob, offset, totalSize }) => {
            if (cancelled) return;
            const buffer = await blob.arrayBuffer();
            send({ type: "preview/range-result", rpcVersion: PREVIEW_RPC_VERSION, token: tokenRef.current, requestId: message.requestId, handle: message.handle, offset, totalSize, buffer }, [buffer]);
          })
          .catch((cause) => {
            if (!cancelled) send({ type: "preview/range-error", rpcVersion: PREVIEW_RPC_VERSION, token: tokenRef.current, requestId: message.requestId, handle: message.handle, message: cause instanceof Error ? cause.message : String(cause) });
          });
        return;
      }
      if (message.type === "preview/error") {
        setFailure({ key: "files.preview.pluginFailed", detail: message.message });
      }
      if (message.type === "preview/rendered") {
        setStatusKey(null);
        onRenderedRef.current?.();
      }
      if (message.type === "preview/resize") setHeight(Math.max(240, Math.min(1600, message.height)));
      if (message.type !== "preview/ready" || delivered) return;
      delivered = true;
      setStatusKey("files.preview.pluginReading");
      void (previewer.previewer.delivery === "range" ? openRangePreview() : openWholePreview()).catch(fail);
    };

    window.addEventListener("message", onMessage);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      window.removeEventListener("message", onMessage);
      send({ type: "preview/dispose", rpcVersion: PREVIEW_RPC_VERSION, token: tokenRef.current });
    };
  }, [name, path, previewer.pluginId, previewer.pluginVersion, previewer.previewer, sandboxId, size]);

  const src = `${api.plugins.previewAssetUrl(previewer.pluginId, previewer.pluginVersion, previewer.previewer.entry)}#${encodeURIComponent(tokenRef.current)}`;
  const initialize = () => {
    const message: PreviewHostToPluginMessage = {
      type: "preview/initialize",
      rpcVersion: PREVIEW_RPC_VERSION,
      token: tokenRef.current,
      theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
    };
    iframeRef.current?.contentWindow?.postMessage(message, "*");
  };

  return (
    <div className="plugin-preview-host">
      {failure ? (
        <p className="file-preview__notice" title={failure.detail}>{t(failure.key, failure.vars)}</p>
      ) : null}
      {!failure && statusKey ? <p className="file-preview__notice">{t(statusKey)}</p> : null}
      <iframe
        ref={iframeRef}
        sandbox="allow-scripts"
        src={src}
        onLoad={initialize}
        style={{ minHeight: height }}
        title={`${previewer.displayName}: ${name}`}
      />
    </div>
  );
}
