// @ts-check

/**
 * 浮窗自适应尺寸（纯函数）。
 *
 * 目标：内容总高 ≤ 屏幕工作区高时，窗口总能完整容纳全部卡片、不出滚动条；
 *      仅当内容真正超出屏幕工作区高时，窗口顶到屏顶 / 底贴任务栏，由 #cards 内部滚动。
 *
 * 旧实现只把高度钳到「当前 y 往下到任务栏」、不上移 y：浮窗被拖到屏幕中下部（y 大）时，
 * 新增卡片使内容高超过该上限（但仍小于整屏高）→ 窗口被截断、#cards 溢出 → 出滚动条
 * （内容并未超屏）。本函数改成遇限时上移 y，腾出整窗空间装下全部内容。
 *
 * @param {{ contentH:number, curY:number, workArea:{x:number,y:number,width:number,height:number}, bottomMargin?:number, minH?:number }} a
 *   contentH     renderer 上报的 deck 内容总高（含 padding/横条/间距），即窗口「想要」的高
 *   curY         窗口当前顶 y（沿用优先，仅在装不下时上移）
 *   workArea     screen.getDisplayMatching(...).workArea（屏幕工作区，已扣除任务栏）
 *   bottomMargin 浮窗底距任务栏的余量（横条不贴任务栏）
 *   minH         高度下限（防 0 卡把窗口缩成一条）
 * @returns {{ y:number, height:number }}  目标窗口顶 y 与高度
 */
function computeAutoSize({ contentH, curY, workArea, bottomMargin = 0, minH = 60 }) {
  const floorY = workArea.y;                                      // 屏幕工作区顶（窗口顶不超此）
  const ceilBottom = workArea.y + workArea.height - bottomMargin; // 浮窗底允许的最大 y（任务栏上方 margin）
  const maxH = Math.max(ceilBottom - floorY, minH);               // 整窗能装的最大高
  const wantH = Math.max(minH, Math.round(contentH));             // 内容想要的高（≥ minH）

  // 超屏（含恰好顶满）：顶到屏顶、高度撑满可用区，超出部分交 #cards 内部滚动
  if (wantH >= maxH) return { y: floorY, height: maxH };

  // 装得下：高度 = wantH；y 沿用 curY，但底不得突破任务栏上方 margin，必要时上移
  let y = curY;
  if (y + wantH > ceilBottom) {
    y = ceilBottom - wantH;
    if (y < floorY) y = floorY; // 顶不超屏顶（wantH<maxH 时不会触发，纯兜底）
  }
  return { y, height: wantH };
}

module.exports = { computeAutoSize };
