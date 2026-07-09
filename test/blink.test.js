const test = require('node:test');
const assert = require('node:assert');
const { nextBlinkState, shouldBlink } = require('../src/core/blink');

test('tick 介入中未抑制 → 保持未抑制且应闪烁', () => {
  const s = nextBlinkState({ anyIntervening: true, suppressed: false });
  assert.strictEqual(s.suppressed, false);
  assert.strictEqual(shouldBlink(s), true);
});

test('tick 介入中已抑制 → 保持抑制且不闪', () => {
  const s = nextBlinkState({ anyIntervening: true, suppressed: true });
  assert.strictEqual(s.suppressed, true);
  assert.strictEqual(shouldBlink(s), false);
});

test('tick 介入结束(anyIntervening=false) → 自动解除抑制', () => {
  const s = nextBlinkState({ anyIntervening: false, suppressed: true });
  assert.strictEqual(s.suppressed, false);
  assert.strictEqual(shouldBlink(s), false);
});

test('action=stop → 抑制当前轮', () => {
  const s = nextBlinkState({ anyIntervening: true, suppressed: false }, 'stop');
  assert.strictEqual(s.suppressed, true);
  assert.strictEqual(shouldBlink(s), false);
});

test('停止后介入结束再介入 → 恢复闪烁（下次照常）', () => {
  let s = { anyIntervening: true, suppressed: false };
  s = nextBlinkState(s, 'stop');                                              // 用户停止
  assert.strictEqual(shouldBlink(s), false);
  s = nextBlinkState({ anyIntervening: false, suppressed: s.suppressed });    // 本轮介入结束
  assert.strictEqual(s.suppressed, false);
  s = nextBlinkState({ anyIntervening: true, suppressed: s.suppressed });     // 下一轮新介入
  assert.strictEqual(shouldBlink(s), true);
});

test('非介入态 → 不闪', () => {
  assert.strictEqual(shouldBlink({ anyIntervening: false, suppressed: false }), false);
});
