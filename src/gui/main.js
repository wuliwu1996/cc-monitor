// @ts-check
const { app, BrowserWindow, screen, Tray, Menu, nativeImage, ipcMain, shell } = require('electron');
const path = require('node:path');
const os = require('node:os');
const { load, save } = require('../core/config');
const { listSessions, isAlive, isAliveSession, watchSessions, sortByUpdatedDesc } = require('../core/sessions');
const { encodeCwd, createTail, currentTool, lastOutput, usage, appendEntries, lastPrompt, firstPromptFromFile, activityDelta, accumulateActivity } = require('../core/transcript');
const { stepClock } = require('../core/clock');
const { reduce, STATES, sortByIntervention } = require('../core/reduce');
const { decideNotify } = require('../core/notify');
const { nextEvents } = require('../core/events');
const { stepDoneConfirm } = require('../core/done-confirm');
const { nextBlinkState, shouldBlink } = require('../core/blink');
const { resolveHost, activate, pickHostFromTree, fetchProcessTree, fetchMainWindowHandle } = require('../core/hostproc');
const { aggregateEvents } = require('../core/aggregate');
const { focusSessionById: focusSessionByIdLogic, findActivatableHwnd } = require('../core/focus');
const { launchClaudeInCwd } = require('../core/launch');
const { computeAutoSize } = require('../core/autosize');
const { dirColor, dirLabel, pickTextColor, assignDirColors } = require('../core/dirColor');

/** @type {BrowserWindow | null} */
let win = null;
// config 路径：开发态项目根 config/（现状）；打包态(portable)用 Electron userData（exe 解压在临时目录，无法存 exe 旁）
const configPath = app.isPackaged
  ? path.join(app.getPath('userData'), 'ccmon.json')
  : path.join(__dirname, '..', '..', 'config', 'ccmon.json');
let cfg = load(configPath);           // 启动缓存配置，不再每 tick 读盘（#4）
let tray = null;
let quitting = false;       // 托盘/右键「退出」时置 true，放行 close（#7）
let lastState = null;
let loopStarted = false;    // 防 reload 重复注册 interval/watcher（#6）
/** @type {{edge:'left'|'right', startX:number, origX:number, origW:number} | null} */
let resizing = null;        // 宽度 resize 进行中状态（ccmon:resize 设置，16ms interval 与 resize-end 分支访问）
let dragging = false;       // 原生拖动进行中（move 置 true / moved 置 false）：冻结 auto-height，避免拖动期间 setSize 与 drag 争抢窗口位置 → 释放后弹回
let programmatic = false;   // 程序化 setBounds（autoHeight 上移 y）期间置位：move 事件据此忽略，不误判为用户拖动把 dragging 卡 true（程序化移动不触发 moved 清除）→ 冻结 autoHeight
/** @type {{startX:number, startY:number, origX:number, origY:number} | null} */
let moveDrag = null;        // 横杠 JS 拖动进行中（横杠 no-drag 以显示 grab 小手，故位置拖由主进程 16ms 轮询 setBounds 驱动；drag-start 置、drag-end 清，并冻结 auto-height）

