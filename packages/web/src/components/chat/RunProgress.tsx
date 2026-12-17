import { LoaderCircle } from "lucide-react";
import { useT } from "../../i18n/useT";
import "./runProgress.css";

interface RunProgressProps {
  /** 通知文本：重连、等待、当前操作描述等 */
  notice?: string | null;
  /** 是否正在重连 */
  reconnecting?: boolean;
}

export function RunProgress({ notice, reconnecting }: RunProgressProps) {
  const t = useT();

  // 确定显示文本
  let displayText = "";

  if (reconnecting) {
    displayText = t("chat.status.reconnecting.preserved");
  } else if (notice) {
    displayText = notice;
  }

  if (!displayText) {
    return null;
  }

  return (
    <div className="run-progress" role="status" aria-live="polite" aria-atomic="false">
      <LoaderCircle size={16} strokeWidth={1.75} className="run-progress__icon" aria-hidden="true" />
      <span className="run-progress__text">{displayText}</span>
    </div>
  );
}
