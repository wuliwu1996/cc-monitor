// @ts-check

/** 不可激活的 shell/系统进程（沿父链上溯时跳过，避免把资源管理器当跳转目标）。 */
const SKIP_HOSTS = new Set([
  'explorer.exe', 'system', 'smss.exe', 'csrss.exe', 'services.exe',
  'wininit.exe', 'winlogon.exe', 'lsass.exe', 'svchost.exe',
]);

/**
 * 沿 ppid 上溯找首个「有可见窗口 且 非 shell」的进程（回退路径）。
 * 场景：CC 的直接宿主是 cmd.exe（被 Obsidian/VSCode/Tabby 内嵌，hwnd=0），
 *       需继续上溯到 Obsidian.exe（hwnd 非 0）才能跳转。
 * @param {number} startPid  起始 pid（通常是 pickHostFromTree 命中的宿主）
 * @param {Map<number,{ppid:number,name:string}>} tree
 * @param {(pid:number) => Promise<number>} fetchMainWindowHandle
 * @returns {Promise<{hwnd:number, hostPid:number, hostName:string} | null>}
 */
async function findActivatableHwnd(startPid, tree, fetchMainWindowHandle) {
  let cur = startPid;
  const visited = new Set();
  while (tree.has(cur) && !visited.has(cur)) {
    visited.add(cur);
    const info = tree.get(cur);
    if (info && !SKIP_HOSTS.has(String(info.name).toLowerCase())) {
      let hwnd = 0;
      try { hwnd = await fetchMainWindowHandle(cur); } catch { hwnd = 0; }
      if (hwnd) return { hwnd, hostPid: cur, hostName: info.name };
    }
    cur = info.ppid;
  }
  return null;
}

/**
 * 跳转编排：sessionId → 前置对应终端窗口。依赖全部注入，便于单测。
 * 流程：取 session → hostCache(TTL) → 缺则 resolveHost → 宿主 hwnd=0 时沿 ppid 回退 → activate → 失败删缓存。
 * @param {string} sid
 * @param {{
 *   currentSessions: Map<string, any>,
 *   hostCache: Map<number, any>,
 *   resolveHost: (ccPid:number) => Promise<any>,
 *   fetchProcessTree: () => Promise<Map<number,{ppid:number,name:string}>>,
 *   fetchMainWindowHandle: (pid:number) => Promise<number>,
 *   activate: (hwnd:number) => Promise<boolean>,
 *   now?: () => number,
 * }} deps
 * @returns {Promise<boolean>}
 */
async function focusSessionById(sid, deps) {
  const s = deps.currentSessions.get(sid);
  if (!s) return false;
  const now = (deps.now || Date.now)();
  const TTL = 5000;
  let hit = deps.hostCache.get(s.pid);
  if (!hit || now - hit.resolvedAt > TTL) {
    try { hit = await deps.resolveHost(s.pid); } catch { hit = null; }
    if (hit) deps.hostCache.set(s.pid, { ...hit, resolvedAt: now });
  }
  let hwnd = hit && hit.hwnd;
  // 回退：宿主无窗口 → 沿 ppid 上溯找可激活窗口（跳过 explorer 等）
  if (!hwnd && hit) {
    let tree;
    try { tree = await deps.fetchProcessTree(); } catch { tree = new Map(); }
    const found = await findActivatableHwnd(hit.hostPid, tree, deps.fetchMainWindowHandle);
    if (found) {
      hwnd = found.hwnd;
      deps.hostCache.set(s.pid, {
        hostPid: found.hostPid, hostName: found.hostName, hwnd,
        chain: hit.chain, resolvedAt: now,
      });
    }
  }
  if (!hwnd) return false;
  let ok = false;
  try { ok = await deps.activate(hwnd); } catch { ok = false; }
  if (!ok && hit) deps.hostCache.delete(s.pid);
  return ok;
}

module.exports = { focusSessionById, findActivatableHwnd, SKIP_HOSTS };
