const test = require('node:test');
const assert = require('node:assert');
const { stepDoneConfirm, DEFAULT_CONFIRM_MS } = require('../src/core/done-confirm');

const MS = 1500; // 测试统一用 1500ms 确认窗口

test('busy→idle 进入 pending，但未达 confirmMs 不确认', () => {
  const r = stepDoneConfirm('busy', 'idle', null, 1000, MS);
  assert.strictEqual(r.confirmed, false);
  assert.strictEqual(r.pendingAt, 1000); // 开始计时
});

test('持续 idle 达 confirmMs 确认为真完成', () => {
  // tick1: busy→idle 开始计时
  let r = stepDoneConfirm('busy', 'idle', null, 1000, MS);
  assert.strictEqual(r.confirmed, false);
  // tick2: idle→idle，500ms < 1500，仍未确认，pendingAt 保持
  r = stepDoneConfirm('idle', 'idle', r.pendingAt, 1500, MS);
  assert.strictEqual(r.confirmed, false);
  assert.strictEqual(r.pendingAt, 1000);
  // tick3: 1500ms 后确认
  r = stepDoneConfirm('idle', 'idle', r.pendingAt, 2500, MS);
  assert.strictEqual(r.confirmed, true);
  assert.strictEqual(r.pendingAt, null); // 确认后清 pending
});

test('pending 中重新 busy 立即取消（过滤抖动）', () => {
  let r = stepDoneConfirm('busy', 'idle', null, 1000, MS); // 进入 pending
  r = stepDoneConfirm('idle', 'busy', r.pendingAt, 1200, MS); // 抖动回 busy
  assert.strictEqual(r.confirmed, false);
  assert.strictEqual(r.pendingAt, null);
});

test('首次见到 idle（prevStatus 缺省）不进 pending', () => {
  const r = stepDoneConfirm(undefined, 'idle', null, 1000, MS);
  assert.strictEqual(r.confirmed, false);
  assert.strictEqual(r.pendingAt, null);
});

test('busy→waiting 不进 pending（权限不是完成）', () => {
  const r = stepDoneConfirm('busy', 'waiting', null, 1000, MS);
  assert.strictEqual(r.confirmed, false);
  assert.strictEqual(r.pendingAt, null);
});

test('busy→idle→waiting→idle 不误确认（pending 在离开 idle 时清除）', () => {
  let r = stepDoneConfirm('busy', 'idle', null, 1000, MS); // pending=1000
  r = stepDoneConfirm('idle', 'waiting', r.pendingAt, 1200, MS); // 离开 idle → 取消
  assert.strictEqual(r.pendingAt, null);
  r = stepDoneConfirm('waiting', 'idle', r.pendingAt, 3000, MS); // waiting→idle，prev≠busy 不重启计时
  assert.strictEqual(r.confirmed, false);
  assert.strictEqual(r.pendingAt, null);
});

test('确认后持续 idle 不重复确认', () => {
  let r = stepDoneConfirm('busy', 'idle', null, 1000, MS); // pending=1000
  r = stepDoneConfirm('idle', 'idle', r.pendingAt, 2500, MS); // 确认
  assert.strictEqual(r.confirmed, true);
  r = stepDoneConfirm('idle', 'idle', r.pendingAt, 5000, MS); // 仍 idle，但 pending 已清
  assert.strictEqual(r.confirmed, false);
  assert.strictEqual(r.pendingAt, null);
});

test('多轮任务：确认后再次 busy→idle 重新确认', () => {
  let r = stepDoneConfirm('busy', 'idle', null, 1000, MS); // pending=1000
  r = stepDoneConfirm('idle', 'idle', r.pendingAt, 2500, MS); // 第1轮确认
  assert.strictEqual(r.confirmed, true);
  r = stepDoneConfirm('idle', 'busy', r.pendingAt, 3000, MS); // 新任务开始
  r = stepDoneConfirm('busy', 'idle', r.pendingAt, 4000, MS); // 第2轮 busy→idle，重启计时
  assert.strictEqual(r.confirmed, false);
  assert.strictEqual(r.pendingAt, 4000);
  r = stepDoneConfirm('idle', 'idle', r.pendingAt, 5500, MS); // 第2轮确认
  assert.strictEqual(r.confirmed, true);
});

test('confirmMs 边界：差 1ms 不确认，刚好达确认', () => {
  let r = stepDoneConfirm('busy', 'idle', null, 1000, MS); // pending=1000
  r = stepDoneConfirm('idle', 'idle', r.pendingAt, 2499, MS); // 1499 < 1500
  assert.strictEqual(r.confirmed, false);
  r = stepDoneConfirm('idle', 'idle', 1000, 2500, MS); // 1500 >= 1500
  assert.strictEqual(r.confirmed, true);
});

test('默认 confirmMs 等于 DEFAULT_CONFIRM_MS', () => {
  assert.ok(DEFAULT_CONFIRM_MS > 0);
  let r = stepDoneConfirm('busy', 'idle', null, 0);
  r = stepDoneConfirm('idle', 'idle', r.pendingAt, DEFAULT_CONFIRM_MS);
  assert.strictEqual(r.confirmed, true);
});

// === shell：CC 完成一轮、等待终端输入时写 status=shell，与 idle 同语义 ===
// 旧逻辑只认 idle，完成写 shell 的会话（实测存在）收不到完成提示音——此处补齐。
test('busy→shell 进入 pending（与 idle 同）', () => {
  const r = stepDoneConfirm('busy', 'shell', null, 1000, MS);
  assert.strictEqual(r.confirmed, false);
  assert.strictEqual(r.pendingAt, 1000);
});

test('持续 shell 达 confirmMs 确认为真完成', () => {
  let r = stepDoneConfirm('busy', 'shell', null, 1000, MS);
  r = stepDoneConfirm('shell', 'shell', r.pendingAt, 2500, MS);
  assert.strictEqual(r.confirmed, true);
  assert.strictEqual(r.pendingAt, null);
});

test('pending 中 shell→busy 立即取消（过滤抖动）', () => {
  let r = stepDoneConfirm('busy', 'shell', null, 1000, MS);
  r = stepDoneConfirm('shell', 'busy', r.pendingAt, 1200, MS);
  assert.strictEqual(r.confirmed, false);
  assert.strictEqual(r.pendingAt, null);
});

test('busy→shell→idle 连续等待输入态保持 pending（idle↔shell 切换不中断计时）', () => {
  let r = stepDoneConfirm('busy', 'shell', null, 1000, MS); // pending=1000
  r = stepDoneConfirm('shell', 'idle', r.pendingAt, 1200, MS); // 仍在等待输入
  assert.strictEqual(r.pendingAt, 1000); // prev≠busy，计时不重置
  r = stepDoneConfirm('idle', 'idle', r.pendingAt, 2500, MS);
  assert.strictEqual(r.confirmed, true);
});
