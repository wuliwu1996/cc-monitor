// @ts-check
const { IDLE_STATES } = require('./reduce');

/**
 * done 通知的「等待输入稳定确认」窗口（ms）。
 * busy→等待输入后，status 需持续等待输入达此时长才确认为真完成、发通知。
 * 过滤 CC 多步任务中步与步之间的瞬时 idle/shell 抖动——否则每个瞬时等待输入都被当成一次「完成」，
 * 未完成（busy）的卡片会一直弹「Claude Code 完成」通知。
 */
const DEFAULT_CONFIRM_MS = 1500;

/**
 * done 通知确认状态机（纯函数，无副作用）。
 *
 * 背景：CC 在多步任务的步间隙会瞬时把 status 写成等待输入态（idle/shell）再写回 busy，
 * ccmon 若把每个瞬时等待输入都当成一次「完成」，活跃（busy）会话就会反复弹「Claude Code 完成」通知。
 *
 * 本函数改为「等待输入稳定确认」：
 *  - busy→等待输入（idle/shell）：进入 pending，开始计时；
 *  - 离开等待输入（重新 busy / waiting / error / 未知）：立即取消 pending（判定为抖动中间态或非完成）；
 *  - 等待输入持续达 confirmMs：确认为一次真完成。
 *  - idle↔shell 之间切换（同为等待输入态）不中断计时，prev≠busy 故不重置 pendingAt。
 *
 * 调用方需为每个会话持久化返回的 pendingAt（跨 tick 透传），每个 tick 调用一次。
 *
 * @param {string | null | undefined} prevStatus  上一 tick 的 status
 * @param {string} currStatus                      本 tick 的 status
 * @param {number | null} prevPendingAt            上 tick 返回的 pendingAt（null=无 pending）
 * @param {number} now                             当前时间戳（ms）
 * @param {number} [confirmMs]                     等待输入需持续的毫秒数，默认 DEFAULT_CONFIRM_MS
 * @returns {{ confirmed: boolean, pendingAt: number | null }}
 *   confirmed=true 表示一次真完成、应发通知；pendingAt 为下一 tick 要透传的值（确认后置 null）
 */
function stepDoneConfirm(prevStatus, currStatus, prevPendingAt, now, confirmMs = DEFAULT_CONFIRM_MS) {
  let pendingAt = prevPendingAt;
  if (IDLE_STATES.has(currStatus)) {
    // 仅 busy→等待输入（重新）启动计时；idle↔shell 切换（同属等待输入）保持原 pendingAt 继续累计
    if (prevStatus === 'busy') pendingAt = now;
  } else {
    // 离开等待输入（busy/waiting/error/未知）：取消 pending（抖动中间态或非完成）
    pendingAt = null;
  }
  const confirmed = pendingAt != null
    && IDLE_STATES.has(currStatus)
    && (now - pendingAt) >= confirmMs;
  return { confirmed, pendingAt: confirmed ? null : pendingAt };
}

module.exports = { stepDoneConfirm, DEFAULT_CONFIRM_MS };
