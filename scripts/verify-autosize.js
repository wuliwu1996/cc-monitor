// 验证 ccmon:auto-height 改造（上移 y 容纳内容 + programmatic 守卫不冻结 + resizable toggle 缩小）。
// 独立 Electron 脚本：复刻 main.js 的 move/moved + autoHeight 核心，注入假 contentH 驱动，不依赖真实 renderer。
// 运行：先关掉 ccmon，再 npx electron scripts/verify-autosize.js
const { app, BrowserWindow, screen } = require('electron');
const { computeAutoSize } = require('../src/core/autosize');

const BOTTOM_MARGIN = 8;
let win = null;
let dragging = false;
let programmatic = false;

// 复刻 main.js 的 ccmon:auto-height handler
function autoHeight(h) {
  if (!win || !Number.isFinite(h) || h <= 0) return { skipped: 'invalid' };
  if (dragging) return { skipped: 'dragging-frozen' };
  const [x, y] = win.getPosition();
  const [w, curH] = win.getSize();
  const wa = screen.getDisplayMatching({ x, y, width: w, height: h }).workArea;
  const { y: newY, height: targetH } = computeAutoSize({ contentH: h, curY: y, workArea: wa, bottomMargin: BOTTOM_MARGIN, minH: 60 });
  if (Math.abs(targetH - curH) <= 1 && Math.abs(newY - y) <= 1) return { skipped: 'nochange' };
  programmatic = true;
  if (targetH < curH) {
    win.setResizable(true);
    win.setBounds({ x, y: newY, width: w, height: targetH });
    win.setResizable(false);
  } else {
    win.setBounds({ x, y: newY, width: w, height: targetH });
  }
  setImmediate(() => { programmatic = false; });
  return { newY, targetH, oldY: y, oldH: curH };
}

const snap = () => { const [x, y] = win.getPosition(); const [w, h] = win.getSize(); return { x, y, w, h, dragging }; };

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

app.whenReady().then(async () => {
  const wa = screen.getPrimaryDisplay().workArea;
  const ceilBottom = wa.y + wa.height - BOTTOM_MARGIN;
  const maxH = ceilBottom - wa.y;
  console.log(`\nworkArea=${JSON.stringify(wa)}  ceilBottom=${ceilBottom}  maxH=${maxH}`);
  console.log(`期望：内容500从y0.6起 → 上移到 ${ceilBottom - 500}；超屏 → y=${wa.y} h=${maxH}\n`);

  // 初始窗口放在工作区 60% 高处（模拟"浮窗在中下部"），高 200
  win = new BrowserWindow({
    width: 280, height: 200,
    x: wa.x + 100, y: wa.y + Math.round(wa.height * 0.6),
    transparent: true, frame: false, resizable: false, show: false,
  });
  win.on('move', () => { if (programmatic) return; dragging = true; });
  win.on('moved', () => { dragging = false; });

  await delay(300);
  console.log('init              ', snap());

  // 1) 内容 500（未超屏，但 y 偏低会突破任务栏）→ 必须上移 y，h=500，不出滚动条
  console.log('AH(500)  ->       ', autoHeight(500));
  await delay(250);
  console.log('after 500         ', snap());
  const after500 = snap();

  // 2) 立刻再 AH(500)：应 nochange；关键看 dragging 是否仍 false（programmatic 守卫是否冻死 autoHeight）
  const again = autoHeight(500);
  console.log('AH(500) again ->  ', again, ' dragging=', dragging);

  // 3) 超屏 5000 → 顶到屏顶 y=wa.y，h=maxH，#cards 内部滚动
  console.log('AH(5000) ->       ', autoHeight(5000));
  await delay(250);
  console.log('after 5000        ', snap());
  const s5000 = snap(); // 超屏状态须在缩回 300 之前取（否则被覆盖）

  // 4) 缩回 300 → resizable toggle 测试（resizable:false 缩小需 toggle）；y 沿用
  console.log('AH(300)  ->       ', autoHeight(300));
  await delay(250);
  console.log('after 300         ', snap());

  // ---- 断言 ----
  const ok = [];
  const bad = [];
  const expect = (cond, msg) => (cond ? ok : bad).push(msg);

  expect(after500.h === 500, `after500.h===500 (got ${after500.h})`);
  expect(after500.y + after500.h <= ceilBottom, `after500 底<=ceilBottom: ${after500.y}+${after500.h}<=${ceilBottom}`);
  expect(after500.y < wa.y + Math.round(wa.height * 0.6), `after500 确实上移了 (y=${after500.y})`);
  expect(!after500.dragging, 'after500 后 dragging=false（move 守卫没误设）');
  expect(again.skipped === 'nochange', `重复 AH(500) 走 nochange（got ${again.skipped}）`);
  expect(dragging === false, `关键：连续 AH 后 dragging 仍 false，autoHeight 未被冻死（dragging=${dragging}）`);
  expect(s5000.y === wa.y && s5000.h === maxH, `超屏 → y=wa.y(${wa.y}) h=maxH(${maxH})（got y=${s5000.y} h=${s5000.h}）`);
  const s300 = snap();
  expect(s300.h === 300, `缩回 h===300（resizable toggle 工作）（got ${s300.h}）`);

  console.log(`\n=== 断言 ${ok.length} 通过 / ${bad.length} 失败 ===`);
  ok.forEach(m => console.log('  ✓ ' + m));
  bad.forEach(m => console.log('  ✗ ' + m));
  app.quit();
});
