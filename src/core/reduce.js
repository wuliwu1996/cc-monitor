// @ts-check
/** @enum {string} */
const STATES = {
  WORKING: 'Working',
  WAITING: 'Waiting',
  WAITING_PERM: 'Waiting(permission)',
  ERROR: 'Error',
  STALE: 'Stale',
};

/**
 * CC 完成一轮、等待用户输入时写入 session.status 的取值（实测）：
 *  - idle：一般等待输入；
 *  - shell：控制权交还终端、等待用户在终端输入下一条。
 * 二者语义都是「等待输入」（一轮已结束、时钟应停），reduce/done-confirm/events 统一据此判定。
 * 注：CC 可能随版本新增其它等待输入态，此处保守列举已观测到的两种；
 *     reduce 对未知 status 降级为 Waiting，故新增态显示上不会出错，仅完成通知需在此补认。
 */
const IDLE_STATES = new Set(['idle', 'shell']);

/**
 * 纯函数：把 session.status 折叠为显示态。
 *
 * 「完成」不再作为显示态——CC 多步任务步间隙会瞬时把 status 写成 idle，
 * 旧逻辑把每个 busy→idle 都当成一次「完成」让卡片闪烁「✓ 完成」。
 * 完成提示改由 done-confirm 稳定确认（idle 持续达 confirmMs）后发提示音承担；
 * 显示上一轮结束后直接落回 Waiting（等待输入），不再有 Done 瞬态。
 *
 * @param {{ session: import('./types').SessionInfo | null, prevStatus?: string }} input
 *   （prevStatus 为历史入参，显示判定不再依赖它，保留以兼容现有调用方）
 * @returns {{ state: import('./types').DisplayState }}
 */
function reduce({ session }) {
  if (!session || session.alive === false) {
    return { state: STATES.STALE };
  }
  const curr = session.status;
  if (curr === 'busy') return { state: STATES.WORKING };
  if (curr === 'waiting') return { state: STATES.WAITING_PERM };
  if (curr === 'error') return { state: STATES.ERROR };
  // idle / shell：等待输入（详见 IDLE_STATES）；其它未知 status 保守降级为等待输入（不崩）
  return { state: STATES.WAITING };
}

/**
 * 需介入优先级：返回值越小越靠上。
 * Waiting(permission)=0（硬阻塞，最优先）/ Waiting=1（等输入）/ 其余=2。
 * 用于卡片排序——把需要人为确认/输入的卡片提到最上。
 * @param {string} state - reduce() 产出的显示态（STATES 之一）
 * @returns {number}
 */
function liftRank(state) {
  if (state === STATES.WAITING_PERM) return 0;
  if (state === STATES.WAITING) return 1;
  return 2;
}

/**
 * 按需介入优先级稳定排序（liftRank 升序）。
 * 契约：调用方需先按 updatedAt 倒序排好入参（main.js 的 sortByUpdatedDesc），
 * 本函数依赖 Array.prototype.sort 的稳定性在各优先级组内保持该倒序。
 * 返回新数组，不修改入参。
 * @param {{ state: string }[]} items
 * @returns {{ state: string }[]}
 */
function sortByIntervention(items) {
  return (items || []).slice().sort((a, b) => liftRank(a.state) - liftRank(b.state));
}

module.exports = { reduce, STATES, IDLE_STATES, liftRank, sortByIntervention };
