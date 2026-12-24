import type { LucideIcon } from "lucide-react";
import {
  AlertCircle,
  CircleHelp,
  Clock,
  Loader2,
  PencilLine,
  RotateCcw,
  Undo2,
} from "lucide-react";

type AdjustmentStatus =
  | "posting"
  | "waiting"
  | "unknown"
  | "rejected"
  | "changed"
  | "conflict";

export interface AdjustmentControlsProps {
  en: boolean;
  visible: boolean;
  ready: boolean;
  status: AdjustmentStatus | null;
  text: string;
  retryable: boolean;
  submit: () => void;
  retry: () => void;
  restore?: () => void;
  check?: () => void;
  dismiss?: () => void;
  checked?: boolean;
}

const STATUS_META: Record<
  AdjustmentStatus,
  { en: string; zh: string; Icon: LucideIcon }
> = {
  posting: {
    en: "Sending adjustment…",
    zh: "正在发送调整…",
    Icon: Loader2,
  },
  waiting: {
    en: "Received. Waiting for this step to finish.",
    zh: "已收到，等当前步骤结束",
    Icon: Clock,
  },
  unknown: {
    en: "Delivery unconfirmed",
    zh: "送达待确认",
    Icon: CircleHelp,
  },
  rejected: {
    en: "Adjustment rejected",
    zh: "未能提交调整",
    Icon: AlertCircle,
  },
  changed: {
    en: "Task changed. Adjustment declined.",
    zh: "任务已变化，未接收调整",
    Icon: PencilLine,
  },
  conflict: {
    en: "Message ID conflict",
    zh: "消息编号冲突，未接收调整",
    Icon: AlertCircle,
  },
};

const truncateStyle: React.CSSProperties = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const iconButtonStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  whiteSpace: "nowrap",
  flexShrink: 0,
};

export function AdjustmentControls({
  en,
  visible,
  ready,
  status,
  text,
  retryable,
  submit,
  retry,
  restore,
  check,
  dismiss,
  checked,
}: AdjustmentControlsProps) {
  if (status === null) {
    if (!visible) return null;

    const label = en ? "Adjust current task" : "调整当前任务";

    return (
      <div
        className="composer-queue composer-queue--action"
        role="group"
        aria-label={en ? "Send during a task" : "运行中发送"}
      >
        <button
          type="button"
          className="agent-running-toast__wrap-up"
          onClick={submit}
          disabled={!ready}
          aria-label={label}
          title={en ? "Send to the lead assistant before the next step" : "在下一步前交给主助手"}
          style={iconButtonStyle}
        >
          <PencilLine size={14} aria-hidden="true" />
          <span>{label}</span>
        </button>
        <span
          className="composer-queue__item"
          style={{ ...truncateStyle, fontSize: "0.75rem" }}
        >
          {en ? "Enter queues a follow-up" : "按回车排队追问"}
        </span>
      </div>
    );
  }

  const { Icon } = STATUS_META[status];
  const receipt = en ? STATUS_META[status].en : STATUS_META[status].zh;
  const excerpt = text.trim();
  const canRetry = status === "rejected" && retryable;
  const canRestore =
    status === "rejected" ||
    status === "changed" ||
    status === "conflict" ||
    status === "unknown";

  const retryLabel = en ? "Retry adjustment" : "重试调整";
  const restoreLabel = en ? "Use as new draft" : "取回为新草稿";

  return (
    <div
      className="composer-queue"
      role="group"
      aria-label={en ? "Adjustment status" : "调整状态"}
    >
      <span
        className="composer-queue__item"
        role="status"
        aria-live="polite"
        style={{
          minWidth: 0,
          maxWidth: "100%",
          display: "inline-flex",
          alignItems: "center",
          gap: 4,
        }}
      >
        <Icon
          size={14}
          aria-hidden="true"
          className={status === "posting" ? "animate-spin" : undefined}
          style={{ flexShrink: 0 }}
        />
        <span style={truncateStyle}>{receipt}</span>
      </span>

      {excerpt ? (
        <span
          className="composer-queue__item"
          title={text}
          style={{ ...truncateStyle, flex: "1 1 60px" }}
        >
          {excerpt}
        </span>
      ) : null}

      {canRetry ? (
        <button
          type="button"
          className="agent-running-toast__wrap-up"
          onClick={retry}
          aria-label={retryLabel}
          title={retryLabel}
          style={iconButtonStyle}
        >
          <RotateCcw size={14} aria-hidden="true" />
          <span>{en ? "Retry" : "重试"}</span>
        </button>
      ) : null}

      {status === "unknown" && check ? (
        <button className="agent-running-toast__wrap-up" type="button" onClick={check}>
          {en ? "Check history" : "核对记录"}
        </button>
      ) : null}
      {canRestore && restore ? (
        <button
          type="button"
          className="agent-running-toast__wrap-up"
          onClick={restore}
          aria-label={restoreLabel}
          title={restoreLabel}
          style={iconButtonStyle}
        >
          <Undo2 size={14} aria-hidden="true" />
          <span>{restoreLabel}</span>
        </button>
      ) : null}
      {canRestore && dismiss && (
        <button className="agent-running-toast__wrap-up" type="button" onClick={dismiss}>
          {en ? "Dismiss" : "移除提示"}
        </button>
      )}
      {canRestore && checked && status === "unknown" && (
        <span role="status" className="composer-queue__hint">
          {en ? "No receipt yet. Sending again may duplicate your request." : "仍未查到回执，再次发送可能重复。"}
        </span>
      )}
      {canRestore && restore && (
        <span className="composer-queue__hint">
          {en ? "Enter sends a new message." : "取回后，按回车会作为新消息发送。"}
        </span>
      )}
    </div>
  );
}
