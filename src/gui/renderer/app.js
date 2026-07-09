const STATE_LABEL = {
  'Working': '● 工作中',
  'Waiting': '○ 等待输入',
  'Waiting(permission)': '⏸ 需要授权',
  'Error': '✕ 出错',
  'Stale': '◌ 会话失活',
};

let lastState = null; // 最近一次 state（供 .task click 取最新 c 等）
// 卡片节点缓存 sid→el：复用而非每 tick 全量重建——避免滚动时掉帧，避免 pulse/进度条 transition 每 0.4s 被重建重置而闪烁
const cardNodes = new Map();
// .output 展开态记忆 "sid:output"：renderCards 每 tick 增量重绘时据此恢复 .expanded（节点复用但 class 需重设）
const expandedFields = new Set();
// 简介切换记忆 sid→'latest'|'first'（默认 latest）。每卡独立，不持久化；点击 .task 在最新/初始问题间切换。
const taskMode = new Map();

function fmtElapsed(ms) {
  if (!ms || ms < 0) return '';
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `⏱ ${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// token 缩写：<1k 原数、1k~1M 显示 k（1 位小数）、≥1M 显示 M
function fmtTokens(n) {
  if (n < 1000) return String(n);
  if (n < 1000000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  return (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function toolText(tool) {
  if (!tool) return '';
  // 赋值用 textContent——它不解析 HTML 实体，escapeHtml 会让 " 字面显示成 &quot;。
  // textContent 本身对 <>& 安全（不会当代码解析），故直接拼原文即可。
  return tool.detail
    ? `${tool.icon} ${tool.verb} ${tool.detail}`
    : `${tool.icon} ${tool.verb}`;
}

// 建卡片骨架（仅新会话首次出现时调用一次，监听器只挂一次）；后续 tick 走 updateCardEl 增量更新
function buildCardEl(c) {
  const el = document.createElement('div');
  el.className = 'card';
  el.dataset.sid = c.sessionId;
  el.innerHTML = `
    <div class="accent-bar"></div>
    <div class="title">
      <span class="dir-badge"></span>
      <img class="logo hidden" src="assets/icon.png" alt="logo" />
      <span class="status-text"></span>
      <span class="model hidden"></span>
      <span class="status-dot"></span>
    </div>
    <div class="projline hidden"></div>
    <div class="task hidden"></div>
    <div class="file"></div>
    <div class="output hidden"></div>
    <div class="activity-row hidden">
      <span class="act-elapsed"></span>
      <span class="act-stats">
        <span class="act-prefix">Σ</span>
        <span class="act-tokens"></span>
        <span class="act-sep">·</span>
        <span class="act-rounds"></span>
        <span class="act-sep">·</span>
        <span class="act-tools"></span>
      </span>
    </div>
  `;
  const sid = c.sessionId;
  el.addEventListener('click', () => window.ccmon.focusSession(sid));
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    window.ccmon.action('context-menu', sid);
  });
  // .output 点击 toggle 多行展开/单行省略：stopPropagation 防冒泡到 .card 误触发 focusSession 跳转
  // .file 不绑事件——点击冒泡到 .card 触发 focusSession 跳转（与点卡片他处一致）
  // sid 建卡时确定（不变），outEl 节点由 cardNodes 复用不重建——闭包安全；contextmenu 不受影响（另一事件）
  const outEl = el.querySelector('.output');
  outEl.addEventListener('click', (e) => toggleField(e, sid, 'output', outEl));
  // 简介 .task 点击切换最新↔初始问题：stopPropagation 防冒泡触发卡片跳转；从 lastState 取最新 c（闭包 c 是首次旧值）
  const taskEl = el.querySelector('.task');
  taskEl.addEventListener('click', (e) => {
    e.stopPropagation();
    const latest = ((lastState && lastState.cards) || []).find(x => x.sessionId === sid) || c;
    if (!latest.firstTask) return;             // 无初始问题：不可切换
    taskMode.set(sid, taskMode.get(sid) === 'first' ? 'latest' : 'first');
    applyTask(taskEl, latest);
  });
  return el;
}

// .file/.output 点击 toggle：切 .expanded class（CSS 控单/多行）+ Set 记忆（renderCards 重绘时 updateCardEl 据此恢复）
function toggleField(e, sid, field, el) {
  e.stopPropagation();
  const key = `${sid}:${field}`;
  if (expandedFields.has(key)) { expandedFields.delete(key); el.classList.remove('expanded'); }
  else { expandedFields.add(key); el.classList.add('expanded'); }
}

// 简介显示：按 taskMode 显示最新(c.task)或初始(c.firstTask)；并切 .task-clickable 提示可点击（仅当有初始问题）
function applyTask(el, c) {
  const showFirst = taskMode.get(c.sessionId) === 'first' && c.firstTask;
  el.textContent = showFirst ? c.firstTask : (c.task || '');
  el.classList.toggle('task-clickable', !!c.firstTask);
}

// 增量更新卡片内容（复用节点 → 不重置 transition/动画，滚动顺滑、无闪烁）
function updateCardEl(el, c, showProject, showModel, showContext, showDirBadge) {
  el.dataset.state = c.state; // 驱动状态色/pulse（CSS 选择器据此匹配）
  el.title = c.hostName ? `${c.hostName} — 点击跳转终端窗口` : '点击跳转终端窗口';
  el.querySelector('.accent-bar').style.background = c.accent;
  el.querySelector('.status-dot').style.background = c.accent;
  el.querySelector('.status-text').textContent = STATE_LABEL[c.state] || c.state;

  // 工作目录徽章（标题 logo 位）：dirBadge 开 → 圆徽（目录色 + 首字母，无字母则纯色点）；关 → 回退 ccmon logo
  const badge = el.querySelector('.dir-badge');
  const logo = el.querySelector('.logo');
  if (showDirBadge) {
    logo.classList.add('hidden');
    badge.classList.remove('hidden');
    badge.style.background = c.dirColor;
    badge.style.color = c.dirTextColor;
    badge.textContent = c.dirLabel || '';
  } else {
    badge.classList.add('hidden');
    logo.classList.remove('hidden');
  }

  const task = el.querySelector('.task');
  if (c.task || c.firstTask) { task.classList.remove('hidden'); applyTask(task, c); }
  else { task.classList.add('hidden'); task.classList.remove('task-clickable'); }

  const proj = el.querySelector('.projline');
  if (showProject) {
    proj.classList.remove('hidden');
    proj.innerHTML = `${escapeHtml(c.project)}${c.branch ? ` <span class="branch">· ${escapeHtml(c.branch)}</span>` : ''}`;
  } else proj.classList.add('hidden');

  const model = el.querySelector('.title .model');
  if (showModel && c.model) { model.textContent = c.model; model.classList.remove('hidden'); }
  else { model.classList.add('hidden'); model.textContent = ''; }

  el.querySelector('.file').textContent = toolText(c.tool);

  // 合并行（⏱时钟 + Σ规模，最底部）：有时钟或规模即显示——修原“activity 全 0 整行隐藏致时钟也消失”
  const act = el.querySelector('.activity-row');
  const hasActivity = !!(showContext && c.activity && (c.activity.tokens || c.activity.rounds || c.activity.tools));
  if (c.elapsedMs > 0 || hasActivity) {
    act.classList.remove('hidden');
    act.querySelector('.act-elapsed').textContent = fmtElapsed(c.elapsedMs);
    const stats = act.querySelector('.act-stats');
    if (hasActivity) {
      stats.classList.remove('hidden');
      stats.querySelector('.act-tokens').textContent = fmtTokens(c.activity.tokens);
      stats.querySelector('.act-rounds').textContent = `${c.activity.rounds} 轮对话`;
      stats.querySelector('.act-tools').textContent = `${c.activity.tools} 工具`;
    } else stats.classList.add('hidden');
  } else act.classList.add('hidden');

  const out = el.querySelector('.output');
  if (c.lastOutput) { out.classList.remove('hidden'); out.textContent = `“${c.lastOutput}”`; }
  else out.classList.add('hidden');

  // 恢复 .output .expanded：每 tick 增量重绘时按 Set 记忆重设 class（节点复用不丢展开态）
  el.querySelector('.output').classList.toggle('expanded', expandedFields.has(`${c.sessionId}:output`));
}

function renderCards(state) {
  const cardsBox = document.getElementById('cards');
  const empty = document.getElementById('empty');
  const cards = state.cards || [];
  lastState = state; // 供 .task click 取最新 c

  // 按 sessionId 增量更新（复用 cardNodes，不再每 tick 全量重建）
  const showProject = state.showProject !== false;
  const showModel = state.showModel !== false;
  const showContext = state.showContext !== false;
  const showDirBadge = state.dirBadge !== false;
  const seen = new Set();
  for (const c of cards) {
    seen.add(c.sessionId);
    let el = cardNodes.get(c.sessionId);
    if (!el) { // 新会话：建骨架并追加到末尾
      el = buildCardEl(c);
      cardsBox.appendChild(el);
      cardNodes.set(c.sessionId, el);
    }
    updateCardEl(el, c, showProject, showModel, showContext, showDirBadge);
  }
  // 移除已消失的会话卡片
  for (const [sid, el] of cardNodes) {
    if (!seen.has(sid)) { el.remove(); cardNodes.delete(sid); }
  }
  // 按主进程下发的 cards 顺序重排 cardNodes（需介入的在上）；顺序不变时零 DOM 写入
  let anchor = null;
  for (const c of cards) {
    const el = cardNodes.get(c.sessionId);
    if (!el) continue;
    const expectedNext = anchor ? anchor.nextElementSibling : cardsBox.firstElementChild;
    if (expectedNext !== el) cardsBox.insertBefore(el, expectedNext);
    anchor = el;
  }
  empty.classList.toggle('hidden', !!state.hasSession);
  // #cards 始终可滚（overflow-y:auto）：原生滚动条已隐藏（width:0），改由自定义 .scroll-thumb 显隐
  // （updateScrollThumb 据 scrollHeight>clientHeight 控制）。避免按 availHeight 判断与实际溢出不符致末卡被裁。
  const ch = contentHeight();
  document.getElementById('cards').style.overflowY = 'auto';
  requestAnimationFrame(() => window.ccmon.autoHeight(ch));
  // 人为介入同步闪动：有 Waiting/permission 卡 → 周期 toggle deck.intervening-flash（所有介入卡 accent-bar 同步）
  syncInterveningFlash(cards.some(c => c.state === 'Waiting' || c.state === 'Waiting(permission)'));
  updateScrollThumb();
}

function contentHeight() {
  const deck = document.getElementById('deck');
  const cards = document.getElementById('cards');
  const dcs = getComputedStyle(deck);
  const deckPadY = parseFloat(dcs.paddingTop) + parseFloat(dcs.paddingBottom);
  // 横条已改为流内（#cards 之后），contentHeight 须含 #empty / .drag-handle 等流内子及其间距，
  // 否则 autoHeight 会把窗口缩到漏掉横条/间距 → cards 被 flex 压缩、末卡底部被裁。
  // 子间间距用 margin-top（非 deck gap），故 offsetHeight+margin 自然含间距，不依赖 gap 解析。
  // #cards 用 scrollHeight（真实内容高，含溢出、不受 flex 限高影响）；其余用 offsetHeight。
  let h = 0;
  for (const child of deck.children) {
    if (child.classList.contains('resize-edge') || child.classList.contains('hidden') || child.id === 'scroll-thumb') continue;
    const cs = getComputedStyle(child);
    const childH = (child === cards) ? child.scrollHeight : child.offsetHeight;
    h += childH + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
  }
  return h + deckPadY;
}

// === 自定义滚动条 thumb（#cards 是 drag 区，原生滚动条点拖会拖走整窗；自建 no-drag thumb） ===
const scrollThumb = document.getElementById('scroll-thumb');
const scrollCards = document.getElementById('cards');
/** 据 #cards 滚动状态更新 thumb 显隐/高度/位置；内容不溢出（无滚动空间）则隐藏。renderCards 每 tick 末尾调用。 */
function updateScrollThumb() {
  if (!scrollThumb || !scrollCards) return;
  const viewH = scrollCards.clientHeight;
  const contentH = scrollCards.scrollHeight;
  const overflow = contentH > viewH + 1;
  scrollThumb.classList.toggle('show', overflow);
  if (!overflow) return;
  const thumbH = Math.max(viewH * (viewH / contentH), 24); // 最小 24px 保证可抓
  const maxScroll = contentH - viewH;
  const trackH = viewH - thumbH;
  const top = scrollCards.offsetTop + (maxScroll > 0 ? (scrollCards.scrollTop / maxScroll) * trackH : 0);
  scrollThumb.style.height = thumbH + 'px';
  scrollThumb.style.top = top + 'px';
}
scrollCards.addEventListener('scroll', updateScrollThumb, { passive: true });
// thumb 点拖：pointerdown 记起点 → pointermove 按 Δy/轨道高 换算 scrollTop → pointerup/cancel 释放
let thumbDrag = null;
scrollThumb.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  thumbDrag = { y: e.clientY, s0: scrollCards.scrollTop, h: parseFloat(scrollThumb.style.height) || 24 };
  try { scrollThumb.setPointerCapture(e.pointerId); } catch (_) {}
});
scrollThumb.addEventListener('pointermove', (e) => {
  if (!thumbDrag) return;
  const dy = e.clientY - thumbDrag.y;
  const maxScroll = scrollCards.scrollHeight - scrollCards.clientHeight;
  const trackH = scrollCards.clientHeight - thumbDrag.h;
  scrollCards.scrollTop = thumbDrag.s0 + (trackH > 0 ? (dy / trackH) * maxScroll : 0);
});
const endThumbDrag = (e) => {
  if (!thumbDrag) return;
  thumbDrag = null;
  try { scrollThumb.releasePointerCapture(e.pointerId); } catch (_) {}
};
scrollThumb.addEventListener('pointerup', endThumbDrag);
scrollThumb.addEventListener('pointercancel', endThumbDrag);

// 人为介入同步闪动：所有 Waiting/permission 卡 accent-bar 同步亮/暗（renderer 周期 toggle deck.intervening-flash）
let interveningFlashTimer = null;
function syncInterveningFlash(on) {
  const deck = document.getElementById('deck');
  if (on && !interveningFlashTimer) {
    let lit = false;
    interveningFlashTimer = setInterval(() => { lit = !lit; deck.classList.toggle('intervening-flash', lit); }, 600);
  } else if (!on && interveningFlashTimer) {
    clearInterval(interveningFlashTimer); interveningFlashTimer = null;
    deck.classList.remove('intervening-flash');
  }
}

window.ccmon.onState(renderCards);

window.ccmon.onSound((file) => {
  const a = new Audio(`assets/${file}`);
  a.volume = 0.6;
  a.play().catch(() => {});
});

// 空白处右键兜底（卡片自身的 contextmenu 已 stopPropagation）
document.addEventListener('contextmenu', (e) => {
  if (!e.target.closest('.card')) {
    e.preventDefault();
    window.ccmon.action('context-menu', null);
  }
});

// 宽度 resize 热区（Task 6）：pointerdown setPointerCapture 锁定指针，
// 保证 pointermove/pointerup 即使在指针移出窗口边界后也持续发给本元素，
// 从而 pointerup → resize-end 在 frameless 透明窗外释放时仍可靠触发，清主进程 resizing。
document.querySelectorAll('.resize-edge').forEach(el => {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    // 锁定指针：捕获后续指针事件，防止窗外释放时 pointerup 断链（pointerId 无效时静默忽略）
    try { el.setPointerCapture(e.pointerId); } catch (_) {}
    window.ccmon.resize(el.dataset.edge);
    // pointerup listener 挂在捕获元素本身（capture 后事件 target 永远是它，不依赖 bubble）
    const up = (ev) => {
      try { el.releasePointerCapture(ev.pointerId); } catch (_) {}
      window.ccmon.action('resize-end');
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointerup', up);
  });
});

// 横杠 JS 拖动（横杠 no-drag 以显示 grab 小手，失去原生拖动 → pointerdown 启动主进程 16ms 光标轮询 setBounds 移动窗口）。
// setPointerCapture 锁定指针，保证 pointerup 即使在横杠外释放也可靠触发 drag-end（清主进程 moveDrag + 补 cornerSnap）。
const dragHandle = document.querySelector('.drag-handle');
if (dragHandle) {
  dragHandle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { dragHandle.setPointerCapture(e.pointerId); } catch (_) {}
    window.ccmon.action('drag-start');
    const up = (ev) => {
      try { dragHandle.releasePointerCapture(ev.pointerId); } catch (_) {}
      window.ccmon.action('drag-end');
      dragHandle.removeEventListener('pointerup', up);
      dragHandle.removeEventListener('pointercancel', up);
    };
    dragHandle.addEventListener('pointerup', up);
    dragHandle.addEventListener('pointercancel', up);
  });
}

// 浮窗位移：横杠已改 JS 拖动（见上，为显示 grab 小手）；工具条 / 卡片间空白处仍由原生 -webkit-app-region: drag 接管
// （OS 直接移动窗口 surface，绕过透明窗逐帧 setBounds 重合成卡顿）。卡片设 no-drag 保留点击跳转 / 右键。
// 横杠 JS 拖动的 cornerSnap 由主进程 drag-end 手动补；原生拖动的 cornerSnap 由主进程 moved 事件完成。
