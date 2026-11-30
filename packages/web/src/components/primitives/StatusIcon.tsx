import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  CircleHelp,
  Loader2,
} from "lucide-react";

export type StatusIconKind =
  | "available"
  | "healthy"
  | "ready"
  | "done"
  | "completed"
  | "enabled"
  | "unknown"
  | "untested"
  | "degraded"
  | "warning"
  | "unavailable"
  | "failed"
  | "error"
  | "incompatible"
  | "not-installed"
  | "disabled"
  | "runtime-failed"
  | "running"
  | "downloading"
  | "queued"
  | "pending"
  | "stopped"
  | "idle";

/**
 * One glyph per state, shared by settings, resources, datasets and process
 * details. Shape and adjacent text always agree; colour comes from the
 * surrounding existing status class, never from a new palette.
 */
export function StatusIcon({
  status,
  size = 16,
  className,
}: {
  status: StatusIconKind;
  size?: 16 | 20 | 32;
  className?: string;
}) {
  const running = status === "running" || status === "downloading" || status === "queued";
  const Icon =
    status === "available" || status === "healthy" || status === "ready" ||
    status === "done" || status === "completed" || status === "enabled"
      ? CheckCircle2
      : status === "unknown" || status === "untested" || status === "pending"
        ? CircleHelp
        : status === "degraded" || status === "warning"
          ? AlertTriangle
          : status === "unavailable" || status === "failed" || status === "error" ||
              status === "incompatible" || status === "runtime-failed"
            ? AlertCircle
            : running
              ? Loader2
              : CircleDot;
  return (
    <Icon
      aria-hidden="true"
      className={[running ? "spin" : "", "status-icon", className ?? ""].filter(Boolean).join(" ")}
      size={size}
    />
  );
}
