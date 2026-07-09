// @ts-check
const { IDLE_STATES } = require('./reduce');

/**
 * 边沿事件集合。
 * @typedef {{ done: boolean, error: boolean, permission: boolean }} Events
 */

/**
 * 纯函数：根据前次/当前 status 对称地检测三类边沿事件。
 * 每类事件只在「首次进入」对应状态时触发一次，稳态保持不重复
 * （防止 Error/Waiting 态每 tick 重复播音——见 final review Critical #1）。
 *
 * - done: busy→等待输入（idle 或 shell，一轮成功完成；CC 完成一轮可能写二者之一）
 * - error: 任意非 error → error（首次进入错误）
 * - permission: 任意非 waiting → waiting（首次请求授权；注意 busy→waiting 是权限而非完成）
 *
 * 注：main.js 的 done 通知实际由 done-confirm 稳定确认后发出（过滤步间隙抖动），
 *     此处 done 边沿保留作语义完整/未来用途。
 *
 * @param {string | null | undefined} prevStatus
 * @param {string} currStatus
 * @returns {Events}
 */
function nextEvents(prevStatus, currStatus) {
  return {
    done: prevStatus === 'busy' && IDLE_STATES.has(currStatus),
    error: currStatus === 'error' && prevStatus !== 'error',
    permission: currStatus === 'waiting' && prevStatus !== 'waiting',
  };
}

module.exports = { nextEvents };
