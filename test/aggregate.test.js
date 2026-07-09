const test = require('node:test');
const assert = require('node:assert');
const { aggregateEvents } = require('../src/core/aggregate');

test('空数组 → 全 0', () => {
  assert.deepEqual(aggregateEvents([]), { done: 0, error: 0, permission: 0 });
});

test('单个 done → done=1', () => {
  assert.deepEqual(aggregateEvents([{ sid: 'a', kind: 'done' }]), { done: 1, error: 0, permission: 0 });
});

test('同 tick 3 个 done → done=3', () => {
  const r = aggregateEvents([
    { sid: 'a', kind: 'done' }, { sid: 'b', kind: 'done' }, { sid: 'c', kind: 'done' },
  ]);
  assert.equal(r.done, 3);
  assert.equal(r.error, 0);
});

test('混合 done+error+permission 各自计数', () => {
  const r = aggregateEvents([
    { sid: 'a', kind: 'done' }, { sid: 'b', kind: 'error' },
    { sid: 'c', kind: 'permission' }, { sid: 'd', kind: 'done' },
  ]);
  assert.deepEqual(r, { done: 2, error: 1, permission: 1 });
});

test('未知 kind 忽略', () => {
  assert.deepEqual(aggregateEvents([{ sid: 'a', kind: 'whatever' }]), { done: 0, error: 0, permission: 0 });
});
