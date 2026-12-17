/**
 * 发送回执跟踪：页面内存记录未确认送达的消息，防止超时后重复执行。
 *
 * - 仅在会话内隔离（跨会话不复用）
 * - 不写日志、不持久化用户内容
 * - 检测到 SSE/历史已含该 UUID 则承认送达并清理
 * - 删除会话、发送成功后清理
 */

export interface PendingDelivery {
  /** 稳定 UUID，对应后端幂等键 */
  uuid: string;
  /** ISO 时间戳 */
  timestamp: string;
  /** 用户原始输入（用于比对是否修改） */
  content: string;
  /** 记录时刻（用于有界老化） */
  recordedAt: number;
  /** SSE 已确认送达 */
  delivered?: boolean;
}

/** 页面内存记录，以会话 ID 隔离（有界 Map 防止泄漏，最多 100 条） */
const pendingBySession = new Map<string, PendingDelivery>();
const MAX_PENDING_ENTRIES = 100;

/** 记录一次发送但未收到明确回执（超时/中断） */
export function recordPending(sessionId: string, delivery: PendingDelivery): void {
  pendingBySession.set(sessionId, delivery);
  // 有界清理：超过上限时删除最老的记录
  if (pendingBySession.size > MAX_PENDING_ENTRIES) {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;
    for (const [key, val] of pendingBySession.entries()) {
      if (val.recordedAt < oldestTime) {
        oldestTime = val.recordedAt;
        oldestKey = key;
      }
    }
    if (oldestKey) pendingBySession.delete(oldestKey);
  }
}

/** 检查该会话是否有未确认的发送记录 */
export function getPending(sessionId: string): PendingDelivery | undefined {
  return pendingBySession.get(sessionId);
}

/** 检查内容是否与未确认记录完全一致（未修改） */
export function matchesPending(sessionId: string, content: string): boolean {
  const pending = pendingBySession.get(sessionId);
  return pending !== undefined && pending.content === content;
}

/** 承认该 UUID 已送达（SSE/历史已出现），标记 delivered 但保留记录 */
export function acknowledgePending(sessionId: string, uuid: string): boolean {
  const pending = pendingBySession.get(sessionId);
  if (pending && pending.uuid === uuid && !pending.delivered) {
    pending.delivered = true;
    return true; // 首次确认
  }
  return false; // 已确认或不存在
}

/**
 * 检查该会话是否应清理失败回填的草稿和错误：
 * 仅当草稿内容与原始发送完全一致、无新附件且已确认送达时返回 true。
 */
export function shouldClearRecoveryDraft(
  sessionId: string,
  currentDraft: string,
  hasAttachments: boolean,
): boolean {
  const pending = pendingBySession.get(sessionId);
  if (!pending || !pending.delivered) return false;
  // 草稿内容必须与原始发送完全一致（未修改）且无新附件
  return pending.content === currentDraft && !hasAttachments;
}

/**
 * 清理已确认送达的会话的失败回填草稿、附件和回执记录。
 * 避免在 React updater 内部调用外部副作用。
 */
export function clearRecoveryDraftIfAcknowledged(
  sessionId: string,
  draftContent: string,
  hasAttachments: boolean,
): boolean {
  if (shouldClearRecoveryDraft(sessionId, draftContent, hasAttachments)) {
    clearPending(sessionId);
    return true;
  }
  return false;
}

/** 清理会话的未确认记录（删除会话、明确发送成功） */
export function clearPending(sessionId: string): void {
  pendingBySession.delete(sessionId);
}

/** 清理所有记录（页面卸载） */
export function clearAllPending(): void {
  pendingBySession.clear();
}
