const test = require('node:test');
const assert = require('node:assert');
const { normalizeCwd, DIR_PALETTE, dirColorIndex, dirColor, dirLabel, pickTextColor, assignDirColors } = require('../src/core/dirColor');

// 确定性（无随机）地在合成路径里搜索一对 dirColorIndex 相同 / 不同的 cwd，供撞色测试用。
function findTwoWithSameIndex() {
  const byIdx = new Map();
  for (let i = 0; i < 5000; i++) {
    const p = `E:\\synth\\same\\c${i}`;
    const idx = dirColorIndex(p);
    if (byIdx.has(idx)) return [byIdx.get(idx), p];
    byIdx.set(idx, p);
  }
  throw new Error('未找到撞色对（不应发生）');
}
function findTwoWithDifferentIndex() {
  let first = null, firstIdx = null;
  for (let i = 0; i < 5000; i++) {
    const p = `E:\\synth\\diff\\d${i}`;
    const idx = dirColorIndex(p);
    if (first === null) { first = p; firstIdx = idx; }
    else if (idx !== firstIdx) return [first, p];
  }
  throw new Error('未找到不同 idx 对');
}

test('DIR_PALETTE：48 色，全 #rrggbb，无重复', () => {
  assert.strictEqual(DIR_PALETTE.length, 48);
  for (const c of DIR_PALETTE) assert.ok(/^#[0-9a-f]{6}$/i.test(c), `非法色值 ${c}`);
  assert.strictEqual(new Set(DIR_PALETTE).size, 48, '调色板内存在重复色');
});

test('DIR_PALETTE：亮度多样（既有亮背景也有暗背景，两种字色都有代表）', () => {
  const texts = DIR_PALETTE.map(pickTextColor);
  assert.ok(texts.includes('#000') && texts.includes('#fff'), '调色板应同时含亮/暗背景');
});

test('normalizeCwd：小写 + 反斜杠统一为正斜杠 + 去尾斜杠', () => {
  assert.strictEqual(normalizeCwd('E:\\codes\\ccmon'), 'e:/codes/ccmon');
  assert.strictEqual(normalizeCwd('e:/codes/ccmon'), 'e:/codes/ccmon');
  assert.strictEqual(normalizeCwd('E:\\codes\\ccmon\\'), 'e:/codes/ccmon');
  assert.strictEqual(normalizeCwd('E:\\codes/ccmon/'), 'e:/codes/ccmon');
});

test('normalizeCwd：null/undefined/空/非字符串 → 空串', () => {
  assert.strictEqual(normalizeCwd(null), '');
  assert.strictEqual(normalizeCwd(undefined), '');
  assert.strictEqual(normalizeCwd(''), '');
  assert.strictEqual(normalizeCwd(123), '');
});

test('dirColorIndex：同目录恒定（稳定性契约，跨大小写/斜杠/尾斜杠）', () => {
  const a = dirColorIndex('E:\\codes\\ccmon');
  assert.strictEqual(a, dirColorIndex('e:/codes/ccmon'));
  assert.strictEqual(a, dirColorIndex('E:\\codes\\ccmon\\'));
  assert.ok(a >= 0 && a < DIR_PALETTE.length);
});

test('normalizeCwd：色键含全路径（同名目录不同盘符/父目录 → 色键不同，确定性）', () => {
  // 注：直接断言 dirColorIndex 不等有 1/12 撞色随机失败风险；改断言色键（归一化串）不同，
  // 确定性地验证「色键是全路径而非 basename」这一核心契约（spec §5 撞名不撞色）。
  assert.notStrictEqual(normalizeCwd('E:\\codes\\ccmon'), normalizeCwd('D:\\codes\\ccmon'));
  assert.notStrictEqual(normalizeCwd('E:\\a\\proj'), normalizeCwd('E:\\b\\proj'));
});

test('dirColorIndex：不同目录尽量散落到不同色槽（弱断言，至少 2 个不同）', () => {
  const idx = new Set([
    dirColorIndex('E:\\proj-a'), dirColorIndex('E:\\proj-b'),
    dirColorIndex('E:\\proj-c'), dirColorIndex('E:\\proj-d'),
    dirColorIndex('E:\\proj-e'), dirColorIndex('E:\\proj-f'),
  ]);
  assert.ok(idx.size > 1, '不同目录应至少落入 2 个不同色槽');
});

test('dirColor：合法 cwd 返回调色板内某色', () => {
  assert.ok(DIR_PALETTE.includes(dirColor('E:\\codes\\ccmon')));
});

test('dirColor：缺失/空/非字符串 → 中性灰 #9CA3AF', () => {
  assert.strictEqual(dirColor(null), '#9CA3AF');
  assert.strictEqual(dirColor(''), '#9CA3AF');
  assert.strictEqual(dirColor(undefined), '#9CA3AF');
});

test('dirLabel：basename 首个字母/数字转大写', () => {
  assert.strictEqual(dirLabel('E:\\codes\\ccmon'), 'C');
  assert.strictEqual(dirLabel('C:\\Users\\bob'), 'B');
  assert.strictEqual(dirLabel('/home/alice'), 'A');
  assert.strictEqual(dirLabel('E:\\123proj'), '1'); // 数字开头
  assert.strictEqual(dirLabel('E:\\codes\\ccmon\\'), 'C'); // 尾斜杠不影响 basename
});

test('dirLabel：符号打头扫全串取首个字母', () => {
  assert.strictEqual(dirLabel('E:\\-weird'), 'W');
  assert.strictEqual(dirLabel('E:\\.config'), 'C');
  assert.strictEqual(dirLabel('E:\\_temp'), 'T');
});

test('dirLabel：中文目录取中文首字', () => {
  assert.strictEqual(dirLabel('E:\\项目\\测试'), '测');
  assert.strictEqual(dirLabel('E:\\我的项目'), '我');
});

test('dirLabel：纯符号/空 → null（降级纯色点）', () => {
  assert.strictEqual(dirLabel('E:\\---'), null);
  assert.strictEqual(dirLabel(''), null);
  assert.strictEqual(dirLabel(null), null);
});

test('pickTextColor：亮背景→黑字，深背景→白字', () => {
  assert.strictEqual(pickTextColor('#eab308'), '#000'); // 黄
  assert.strictEqual(pickTextColor('#22c55e'), '#000'); // 绿
  assert.strictEqual(pickTextColor('#f59e0b'), '#000'); // 琥珀
  assert.strictEqual(pickTextColor('#f97316'), '#000'); // 橙
  assert.strictEqual(pickTextColor('#3b82f6'), '#fff'); // 蓝
  assert.strictEqual(pickTextColor('#ef4444'), '#fff'); // 红
  assert.strictEqual(pickTextColor('#9CA3AF'), '#000'); // 中性灰（缺失色）
});

test('pickTextColor：非法/空 → 白字', () => {
  assert.strictEqual(pickTextColor('not-a-color'), '#fff');
  assert.strictEqual(pickTextColor(''), '#fff');
  assert.strictEqual(pickTextColor(null), '#fff');
});

// ===== assignDirColors：同屏撞色避让（方案 B）=====
// 输入约定：按优先级降序、已去重的 cwd 数组（最活跃的在前）。
// 契约：基础色由哈希定（稳定）；仅当同屏撞色时，低优先级目录避让到调色板内其他空闲色。

test('assignDirColors：空数组 → 空 map', () => {
  assert.strictEqual(assignDirColors([]).size, 0);
});

test('assignDirColors：单目录 → 基础哈希色 + 对应字色', () => {
  const cwd = 'E:\\codes\\ccmon';
  const m = assignDirColors([cwd]);
  assert.strictEqual(m.get(cwd).color, dirColor(cwd));
  assert.strictEqual(m.get(cwd).textColor, pickTextColor(dirColor(cwd)));
});

test('assignDirColors：两个不撞色目录 → 各自基础色（不触发避让）', () => {
  const [a, b] = findTwoWithDifferentIndex();
  const m = assignDirColors([a, b]);
  assert.strictEqual(m.get(a).color, dirColor(a));
  assert.strictEqual(m.get(b).color, dirColor(b));
  assert.notStrictEqual(m.get(a).color, m.get(b).color);
});

test('assignDirColors：撞色对——高优先级保基础色，低优先级避让到调色板内其他色', () => {
  const [a, b] = findTwoWithSameIndex();   // 二者基础 idx 相同 → 必撞
  assert.strictEqual(dirColor(a), dirColor(b), '前置：二者基础色相同（构成撞色）');
  const m = assignDirColors([a, b]);
  assert.strictEqual(m.get(a).color, dirColor(a), '高优先级 a 保基础色');
  assert.notStrictEqual(m.get(b).color, dirColor(b), '低优先级 b 被避让，不再用基础色');
  assert.notStrictEqual(m.get(a).color, m.get(b).color, '两卡最终不同色');
  assert.ok(DIR_PALETTE.includes(m.get(b).color), '避让色须在调色板内');
  assert.strictEqual(m.get(b).textColor, pickTextColor(m.get(b).color), '字色跟随避让色');
});

test('assignDirColors：≤48 个目录 → 同屏全互异（鸽笼内保证不撞）', () => {
  const cwds = [];
  for (let i = 0; i < 12; i++) cwds.push(`E:\\proj${i}`);
  const m = assignDirColors(cwds);
  const colors = [...m.values()].map(v => v.color);
  assert.strictEqual(new Set(colors).size, colors.length, '同屏应全不同色');
});

test('assignDirColors：>48 个目录 → 前 48 占满全色互异，第 49+ 回退基础色且不抛错', () => {
  const cwds = [];
  for (let i = 0; i < 55; i++) cwds.push(`E:\\many\\x${i}`);
  const m = assignDirColors(cwds);
  assert.strictEqual(m.size, 55);
  const first48 = cwds.slice(0, 48).map(c => m.get(c).color);
  assert.strictEqual(new Set(first48).size, 48, '前 48 个应占满 48 色互异');
  // 鸽笼：第 49 个无空闲色可避让 → 回退基础色（接受撞色），但函数不抛错
  assert.strictEqual(m.get(cwds[48]).color, dirColor(cwds[48]));
});

test('assignDirColors：确定性——相同输入产出完全相同', () => {
  const cwds = ['E:\\a', 'E:\\b', 'E:\\c', 'E:\\d'];
  assert.deepStrictEqual(assignDirColors(cwds), assignDirColors(cwds));
});

test('assignDirColors：优先级——撞色对调换输入顺序，保色方随之交换', () => {
  const [a, b] = findTwoWithSameIndex();
  const m1 = assignDirColors([a, b]);   // a 在前 → a 保基础色
  const m2 = assignDirColors([b, a]);   // b 在前 → b 保基础色
  assert.strictEqual(m1.get(a).color, m2.get(b).color, '在前者保基础色');
  assert.strictEqual(m1.get(b).color, m2.get(a).color);
});
