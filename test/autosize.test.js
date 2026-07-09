const test = require('node:test');
const assert = require('node:assert');
const { computeAutoSize } = require('../src/core/autosize');

// 约定：屏幕工作区 {0,0,1920,1040}（1080 屏减任务栏），bottomMargin=8
//   → floorY=0, ceilBottom=1032, maxH=1032
const WA = { x: 0, y: 0, width: 1920, height: 1040 };
const M = 8;

test('内容小、y 安全 → 沿用 y，高度=内容高（不出滚动条）', () => {
  const r = computeAutoSize({ contentH: 300, curY: 24, workArea: WA, bottomMargin: M });
  assert.strictEqual(r.y, 24);
  assert.strictEqual(r.height, 300);
});

test('内容中等、y 偏低（底会突破任务栏）→ 上移 y，高度仍=内容高（不出滚动条）', () => {
  // 600 + 500 = 1100 > 1032 → 上移到 1032-500 = 532
  const r = computeAutoSize({ contentH: 500, curY: 600, workArea: WA, bottomMargin: M });
  assert.strictEqual(r.y, 532);
  assert.strictEqual(r.height, 500);
  assert.ok(r.y + r.height <= 1032); // 底不超任务栏上方 margin
});

test('内容超屏 → 顶到屏顶、高度撑满可用区（#cards 内部滚动）', () => {
  const r = computeAutoSize({ contentH: 2000, curY: 24, workArea: WA, bottomMargin: M });
  assert.strictEqual(r.y, 0);
  assert.strictEqual(r.height, 1032);
});

test('内容恰好等于 maxH → 顶到屏顶、高度=maxH（顶满，不出滚动条）', () => {
  const r = computeAutoSize({ contentH: 1032, curY: 500, workArea: WA, bottomMargin: M });
  assert.strictEqual(r.y, 0);
  assert.strictEqual(r.height, 1032);
});

test('minH 兜底：内容极小 → 高度=下限，不缩成一条', () => {
  const r = computeAutoSize({ contentH: 10, curY: 24, workArea: WA, bottomMargin: M, minH: 60 });
  assert.strictEqual(r.height, 60);
  assert.strictEqual(r.y, 24);
});

test('workArea.y 非 0（任务栏在上 / 多屏）→ floorY 取工作区顶', () => {
  const wa = { x: 0, y: 40, width: 1920, height: 1000 }; // floorY=40, ceilBottom=40+1000-8=1032
  const r = computeAutoSize({ contentH: 300, curY: 200, workArea: wa, bottomMargin: M });
  assert.strictEqual(r.y, 200);
  assert.strictEqual(r.height, 300);
  // 上移场景：900 高，200+900=1100>1032 → y=1032-900=132（≥40 不 clamp）
  const r2 = computeAutoSize({ contentH: 900, curY: 200, workArea: wa, bottomMargin: M });
  assert.strictEqual(r2.y, 132);
  assert.strictEqual(r2.height, 900);
});

test('bottomMargin 生效：浮窗底离任务栏 margin', () => {
  // curY=800, contentH=300, m=8 → 800+300=1100>1032 → y=732
  const r = computeAutoSize({ contentH: 300, curY: 800, workArea: WA, bottomMargin: M });
  assert.strictEqual(r.y, 732);
  assert.strictEqual(r.y + r.height, 1032);
  // m=0 → ceilBottom=1040 → y=740
  const r0 = computeAutoSize({ contentH: 300, curY: 800, workArea: WA, bottomMargin: 0 });
  assert.strictEqual(r0.y, 740);
});

test('上移后顶不超屏顶（wantH 接近 maxH、curY 偏低时 clamp 到 floorY）', () => {
  const r = computeAutoSize({ contentH: 1031, curY: 200, workArea: WA, bottomMargin: M });
  assert.strictEqual(r.height, 1031);
  assert.strictEqual(r.y, 1); // 1032-1031=1，≥0 不 clamp
});

test('rounding：contentH 带小数 → round 取整', () => {
  const r = computeAutoSize({ contentH: 300.6, curY: 24, workArea: WA, bottomMargin: M });
  assert.strictEqual(r.height, 301);
});
