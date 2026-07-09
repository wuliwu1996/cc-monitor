const test = require('node:test');
const assert = require('node:assert');
const { reduce, STATES, IDLE_STATES, liftRank, sortByIntervention } = require('../src/core/reduce');

const sess = (status, extra = {}) => ({ pid: 1, status, updatedAt: 1, statusUpdatedAt: 1, alive: true, ...extra });

test('status=busy → Working', () => {
  assert.strictEqual(reduce({ session: sess('busy') }).state, STATES.WORKING);
});

test('session 不存在或 alive=false → Stale', () => {
  assert.strictEqual(reduce({ session: null }).state, STATES.STALE);
  assert.strictEqual(reduce({ session: sess('busy', { alive: false }) }).state, STATES.STALE);
});

test('status=waiting → Waiting(permission)', () => {
  assert.strictEqual(reduce({ session: sess('waiting') }).state, STATES.WAITING_PERM);
});

test('status=error → Error', () => {
  assert.strictEqual(reduce({ session: sess('error') }).state, STATES.ERROR);
});

// === 取消「完成」瞬态：完成后直接落回等待输入，不再闪烁完成 ===
// 背景：CC 多步任务步间隙会瞬时写 idle，旧逻辑把每个 busy→idle 当成一次「完成」，
// 卡片反复闪「✓ 完成」。完成提示改由 done-confirm 稳定确认后发提示音承担，显示态不再有 Done。
test('idle → 等待输入（不再有完成瞬态）', () => {
  assert.strictEqual(reduce({ session: sess('idle') }).state, STATES.WAITING);
});

test('busy→idle → 等待输入（不闪完成）', () => {
  assert.strictEqual(reduce({ session: sess('idle'), prevStatus: 'busy' }).state, STATES.WAITING);
});

// === shell 盲区：CC 完成一轮、等待终端输入时写 status=shell，与 idle 同语义 ===
// 旧逻辑只认 idle，shell 落到「未知降级 Waiting」分支——靠巧合显示对了，但是脆弱的未定义行为。
test('shell → 等待输入（与 idle 同语义，显式识别不再靠降级巧合）', () => {
  assert.strictEqual(reduce({ session: sess('shell') }).state, STATES.WAITING);
});

test('busy→shell → 等待输入（不闪完成）', () => {
  assert.strictEqual(reduce({ session: sess('shell'), prevStatus: 'busy' }).state, STATES.WAITING);
});

test('IDLE_STATES 含 idle 与 shell（完成/等待输入态全集，供 done-confirm/events 复用）', () => {
  assert.ok(IDLE_STATES.has('idle'));
  assert.ok(IDLE_STATES.has('shell'));
  assert.ok(!IDLE_STATES.has('busy'));
  assert.ok(!IDLE_STATES.has('waiting'));
});

test('未知 status 降级为等待输入（不崩）', () => {
  assert.strictEqual(reduce({ session: sess('something-weird') }).state, STATES.WAITING);
});

test('liftRank: Waiting(permission)=0, Waiting=1, 其余=2', () => {
  assert.strictEqual(liftRank(STATES.WAITING_PERM), 0);
  assert.strictEqual(liftRank(STATES.WAITING), 1);
  assert.strictEqual(liftRank(STATES.WORKING), 2);
  assert.strictEqual(liftRank(STATES.ERROR), 2);
  assert.strictEqual(liftRank(STATES.STALE), 2);
});

test('sortByIntervention: 需介入卡片置顶，授权优先于等待输入', () => {
  // 入参已按 updatedAt 倒序（main.js 的 sortByUpdatedDesc 保证）
  const cards = [
    { sessionId: 'busy',  state: STATES.WORKING,      updatedAt: 5 },
    { sessionId: 'idle1', state: STATES.WAITING,      updatedAt: 4 },
    { sessionId: 'perm1', state: STATES.WAITING_PERM, updatedAt: 3 },
    { sessionId: 'err',   state: STATES.ERROR,        updatedAt: 2 },
    { sessionId: 'idle2', state: STATES.WAITING,      updatedAt: 1 },
  ];
  const out = sortByIntervention(cards);
  assert.deepStrictEqual(out.map(c => c.sessionId), ['perm1', 'idle1', 'idle2', 'busy', 'err']);
});

test('sortByIntervention: 组内保持原 updatedAt 倒序（稳定）', () => {
  // 入参已按 updatedAt 倒序
  const cards = [
    { sessionId: 'w-new', state: STATES.WAITING,      updatedAt: 9 },
    { sessionId: 'p-new', state: STATES.WAITING_PERM, updatedAt: 8 },
    { sessionId: 'w-old', state: STATES.WAITING,      updatedAt: 2 },
    { sessionId: 'p-old', state: STATES.WAITING_PERM, updatedAt: 1 },
  ];
  const out = sortByIntervention(cards);
  // 授权组（入参序 p-new→p-old）在前，等待组（入参序 w-new→w-old）在后
  assert.deepStrictEqual(out.map(c => c.sessionId), ['p-new', 'p-old', 'w-new', 'w-old']);
});

test('sortByIntervention: 不修改原数组', () => {
  const cards = [{ state: STATES.WORKING }, { state: STATES.WAITING_PERM }];
  const orig = cards.map(c => c.state);
  sortByIntervention(cards);
  assert.deepStrictEqual(cards.map(c => c.state), orig);
});
