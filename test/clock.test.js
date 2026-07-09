const test = require('node:test');
const assert = require('node:assert');
const { stepClock } = require('../src/core/clock');
const { STATES } = require('../src/core/reduce');
const { DEFAULT_CONFIRM_MS } = require('../src/core/done-confirm');

test('首次 Working：归零并开始走', () => {
  const r = stepClock(null, { state: STATES.WORKING }, 1000);
  assert.strictEqual(r.elapsedMs, 0);
  assert.strictEqual(r.clock.running, true);
  assert.strictEqual(r.clock.roundStarted, true);
  assert.strictEqual(r.clock.accumulatedMs, 0);
  assert.strictEqual(r.clock.startWall, 1000);
});

test('持续 Working：elapsed 随 now 增长', () => {
  let r = stepClock(null, { state: STATES.WORKING }, 1000);
  r = stepClock(r.clock, { state: STATES.WORKING }, 4000);
  assert.strictEqual(r.elapsedMs, 3000);
  assert.strictEqual(r.clock.running, true);
});

test('步间隙 Working→Waiting(<CONFIRM)：仍走，不定格', () => {
  let r = stepClock(null, { state: STATES.WORKING }, 1000);
  r = stepClock(r.clock, { state: STATES.WAITING }, 1200); // 200ms < 1500
  assert.strictEqual(r.clock.running, true);
  assert.strictEqual(r.elapsedMs, 200);
});

test('步间隙恢复 Working：保留步间隙段，连续累计不倒退', () => {
  let r = stepClock(null, { state: STATES.WORKING }, 1000);
  r = stepClock(r.clock, { state: STATES.WAITING }, 1200);  // 步间隙（200ms，仍走）
  assert.strictEqual(r.elapsedMs, 200);
  r = stepClock(r.clock, { state: STATES.WORKING }, 1500);  // 步间隙恢复
  assert.strictEqual(r.elapsedMs, 500);                      // 连续累计，不倒退到 0
  r = stepClock(r.clock, { state: STATES.WORKING }, 2000);  // 继续走
  assert.strictEqual(r.elapsedMs, 1000);
});

test('稳定判定阈值边界：idle 1499ms 仍走、1500ms 停', () => {
  let r = stepClock(null, { state: STATES.WORKING }, 0);
  r = stepClock(r.clock, { state: STATES.WAITING }, 1000);  // idleSince=1000
  r = stepClock(r.clock, { state: STATES.WAITING }, 2499);  // 1499 < 1500 → 走
  assert.strictEqual(r.clock.running, true);
  r = stepClock(r.clock, { state: STATES.WAITING }, 2500);  // 1500 < 1500 = false → 停
  assert.strictEqual(r.clock.running, false);
});

test('Waiting 持续达 CONFIRM：定格', () => {
  let r = stepClock(null, { state: STATES.WORKING }, 1000);
  r = stepClock(r.clock, { state: STATES.WAITING }, 1200); // 步间隙
  r = stepClock(r.clock, { state: STATES.WAITING }, 2701); // 1501 >= 1500 → 停
  assert.strictEqual(r.clock.running, false);
  assert.strictEqual(r.elapsedMs, 1701); // 走→停并入：2701-1000
});

test('稳定停后新轮 Waiting→Working：归零', () => {
  let r = stepClock(null, { state: STATES.WORKING }, 1000);
  r = stepClock(r.clock, { state: STATES.WAITING }, 1200);  // 进入 idle（步间隙）
  r = stepClock(r.clock, { state: STATES.WAITING }, 2701);  // 1501 >= 1500 → 稳定停
  assert.strictEqual(r.clock.running, false);
  r = stepClock(r.clock, { state: STATES.WORKING }, 3000);  // 新轮
  assert.strictEqual(r.elapsedMs, 0);
  assert.strictEqual(r.clock.accumulatedMs, 0);
  assert.strictEqual(r.clock.roundStarted, true);
});

test('授权 Working→Waiting(permission)→Working：从暂停处继续，不归零', () => {
  let r = stepClock(null, { state: STATES.WORKING }, 1000);
  r = stepClock(r.clock, { state: STATES.WORKING }, 4000); // 走 3000
  r = stepClock(r.clock, { state: STATES.WAITING_PERM }, 5000); // 授权停
  assert.strictEqual(r.clock.running, false);
  assert.strictEqual(r.elapsedMs, 4000); // 定格 5000-1000
  r = stepClock(r.clock, { state: STATES.WORKING }, 7000); // 授权恢复
  assert.strictEqual(r.clock.running, true);
  assert.strictEqual(r.elapsedMs, 4000); // 从 4000 继续
  r = stepClock(r.clock, { state: STATES.WORKING }, 8000); // 继续走
  assert.strictEqual(r.elapsedMs, 5000); // 4000 + (8000-7000)
});

test('排队：CC 持续 Working（state 不变）不归零', () => {
  let r = stepClock(null, { state: STATES.WORKING }, 1000);
  r = stepClock(r.clock, { state: STATES.WORKING }, 4000); // 走 3000
  r = stepClock(r.clock, { state: STATES.WORKING }, 5000); // 排队消息发送，仍 busy
  assert.strictEqual(r.elapsedMs, 4000); // 不归零，继续累计
});

test('Stale：归零', () => {
  let r = stepClock(null, { state: STATES.WORKING }, 1000);
  r = stepClock(r.clock, { state: STATES.STALE }, 5000);
  assert.strictEqual(r.clock, null);
  assert.strictEqual(r.elapsedMs, 0);
});

test('Error：定格', () => {
  let r = stepClock(null, { state: STATES.WORKING }, 1000);
  r = stepClock(r.clock, { state: STATES.WORKING }, 4000); // 走 3000
  r = stepClock(r.clock, { state: STATES.ERROR }, 5000); // 出错
  assert.strictEqual(r.clock.running, false);
  assert.strictEqual(r.elapsedMs, 4000); // 定格
});

test('Error→Working：归零开始新轮', () => {
  let r = stepClock(null, { state: STATES.WORKING }, 1000);
  r = stepClock(r.clock, { state: STATES.WORKING }, 4000);  // 走 3000
  r = stepClock(r.clock, { state: STATES.ERROR }, 5000);     // 出错定格
  r = stepClock(r.clock, { state: STATES.WORKING }, 6000);   // 出错后恢复 → 新轮
  assert.strictEqual(r.elapsedMs, 0);
  assert.strictEqual(r.clock.roundStarted, true);
});

test('首次 Waiting（CC 启动未发问）：不走，elapsed=0', () => {
  const r = stepClock(null, { state: STATES.WAITING }, 1000);
  assert.strictEqual(r.clock.running, false);
  assert.strictEqual(r.clock.roundStarted, false);
  assert.strictEqual(r.elapsedMs, 0);
});

test('首次 Waiting→Working：归零开始走（roundStarted 翻 true）', () => {
  let r = stepClock(null, { state: STATES.WAITING }, 1000); // 未发问
  r = stepClock(r.clock, { state: STATES.WORKING }, 2000); // 用户发问
  assert.strictEqual(r.elapsedMs, 0);
  assert.strictEqual(r.clock.running, true);
  assert.strictEqual(r.clock.roundStarted, true);
});
