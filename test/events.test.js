const test = require('node:test');
const assert = require('node:assert');
const { nextEvents } = require('../src/core/events');

test('busy→idle 触发 done', () => {
  assert.deepStrictEqual(nextEvents('busy', 'idle'), { done: true, error: false, permission: false });
});

test('busy→shell 触发 done（shell 与 idle 同为完成态——CC 完成一轮可能写 shell）', () => {
  assert.strictEqual(nextEvents('busy', 'shell').done, true);
});

test('shell→shell 不触发 done（稳态）', () => {
  assert.strictEqual(nextEvents('shell', 'shell').done, false);
});

test('idle→idle 不触发 done（稳态）', () => {
  assert.deepStrictEqual(nextEvents('idle', 'idle'), { done: false, error: false, permission: false });
});

test('busy→waiting 触发 permission，不触发 done（权限 ≠ 完成）', () => {
  const e = nextEvents('busy', 'waiting');
  assert.strictEqual(e.permission, true);
  assert.strictEqual(e.done, false);
});

test('任意→error 首次进入触发 error', () => {
  assert.strictEqual(nextEvents('busy', 'error').error, true);
  assert.strictEqual(nextEvents('idle', 'error').error, true);
});

test('error→error 不重复触发 error（防重复播音轰炸）', () => {
  const e = nextEvents('error', 'error');
  assert.strictEqual(e.error, false);
  assert.strictEqual(e.done, false);
  assert.strictEqual(e.permission, false);
});

test('任意→waiting 首次触发 permission', () => {
  assert.strictEqual(nextEvents('idle', 'waiting').permission, true);
});

test('waiting→waiting 不重复触发 permission', () => {
  assert.strictEqual(nextEvents('waiting', 'waiting').permission, false);
});

test('prevStatus 缺省时 idle 不触发 done（启动初始）', () => {
  assert.strictEqual(nextEvents(undefined, 'idle').done, false);
});

test('busy→busy 无任何事件', () => {
  assert.deepStrictEqual(nextEvents('busy', 'busy'), { done: false, error: false, permission: false });
});
