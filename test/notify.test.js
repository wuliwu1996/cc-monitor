const test = require('node:test');
const assert = require('node:assert');
const { decideNotify, inQuietHours } = require('../src/core/notify');

const CFG = { soundOnDone: true, soundOnError: true, quietHours: '22:00-08:00' };

test('done 在白天 → 播音', () => {
  assert.strictEqual(decideNotify('done', CFG, new Date('2026-07-06T10:00:00').valueOf()), true);
});
test('error → 播音', () => {
  assert.strictEqual(decideNotify('error', CFG, new Date('2026-07-06T10:00:00').valueOf()), true);
});
test('done 开关关闭 → 不播音', () => {
  assert.strictEqual(decideNotify('done', { ...CFG, soundOnDone: false }, new Date('2026-07-06T10:00:00').valueOf()), false);
});
test('decideNotify 在 quietHours 内 → 不播音', () => {
  assert.strictEqual(decideNotify('done', CFG, new Date('2026-07-06T23:00:00').valueOf()), false);
});
test('quietHours 23:00 在 22:00-08:00 内 → 静音', () => {
  assert.strictEqual(inQuietHours('22:00-08:00', new Date('2026-07-06T23:00:00').valueOf()), true);
  assert.strictEqual(inQuietHours('22:00-08:00', new Date('2026-07-06T03:00:00').valueOf()), true);
});
test('quietHours 10:00 不在 22:00-08:00 内', () => {
  assert.strictEqual(inQuietHours('22:00-08:00', new Date('2026-07-06T10:00:00').valueOf()), false);
});
test('quietHours 为空字符串 → 永不静音', () => {
  assert.strictEqual(inQuietHours('', new Date('2026-07-06T23:00:00').valueOf()), false);
});
test('白天段 quietHours(09:00-12:00) 跨非午夜', () => {
  assert.strictEqual(inQuietHours('09:00-12:00', new Date('2026-07-06T10:00:00').valueOf()), true);
  assert.strictEqual(inQuietHours('09:00-12:00', new Date('2026-07-06T13:00:00').valueOf()), false);
});
