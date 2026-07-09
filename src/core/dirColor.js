// @ts-check

/**
 * 工作目录色 / 首字母（纯函数，无副作用）。
 * 目的：多卡并列时给每张卡一个稳定可辨的「目录色 + 首字母」双编码——
 * 同一目录恒同色（跨重启不变），同屏不同目录尽量不同色；色盲可凭字母区分。
 *
 * 配色策略（方案 B：稳定基础色 + 同屏撞色避让）：
 *  - 基础色 = DIR_PALETTE[fnv1a(规范化 cwd) % 48]（确定性哈希，跨重启稳定）。
 *  - assignDirColors() 对当前并列的目录集合贪心占色——基础色未被占则用基础色；
 *    被更活跃目录占用则避让到与已用色「最小 RGB 距离」最大的空闲色（maximin，最可辨）。
 *    仅在撞色时才偏离基础色 → 多数情况颜色=基础色（稳定）；目录数 > 48 鸽笼满后回退基础色。
 */

/** HSL → #rrggbb（h:0-360°，s/l:0-1）。标准分段算法。 */
function hslToHex(h, s, l) {
  s = Math.max(0, Math.min(1, s));
  l = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs(hp % 2 - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) { r = c; g = x; }
  else if (hp < 2) { r = x; g = c; }
  else if (hp < 3) { g = c; b = x; }
  else if (hp < 4) { g = x; b = c; }
  else if (hp < 5) { r = x; b = c; }
  else { r = c; b = x; }
  const m = l - c / 2;
  const to = v => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

/**
 * 48 色调色板：12 色相段（每 30°，覆盖全色轮）× 4 明度/饱和度变体。
 * 高区分 + 色盲友好；亮/暗变体交错保证两种字色（黑/白）都有代表。
 * index = fnv1a(规范化 cwd) % 48。
 */
const DIR_PALETTE = (() => {
  const HUES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
  const VARIANTS = [[0.72, 0.55], [0.62, 0.40], [0.85, 0.60], [0.55, 0.34]]; // [s, l]
  const pal = [];
  for (const h of HUES) for (const [s, l] of VARIANTS) pal.push(hslToHex(h, s, l));
  return pal;
})();

/** cwd 缺失时的中性灰（复用既有 STALE 灰）。 */
const NEUTRAL_GRAY = '#9CA3AF';

/** #rrggbb → [r,g,b]；非法/空 → [0,0,0]。 */
function hexToRgb(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * 规范化 cwd 为色键：转小写 → 反斜杠统一为正斜杠 → 去尾部斜杠。
 * 等价归一：`E:\codes\ccmon` ≡ `e:/codes/ccmon` ≡ `E:\codes\ccmon\` → 同一色键。
 * 非字符串（null/undefined/数字等）归一为空串。
 * @param {string} cwd
 * @returns {string}
 */
function normalizeCwd(cwd) {
  return String(typeof cwd === 'string' ? cwd : '')
    .toLowerCase()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');
}

/**
 * fnv-1a 32 位哈希（确定性、无随机）。用 Math.imul 做 32 位乘法、`>>> 0` 归正。
 * @param {string} str
 * @returns {number} 32 位无符号整数
 */
function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * 目录色在调色板中的下标（仅在合法 cwd 上调用；cwd 缺失请用 dirColor 兜底）。
 * @param {string} cwd
 * @returns {number} 0..DIR_PALETTE.length-1
 */
function dirColorIndex(cwd) {
  return fnv1a32(normalizeCwd(cwd)) % DIR_PALETTE.length;
}

/**
 * 目录色（hex）：合法 cwd → 调色板内某色；缺失/空/非字符串 → 中性灰。
 * @param {string} cwd
 * @returns {string}
 */
function dirColor(cwd) {
  if (!cwd || typeof cwd !== 'string') return NEUTRAL_GRAY;
  return DIR_PALETTE[dirColorIndex(cwd)];
}

/**
 * 目录首字：取 basename 的首个「字母或数字」字符（Unicode，含中文/日文等）。
 * ASCII 字母转大写，其他（中文/数字等）原样；basename 无任何字母数字（纯符号/空）→ null。
 * 符号打头目录(-weird/.config/_temp)跳过前导符号取首个字母(W/C/T)；中文目录取中文首字(测试→测)。
 * null 时渲染降级为纯色实心圆点（仍可凭目录色区分）。
 * basename 按 / 或 \ 分割取最后一段；不依赖 normalizeCwd（保留原大小写仅取首字）。
 * @param {string} cwd
 * @returns {string|null}
 */
function dirLabel(cwd) {
  if (!cwd || typeof cwd !== 'string') return null;
  const base = cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
  const m = base.match(/[\p{L}\p{N}]/u);
  if (!m) return null;
  const ch = m[0];
  return /[A-Za-z]/.test(ch) ? ch.toUpperCase() : ch;
}

/**
 * 按背景色感知亮度选徽章文字色：亮背景→黑字，深背景→白字（亮色如黄/绿/琥珀用黑字保证对比度）。
 * 感知亮度用 ITU-R BT.601 系数（0.299/0.587/0.114），阈值 0.5。
 * 非法/空 hex → 白字（默认）。
 * @param {string} hex  形如 '#rrggbb'
 * @returns {'#000'|'#fff'}
 */
function pickTextColor(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.5 ? '#000' : '#fff';
}

/**
 * 同屏撞色避让：对一组并列显示的目录（按优先级降序、已去重）贪心分配调色板色。
 * - 基础色未被占用 → 用基础色（保持稳定）；
 * - 基础色已被更优先目录占用 → 在空闲色中选与所有已用色「最小 RGB 距离」最大者（maximin，最可辨）；
 * - 调色板用尽（目录数 > 调色板大小）→ 回退基础色（鸽笼，接受撞色）。
 * 仅撞色时才偏离基础色 → 多数情况颜色稳定。确定性纯函数（相同输入相同输出）。
 * @param {string[]} cwds  按优先级降序、已去重的 cwd 数组（最活跃的在前）
 * @returns {Map<string, {color: string, textColor: string}>} cwd → {color, textColor}
 */
function assignDirColors(cwds) {
  const out = new Map();
  if (!cwds || cwds.length === 0) return out;
  const used = new Set();      // 已占用的色槽 idx
  const usedRgb = [];          // 已占用色的 [r,g,b]，供 maximin 距离计算
  const N = DIR_PALETTE.length;
  for (const cwd of cwds) {
    const base = dirColorIndex(cwd);
    let chosen = base;
    if (used.has(base)) {
      // 基础色被占：在空闲槽里选 maximin（与所有已用色最小距离最大）者，最可辨
      let best = -1, bestScore = -1;
      for (let i = 0; i < N; i++) {
        if (used.has(i)) continue;
        const rgb = hexToRgb(DIR_PALETTE[i]);
        let minD = Infinity;
        for (let j = 0; j < usedRgb.length; j++) {
          const u = usedRgb[j];
          const d = (rgb[0] - u[0]) ** 2 + (rgb[1] - u[1]) ** 2 + (rgb[2] - u[2]) ** 2;
          if (d < minD) minD = d;
        }
        if (minD > bestScore) { bestScore = minD; best = i; }
      }
      chosen = best >= 0 ? best : base; // 全满（>N 目录）→ 回退基础色
    }
    used.add(chosen);
    usedRgb.push(hexToRgb(DIR_PALETTE[chosen]));
    const color = DIR_PALETTE[chosen];
    out.set(cwd, { color, textColor: pickTextColor(color) });
  }
  return out;
}

module.exports = { normalizeCwd, DIR_PALETTE, dirColorIndex, dirColor, dirLabel, pickTextColor, assignDirColors };
