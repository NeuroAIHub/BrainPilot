import "./loadingShape.css";

type Shape = "conversation" | "search" | "resources" | "files" | "history" | "document" | "image";

/** Decorative counterpart to a real request's status, never a fake list of items. */
export function LoadingShape({kind}: {kind: Shape}) {
  const rows = kind === "image" ? 1 : kind === "history" ? 2 : kind === "document" ? 6 : 3;
  return <span className="bp-loading-shape" data-kind={kind} aria-hidden="true">
    {Array.from({length:rows},(_,i) => <span key={i} />)}
  </span>;
}
