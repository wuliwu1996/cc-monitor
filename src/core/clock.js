// @ts-check
const { STATES } = require('./reduce');
const { DEFAULT_CONFIRM_MS } = require('./done-confirm');

/**
 * 卡片时钟状态机（墙钟秒表，纯函数，无副作用）。
 *
 * 语义：⏱ = 本轮「用户发问后」的累计运行时长（墙钟），CC 等用户操作时定格。
 *  - 用户发新问题（state 上升沿进入 Working）→ 归 0，开始走；
 *  - Working → 持续走；
 *  - Waiting(idle/shell) → 步间隙(<DEFAULT_CONFIRM_MS)仍走、稳定后停；
 *  - Waiting(permission) / Error → 立即停；
 *  - Stale → 归零。
 *  - 授权恢复(Waiting(permission)→Working) → 从暂停处继续，不归零；
 *  - 步间隙恢复(Waiting 未稳定→Working) → 同轮继续，不归零；
 *  - 排队消息(CC 持续 Working) → 不归零。
 *
 * 新轮 reset 靠 state 上升沿而非 transcript user entry：排队消息在 CC busy 时
 * 即被写入 transcript，按 user entry 检测会误清零；上升沿只在「真正开始处理新输入」
 * 时触发。步间隙阈值复用 done-confirm 的 DEFAULT_CONFIRM_MS，与完成通知同源滤掉
 * CC 多步任务步间的瞬时 idle 抖动。
 *
 * 调用方需为每个会话持久化返回的 clock（跨 tick 透传），每个 tick 调用一次。
 *
 * @param {{ roundStarted: boolean, startWall: number|null, accumulatedMs: number, running: boolean, idleSince: number|null, prevState: string } | null} prev
 *   上一 tick 返回的 clock（null=尚未开始/已 Stale 重置）
 * @param {{ state: string }} curr  本 tick 的 DisplayState（STATES 之一）
 * @param {number} now  当前墙钟时间戳（ms）
 * @returns {{ clock: { roundStarted: boolean, startWall: number|null, accumulatedMs: number, running: boolean, idleSince: number|null, prevState: string } | null, elapsedMs: number }}
 */
function stepClock(prev, { state }, now) {
  if (state === STATES.STALE) return { clock: null, elapsedMs: 0 };

  const p = prev;
  let running, idleSince;

  // 1. 走/停 + idleSince（稳定判定滤步间隙）
  if (state === STATES.WORKING) {
    running = true;
    idleSince = null;
  } else if (state === STATES.WAITING) {
    idleSince = (p && p.idleSince != null) ? p.idleSince : now;
    // 未开始本轮(roundStarted=false) 或 idle 持续达 CONFIRM → 停；步间隙仍走
    running = !!(p && p.roundStarted) && (now - idleSince) < DEFAULT_CONFIRM_MS;
  } else { // Waiting(permission) / Error
    running = false;
    idleSince = null;
  }

  // 2. 新轮 reset / 恢复 / 持续：决定 accumulatedMs 与 startWall
  const justEnteredWork = state === STATES.WORKING && !(p && p.prevState === STATES.WORKING);
  let roundStarted, accumulatedMs, startWall;

  if (justEnteredWork) {
    if (p && p.prevState === STATES.WAITING && p.running) {
      // 步间隙恢复 busy：保留步间隙期间的起点，连续累计（不归零、不丢段）
      accumulatedMs = p.accumulatedMs;
      roundStarted = p.roundStarted;
      startWall = p.startWall;
    } else if (p && p.prevState === STATES.WAITING_PERM) {
      // 授权恢复：累计已在授权停时并入，重新起算
      accumulatedMs = p.accumulatedMs;
      roundStarted = p.roundStarted;
      startWall = now;
    } else {
      // 新轮 reset（首次 / 稳定停的 Waiting / Error / Stale→Working）
      accumulatedMs = 0;
      roundStarted = true;
      startWall = now;
    }
  } else if (p) {
    accumulatedMs = p.accumulatedMs;
    roundStarted = p.roundStarted;
    if (running) {
      // 持续走保留起点；从暂停恢复设新起点
      startWall = p.running ? p.startWall : now;
    } else {
      // 走→停：把本段并入累计
      if (p.running) accumulatedMs += (now - p.startWall);
      startWall = null;
    }
  } else {
    // 首次且非 Working（CC 启动未发问）
    accumulatedMs = 0;
    roundStarted = false;
    startWall = null;
  }

  const elapsedMs = running ? accumulatedMs + (now - startWall) : accumulatedMs;
  return { clock: { roundStarted, startWall, accumulatedMs, running, idleSince, prevState: state }, elapsedMs };
}

module.exports = { stepClock };
