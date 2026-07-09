// @ts-check

/**
 * 托盘闪烁状态机（纯函数）。
 * state.anyIntervening：本 tick 是否有会话处于介入态（Waiting / Waiting(permission)）。
 * state.suppressed：用户是否已手动抑制当前这轮。
 * action='stop'：用户点「停止闪烁」；缺省（'tick'）：每 tick 推进。
 *
 * 语义：本轮介入结束（anyIntervening 归 false）自动解除 suppressed → 下一次新介入恢复闪烁。
 * @param {{anyIntervening:boolean, suppressed:boolean}} state
 * @param {'stop'|'tick'} [action]
 * @returns {{anyIntervening:boolean, suppressed:boolean}}
 */
function nextBlinkState(state, action) {
  const anyIntervening = !!state.anyIntervening;
  if (action === 'stop') return { anyIntervening, suppressed: true };
  // tick：介入结束自动解除抑制（下次介入从干净态开始）
  if (!anyIntervening) return { anyIntervening, suppressed: false };
  return { anyIntervening, suppressed: state.suppressed };
}

/** 本 tick 是否应闪烁。@param {{anyIntervening:boolean, suppressed:boolean}} state */
function shouldBlink(state) {
  return !!state.anyIntervening && !state.suppressed;
}

module.exports = { nextBlinkState, shouldBlink };