/** 简单 trailing-edge debounce（#5：拖动/resize/watch 不每帧刷盘/触发） */
function debounce(fn, ms) {
  let t = null;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function createWindow() {
  // 位置不记忆——每次启动固定主屏右上角（右边距 40、顶部 24）；只沿用记忆的宽度。
  // 消除拖动产生的 config diff 噪声，且拔显示器等不再导致窗口跑到屏幕外。
  const d = screen.getPrimaryDisplay().workArea;
  const w = (cfg.window.bounds && cfg.window.bounds.w) || 280;
  win = new BrowserWindow({
    width: w, height: 200,
    x: d.x + d.width - w - 40, y: d.y + 24,
    icon: path.join(__dirname, 'renderer', 'assets', 'icon.png'),
    transparent: true, frame: false, alwaysOnTop: true, skipTaskbar: true, resizable: false,
    opacity: cfg.window.opacity,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // #2 flash 持续到用户真正聚焦窗口（而非下个 tick 自动取消）
  win.on('focus', () => win.flashFrame(false));
  // #7 关窗隐藏而非退出（托盘驻留）；quitting 时放行
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  // Task 6：宽度 resize 兜底结束（pointerup→resize-end 链路在 frameless 透明窗下不一定可靠，blur 兜底）
  win.on('blur', () => { resizing = null; });
  // 原生拖动进行中标记（move 置 true / moved 置 false）：auto-height 据此在拖动期间冻结，避免与 drag 争抢窗口位置
  // programmatic 期间（autoHeight 上移 y 的 setBounds）忽略——程序化移动非用户拖动，且不触发 moved 清除
  win.on('move', () => { if (programmatic) return; dragging = true; });
  win.on('moved', () => { dragging = false; });

  // 宽度记忆 debounce（拖动/缩放每帧不刷盘）。位置不记忆——只写 w，并把 x/y/displayId
  // 显式置 null：save 是深合并，不写 null 的话旧文件里的历史位置值会一直残留。
  const persist = debounce(() => {
    if (!win) return;
    const [w] = win.getSize(); // 不取 h：高度自适应，不持久化
    cfg = save({ window: { bounds: { x: null, y: null, w, displayId: null } } }, configPath);
  }, 300);
  win.on('moved', persist);
  win.on('resize', persist);

  // 原生拖动（-webkit-app-region: drag，见 renderer）由 OS 主导位移，无法移动中吸附；
  // 在 moved（拖动结束）事件做 cornerSnap：靠近屏幕左/右/上边 SNAP_PX 内 setBounds 吸附一次。
  // snapping 防重入：吸附用的 setBounds 若再触发 moved，不会递归。
  let snapping = false;
  win.on('moved', () => {
    // 原生拖动 OS 可能拖出屏幕，松手拉回：先 clamp 到工作区内（下不超任务栏上方 BOTTOM_MARGIN），再 cornerSnap 吸边
    if (snapping || !win) return;
    const [x, y] = win.getPosition();
    const [w, h] = win.getSize();
    const c = clampToBounds(x, y, w, h);
    let fx = c.x, fy = c.y;
    if (cfg.window.cornerSnap) { const p = applyCornerSnap(c.x, c.y, w, h); fx = p.x; fy = p.y; }
    if (fx === x && fy === y) return;
    snapping = true;
    win.setBounds({ x: fx, y: fy, width: w, height: h });
    snapping = false;
  });

  win.webContents.on('did-finish-load', () => {
    startLoop();
  });
}

// === 反馈层 ===
function playSound(file) { if (win) win.webContents.send('ccmon:sound', file); }

// === 采集循环（多会话） ===
/** @type {Map<string, {session:any, prevStatus?:string, tail:any}>} */
const ctxMap = new Map();           // sessionId → per-session 上下文
/** @type {Map<string, any>} */
const currentSessions = new Map();  // sessionId → 最近 tick 的 session 快照（供跳转/右键）

/** @type {Map<number, {hostPid:number,hostName:string,hwnd:number,chain:number[],resolvedAt:number}>} */
const hostCache = new Map();
let lastHostResolve = 0;
/** 进程树缓存：reconcile 周期刷新 + startLoop 预热。tick 据此做父链终端宿主校验——
 *  CC 衍生子进程(claude→claude→…，无终端宿主)也会写 session 文件，被误判为独立任务卡片（幽灵），
 *  pickHostFromTree 返回 null 即幽灵，过滤掉。未就绪时保守放行，避免误杀真实卡片。 */
let procTreeCache = new Map();
let procTreeCacheReady = false;

/** 解析每个存活 session 的宿主窗口句柄（宿主无窗口时沿 ppid 回退），写入 hostCache。
 *  hwnd=0 表示无可激活窗口（孤儿/后台/已关窗会话）——tick 据此过滤，避免显示点了报「未找到窗口」的卡片。
 *  回退逻辑复用 core/focus.js 的 findActivatableHwnd（跳过 explorer 等系统 shell）。 */
async function resolveHosts(sessions, tree) {
  for (const s of sessions) {
    const hit = pickHostFromTree(s.pid, tree);
    if (!hit) { hostCache.delete(s.pid); continue; }
    let hwnd = 0;
    try { hwnd = await fetchMainWindowHandle(hit.hostPid); } catch { hwnd = 0; }
    if (!hwnd) {
      // 宿主无窗口（如无 conhost 的 powershell / 已关窗残留）→ 沿 ppid 回退找可激活窗口
      try { const f = await findActivatableHwnd(hit.hostPid, tree, fetchMainWindowHandle); if (f) hwnd = f.hwnd; }
      catch { /* 保持 0 */ }
    }
    hostCache.set(s.pid, { hostPid: hit.hostPid, hostName: hit.hostName, hwnd, chain: hit.chain, resolvedAt: Date.now() });
  }
}

/** 后台降频刷新进程树 + hostCache（reconcile 周期内调用，不进每 tick）。 */
async function refreshHostAndTree(alive) {
  let tree;
  try { tree = await fetchProcessTree(); } catch { return; }
  procTreeCache = tree;
  procTreeCacheReady = true;
  await resolveHosts(alive, tree);
}

/** 预热进程树 + hostCache（startLoop 用，首屏即可按父链 + 窗口可达性过滤）。失败则保持未就绪，tick 保守放行。 */
async function warmup() {
  let tree;
  try { tree = await fetchProcessTree(); } catch { return; }
  procTreeCache = tree;
  procTreeCacheReady = true;
  const sessions = listSessions().filter(s => s && s.updatedAt != null && isAliveSession(s));
  await resolveHosts(sessions, tree);
}

function projectsDir() { return path.join(os.homedir(), '.claude', 'projects'); }
function transcriptPathFor(session) {
  return path.join(projectsDir(), encodeCwd(session.cwd), `${session.sessionId}.jsonl`);
}

const ACCENT = {
  [STATES.WORKING]: '#3B82F6', [STATES.WAITING]: '#FBBF24',
  [STATES.WAITING_PERM]: '#F59E0B', [STATES.ERROR]: '#EF4444', [STATES.STALE]: '#9CA3AF',
};

function sessionProject(cwd) {
  const parts = String(cwd || '').split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || String(cwd || '');
}

function lastBranch(entries) {
  for (let i = (entries || []).length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e && e.gitBranch) return String(e.gitBranch);
  }
  return '';
}

function buildCard(session, r, entries, hostName, firstTask, activity, elapsedMs, dirColorMap) {
  const u = usage(entries);
  // 优先用同屏避让后的目录色映射（撞色时低优先级目录避让到其他色）；无映射则回退单目录基础色
  const mapped = dirColorMap ? dirColorMap.get(session.cwd) : null;
  const dc = mapped ? mapped.color : dirColor(session.cwd);
  return {
    sessionId: session.sessionId,
    pid: session.pid,
    state: r.state,
    accent: ACCENT[r.state] || '#9CA3AF',
    project: sessionProject(session.cwd),
    dirColor: dc,
    dirTextColor: mapped ? mapped.textColor : pickTextColor(dc),
    dirLabel: dirLabel(session.cwd),
    branch: lastBranch(entries),
    model: u ? u.model : '',
    task: lastPrompt(entries),
    firstTask: firstTask || '',
    tool: currentTool(entries),
    elapsedMs, activity: { ...activity },
    lastOutput: (lastOutput(entries) || '').slice(0, cfg.display.maxOutputChars),
    hostName: hostName || '',
  };
}

function sendState(payload) {
  lastState = payload;
  if (win) win.webContents.send('ccmon:state', payload);
}

// 完成/出错仅提示音；人为介入提醒由 tick flashFrame 边沿 + CSS accent-bar 承担
function flushNotify(perSession, now) {
  if (!perSession || perSession.length === 0) return;
  const agg = aggregateEvents(perSession);
  if (agg.done > 0 && decideNotify('done', cfg.notify, now)) playSound('done.wav');
  if (agg.error > 0 && decideNotify('error', cfg.notify, now)) playSound('error.wav');
}

function tick() {
  if (!win) return;
  const now = Date.now();
  const sorted = sortByUpdatedDesc(listSessions().filter(s => s && s.updatedAt != null));
  // 存活过滤（保持倒序），分两步：
  //  ① nameAlive = 进程名校验通过（pid 存在 + Image Name 是 claude/node，防 PID 复用给无关进程）。
  //     含暂不显示的无窗口/幽灵会话——作清理与 reconcile 重评基准，判据稳定。
  //  ② alive = nameAlive 再过「父链终端宿主 + 窗口可达性」，即实际显示。
  //  注：清理/reconcile 必须用 nameAlive 而非 alive——否则无窗口会话不进 alive → hostCache 被清 →
  //     下 tick 因 hostCache 无条目保守放行重新显示 → 下次 reconcile 重判 hwnd=0 再过滤 → 卡片 2↔3 闪烁。
  // 存活过滤：用 procTreeCache（内存）判活，不再每 tick 同步 tasklist（execFileSync ~250ms/次 × N 会话
  // 会阻塞主进程，致托盘/卡片右键菜单要等数秒才弹）。tree 未就绪时回退 isAliveSession（仅首屏 warmup 前）。
  const nameAlive = [];
  for (const s of sorted) {
    const info = procTreeCache.get(s.pid);
    const alive = procTreeCacheReady ? !!(info && /claude|node/i.test(info.name)) : isAliveSession(s);
    if (alive) nameAlive.push(s);
    else currentSessions.delete(s.sessionId);
  }
  const alive = [];
  for (const s of nameAlive) {
    if (procTreeCacheReady && !pickHostFromTree(s.pid, procTreeCache)) {
      currentSessions.delete(s.sessionId); continue; // 幽灵：父链无终端宿主（CC 衍生子进程 / 后台 bg）
    }
    const host = hostCache.get(s.pid);
    if (host && host.hwnd === 0) {
      currentSessions.delete(s.sessionId); continue; // 无窗口：孤儿/后台/已关窗会话，点击无法跳转
    }
    alive.push(s);
  }
  // 清理基准用 nameAlive：进程仍存活即保留上下文/hostCache（含暂不显示的无窗口/幽灵），失活才删
  const nameAliveIds = new Set(nameAlive.map(s => s.sessionId));
  for (const id of [...ctxMap.keys()]) if (!nameAliveIds.has(id)) ctxMap.delete(id);
  // M3：CC 退出且 session 文件被删 → sid 不进 sorted → currentSessions 残留，按 nameAliveIds 兜底清理
  for (const id of [...currentSessions.keys()]) if (!nameAliveIds.has(id)) currentSessions.delete(id);
  // hostCache 清理：pid 不再是存活 CC 进程才删（不因「无窗口被过滤」而删，否则判据不稳导致闪烁）
  for (const pid of [...hostCache.keys()]) {
    if (!nameAlive.some(s => s.pid === pid)) hostCache.delete(pid);
  }

  // 后台预解析 hostCache + 刷新进程树（节流到 reconcile 周期，避免每 tick 调 PowerShell）
  // 传 nameAlive：让无窗口会话也定期重评 hwnd——窗口恢复时可重新显示
  if (now - lastHostResolve > cfg.poll.reconcileMs) {
    lastHostResolve = now;
    refreshHostAndTree(nameAlive).catch(() => {});
  }

  // 同屏撞色避让：alive 已按 updatedAt 降序，收集不同 cwd 贪心分配互异目录色（仅撞色时偏离基础色）
  const dirColorOrder = [];
  {
    const seenCwd = new Set();
    for (const s of alive) {
      if (s.cwd && !seenCwd.has(s.cwd)) { seenCwd.add(s.cwd); dirColorOrder.push(s.cwd); }
    }
  }
  const dirColorMap = assignDirColors(dirColorOrder);

  const events = []; // [{sid, project, kind}]
  let cards = [];
  let anyIntervening = false; // 本 tick 是否有会话处于「需介入」态（→ 托盘图标闪烁）
  for (const s of alive) {
    let ctx = ctxMap.get(s.sessionId);
    if (!ctx) {
      ctx = { session: s, tail: createTail(transcriptPathFor(s)), entries: [], pendingDoneAt: null, firstPrompt: '', firstPromptLoaded: false, activity: { tokens: 0, rounds: 0, tools: 0 }, clock: null };
      ctxMap.set(s.sessionId, ctx);
    }
    // 首次懒加载初始问题：读 transcript 文件头一次，缓存于 ctx（绕过 entries cap=200 截尾）
    if (!ctx.firstPromptLoaded) {
      ctx.firstPrompt = firstPromptFromFile(transcriptPathFor(s));
      ctx.firstPromptLoaded = true;
    }
    ctx.session = s;
    const newEntries = ctx.tail.readNew();
    ctx.activity = accumulateActivity(ctx.activity, activityDelta(newEntries), ctx.tail.truncated);
    ctx.entries = appendEntries(ctx.entries, newEntries, 200); // 累积，不再一闪而过
    const r = reduce({ session: s });
    // 人为介入：Waiting/Waiting(permission) → 标记（循环后启停托盘图标闪烁）
    if (r.state === STATES.WAITING || r.state === STATES.WAITING_PERM) anyIntervening = true;
    const ev = nextEvents(ctx.prevStatus, s.status); // error/permission 仍用瞬态边沿；done 改由下方确认状态机判定
    // done 用「idle 稳定确认」：busy→idle 不立即通知，idle 持续 confirmMs 才算真完成，
    // 过滤 CC 多步任务步间隙的瞬时 idle 抖动（否则活跃 busy 卡片会一直弹「Claude Code 完成」）。
    // pendingAt 跨 tick 透传于 ctx.pendingDoneAt。
    const dc = stepDoneConfirm(ctx.prevStatus, s.status, ctx.pendingDoneAt, now);
    ctx.pendingDoneAt = dc.pendingAt;
    if (dc.confirmed) events.push({ sid: s.sessionId, project: sessionProject(s.cwd), kind: 'done' });
    if (ev.error) events.push({ sid: s.sessionId, project: sessionProject(s.cwd), kind: 'error' });
    if (ev.permission) events.push({ sid: s.sessionId, project: sessionProject(s.cwd), kind: 'permission' });
    ctx.prevStatus = s.status;
    currentSessions.set(s.sessionId, s);
    const host = hostCache.get(s.pid);
    const { clock, elapsedMs } = stepClock(ctx.clock, { state: r.state }, now);
    ctx.clock = clock;
    cards.push(buildCard(s, r, ctx.entries, host ? host.hostName : '', ctx.firstPrompt, ctx.activity, elapsedMs, dirColorMap)); // 传累积 entries + 累计规模 + 墙钟时钟 + 同屏目录色映射
  }

  // 闪烁由状态机驱动：介入结束自动解除抑制，下次新介入恢复闪烁
  blinkState = nextBlinkState({ anyIntervening, suppressed: blinkState.suppressed });
  if (shouldBlink(blinkState)) startTrayBlink(); else stopTrayBlink();
  flushNotify(events, now);

  // 需介入（授权/等待输入）的卡片置顶；组内保持上面 sortByUpdatedDesc 的 updatedAt 倒序（稳定排序）
  cards = sortByIntervention(cards);

  sendState({
    cards,
    hasSession: cards.length > 0,
    showContext: cfg.display.showContext,
    showModel: cfg.display.showModel,
    showProject: cfg.display.showProject,
    dirBadge: cfg.display.dirBadge,
  });
}

async function startLoop() {
  if (loopStarted) return; // #6 reload 守卫
  loopStarted = true;
  await warmup().catch(() => {}); // 预热进程树 + hostCache：首屏即可按父链 + 窗口可达性过滤
  setInterval(tick, cfg.poll.intervalMs);
  const sessionsDir = path.join(os.homedir(), '.claude', 'sessions');
  const stop = watchSessions(sessionsDir, debounce(() => tick(), 50)); // #5 watch 回调 debounce
  setInterval(() => { try { tick(); } catch {} }, cfg.poll.reconcileMs);
  tick();
  app.on('quit', stop);
}

/** 切换浮窗显示/隐藏（托盘左键单击 / 右键菜单项）。 */
function toggleWindow() {
  if (!win) return;
  if (win.isVisible()) win.hide(); else win.show();
}

/** 闪烁状态机当前态（tick 推进 + 托盘「停止闪烁」点击推进）。 */
let blinkState = { anyIntervening: false, suppressed: false };

/** 介入态托盘图标闪烁（flashFrame 对 skipTaskbar 浮窗无效；Tray 无 flash API → setImage 切换模拟）。 */
let trayBlinkTimer = null;
function startTrayBlink() {
  if (trayBlinkTimer || !tray) return;
  const normal = nativeImage.createFromPath(path.join(__dirname, 'renderer', 'assets', 'icon.png'));
  const empty = nativeImage.createEmpty();
  let on = false;
  trayBlinkTimer = setInterval(() => { on = !on; if (tray) tray.setImage(on ? empty : normal); }, 600);
}
function stopTrayBlink() {
  if (trayBlinkTimer) { clearInterval(trayBlinkTimer); trayBlinkTimer = null; }
  if (tray) tray.setImage(nativeImage.createFromPath(path.join(__dirname, 'renderer', 'assets', 'icon.png')));
}

function buildTray() {
  try {
    // 托盘图标：优先用专用小图 tray.png（缩到 16px 仍清晰），没有就复用 icon.png；都没放则空图标兜底
    let icon = nativeImage.createFromPath(path.join(__dirname, 'renderer', 'assets', 'tray.png'));
    if (icon.isEmpty()) icon = nativeImage.createFromPath(path.join(__dirname, 'renderer', 'assets', 'icon.png'));
    if (icon.isEmpty()) icon = nativeImage.createEmpty();
    tray = new Tray(icon);
    tray.setToolTip('CC Monitor');
    // 右键：显式弹出菜单（setContextMenu 在 Windows 上不可靠 → 右键无反应）；每次按可见态重建动态文案
    tray.on('right-click', () => {
      if (!tray) return;
      const label = win && win.isVisible() ? '隐藏卡片' : '显示卡片';
      const menu = Menu.buildFromTemplate([
        { label, click: () => toggleWindow() },
        { label: '停止闪烁',
          enabled: blinkState.anyIntervening && !blinkState.suppressed,
          click: () => { blinkState = nextBlinkState(blinkState, 'stop'); stopTrayBlink(); } },
        { type: 'separator' },
        { label: '退出', click: () => { quitting = true; app.quit(); } },
      ]);
      tray.popUpContextMenu(menu);
    });
    // 左键单击：toggle 显示/隐藏
    tray.on('click', () => toggleWindow());
  } catch (e) {
    console.error('Tray 创建失败（可能空图标不支持），跳过托盘:', e.message);
  }
}

/** 跳转：sessionId → 前置对应终端窗口。编排逻辑在 core/focus.js（findActivatableHwnd 沿 ppid 回退 + 跳过 shell，可单测），此处仅注入运行时依赖。 */
function focusSessionById(sid) {
  return focusSessionByIdLogic(sid, {
    currentSessions, hostCache, resolveHost, fetchProcessTree,
    fetchMainWindowHandle, activate,
  });
}

ipcMain.handle('ccmon:focus-session', (_e, sid) => focusSessionById(sid));

// 自适应高度：renderer 上报内容高，主进程调整窗口高/位置（不持久化 h）
// 内容 ≤ 屏幕工作区高时上移 y 容纳全部卡片（不出滚动条），仅超屏时顶到屏顶让 #cards 滚动。决策见 core/autosize.js。
ipcMain.on('ccmon:auto-height', (_e, h) => {
  if (!win || !Number.isFinite(h) || h <= 0) return;
  // 拖动进行中不 resize：拖动期间 setSize 与原生 drag 争抢窗口位置 → 释放后位置跳变（弹回）。
  // 松手后下一 tick（≤400ms）自动补正高度，高度滞后人眼几乎无感。
  if (dragging) return;
  const [x, y] = win.getPosition();
  const [w, curH] = win.getSize();
  const wa = screen.getDisplayMatching({ x, y, width: w, height: h }).workArea;
  const { y: newY, height: targetH } = computeAutoSize({ contentH: h, curY: y, workArea: wa, bottomMargin: BOTTOM_MARGIN, minH: 60 });
  // 容忍 ≤1px 差：DPI/rounding 使 setSize 后 getSize 偶现 ±1，严格判等会陷入“每 tick 差 1px → 每 tick setSize”振荡（窗口高/位微抖）。
  if (Math.abs(targetH - curH) <= 1 && Math.abs(newY - y) <= 1) return;
  // resizable:false（frameless 浮窗：禁系统边框与用户拖拽，宽由热区/高由自适应控制）在 Windows 上
  // 会使 setSize 无法【缩小】窗口——只增不减。卡片减少时高度锁在历史峰值 → 横条下方留白
  // （恰好 = 消失卡片总高）。缩小时临时放开 resizable，setBounds 后立即锁回，对用户无感。
  // setBounds 同时改 y（上移）会触发 move → 置 programmatic 让 move 忽略，避免被误判为用户拖动
  // 把 dragging 卡在 true（程序化移动不触发 moved 清除）→ 冻结后续 autoHeight。setImmediate 在
  // 事件循环 check 阶段（晚于 native move 的 poll 阶段）清标志，确保本 setBounds 引起的 move 全被吞掉。
  programmatic = true;
  if (targetH < curH) {
    win.setResizable(true);
    win.setBounds({ x, y: newY, width: w, height: targetH });
    win.setResizable(false);
  } else {
    win.setBounds({ x, y: newY, width: w, height: targetH });
  }
  setImmediate(() => { programmatic = false; });
});

// 宽度 resize：edge=left|right，按下后开始；松开由 renderer pointerup→resize-end 通知，blur 兜底
ipcMain.on('ccmon:resize', (_e, edge) => {
  if (!win || (edge !== 'left' && edge !== 'right')) return;
  const [x, y] = win.getPosition();
  const [w, h] = win.getSize();
  resizing = { edge, startX: screen.getCursorScreenPoint().x, origX: x, origW: w };
});

// 16ms 轮询：用 screen.getCursorScreenPoint 自驱宽度 resize（renderer pointermove 在透明窗边缘可能不连续）。
// 注：浮窗位移改用原生拖动（-webkit-app-region: drag，见 renderer/styles.css）——透明窗逐帧 setBounds 会触发系统重合成导致不跟手，故不走此轮询。
setInterval(() => {
  if (!win) return;
  // 横杠 JS 拖动：按光标 Δx/Δy 移动窗口（同 width resize 的主进程轮询机制，绕过 renderer pointermove 不连续）
  if (moveDrag) {
    const cur = screen.getCursorScreenPoint();
    const [w, h] = win.getSize();
    // clamp 到工作区内：拖到屏幕边即停（下不超任务栏上方 BOTTOM_MARGIN）
    const c = clampToBounds(moveDrag.origX + (cur.x - moveDrag.startX), moveDrag.origY + (cur.y - moveDrag.startY), w, h);
    win.setBounds({ x: c.x, y: c.y, width: w, height: h });
    return;
  }
  if (!resizing) return;
  const cur = screen.getCursorScreenPoint().x;
  const dx = cur - resizing.startX;
  const { origX, origW, edge } = resizing;
  const minW = 180;
  const [, h] = win.getSize();
  const [, y] = win.getPosition(); // getPosition() 返回 [x, y]；丢弃 x，取真正的 y（修 C1：原 [y] 把 x 赋给 y 导致 resize 时窗口飞到屏幕底部）
  if (edge === 'right') {
    const w = Math.max(minW, origW + dx);
    win.setBounds({ x: origX, y, width: w, height: h });
  } else {
    const w = Math.max(minW, origW - dx);
    const nx = origX + (origW - w);
    win.setBounds({ x: nx, y, width: w, height: h });
  }
}, 16);

// Task 7：任意位置拖动 + cornerSnap（靠近屏幕左/右/上边 SNAP_PX 内吸附）
const SNAP_PX = 8;
function applyCornerSnap(x, y, w, h) {
  if (!cfg.window.cornerSnap) return { x, y };
  const d = screen.getDisplayMatching({ x, y, width: w, height: h }).workArea;
  // 左/右吸附
  if (Math.abs(x - d.x) < SNAP_PX) x = d.x;
  else if (Math.abs((x + w) - (d.x + d.width)) < SNAP_PX) x = d.x + d.width - w;
  // 上吸附
  if (Math.abs(y - d.y) < SNAP_PX) y = d.y;
  return { x, y };
}

// 浮窗底距任务栏的余量：横条不贴任务栏（视觉间距 + 防下方接触不良）。
const BOTTOM_MARGIN = 8;
/** 把窗口位置 clamp 到工作区内：左/右/上不超屏幕，下不超任务栏上方 BOTTOM_MARGIN。供拖动限制（JS 轮询 + 原生 moved）。 */
function clampToBounds(x, y, w, h) {
  const wa = screen.getDisplayMatching({ x, y, width: w, height: h }).workArea;
  const maxX = wa.x + wa.width - w;
  const maxY = wa.y + wa.height - BOTTOM_MARGIN - h; // 下：浮窗底 ≤ 任务栏上方 BOTTOM_MARGIN
  return { x: Math.max(wa.x, Math.min(x, maxX)), y: Math.max(wa.y, Math.min(y, maxY)) };
}
// 右键菜单（按 sessionId 生效；sid 可为 null = 空白处右键）
ipcMain.on('ccmon:action', (_e, name, sid) => {
  if (name === 'resize-end') { resizing = null; return; }
  if (name === 'drag-start') {
    // 横杠 JS 拖动开始：记光标起点 + 窗口原位，16ms 轮询按 Δx/Δy setBounds；dragging=true 冻结 auto-height
    if (!win) return;
    const cur = screen.getCursorScreenPoint();
    const [x, y] = win.getPosition();
    moveDrag = { startX: cur.x, startY: cur.y, origX: x, origY: y };
    dragging = true;
    return;
  }
  if (name === 'drag-end') {
    // JS 拖动不走原生 moved 事件，手动补 cornerSnap（靠近屏幕左/右/上边 SNAP_PX 内吸附一次）
    moveDrag = null;
    dragging = false;
    if (win && cfg.window.cornerSnap) {
      const [x, y] = win.getPosition();
      const [w, h] = win.getSize();
      const p = applyCornerSnap(x, y, w, h);
      if (p.x !== x || p.y !== y) win.setBounds({ x: p.x, y: p.y, width: w, height: h });
    }
    return;
  }
  if (name === 'context-menu') {
    const s = sid ? currentSessions.get(sid) : null;
    const menu = Menu.buildFromTemplate([
      { label: '跳转终端窗口', enabled: !!s, click: () => { if (s) focusSessionById(sid); } },
      { label: '打开工作目录', enabled: !!(s && s.cwd), click: () => { if (s && s.cwd) shell.openPath(s.cwd); } },
      { label: '在此目录启动 Claude', enabled: !!(s && s.cwd),
        click: () => { if (s && s.cwd) launchClaudeInCwd(s.cwd, cfg.launch && cfg.launch.model); } },
      { label: '隐藏卡片区', click: () => { if (win) win.hide(); } },
    ]);
    menu.popup();
  }
});

app.whenReady().then(() => {
  createWindow();
  buildTray();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
// 关窗已 hide（托盘驻留），此处不退出。
app.on('window-all-closed', () => { /* 托盘驻留，不 quit */ });
