/**
 * 队列清理决策：只在确定工作结束时清理，切换时 null 状态视为未知保留。
 */

export interface WorkState {
  active: boolean;
  atMs: number;
}

/**
 * 判断是否应清理排队提示。
 *
 * - null 状态（切换会话加载中）：保留，不清理
 * - workActive 仍活跃：保留，不清理
 * - runActive 和 workActive 都明确非活跃：清理
 */
export function shouldClearQueuedPromptsForSession(
  runActive: WorkState | null,
  workActive: WorkState | null,
): boolean {
  // 未加载状态，不能当作结束
  if (runActive === null) return false;

  // 整体工作仍活跃，不清理
  if (workActive?.active === true) return false;

  // runActive 明确非活跃，且 workActive 也非活跃（或 null），才清理
  return runActive.active === false;
}
