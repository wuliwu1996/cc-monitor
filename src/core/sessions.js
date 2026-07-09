// @ts-check
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const DEFAULT_SESSIONS_DIR = () => path.join(os.homedir(), '.claude', 'sessions');

/**
 * @param {string} filePath
 * @returns {import('./types').SessionInfo | null}
 */
function parseSessionFile(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const obj = JSON.parse(raw);
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} [dir]
 * @returns {import('./types').SessionInfo[]}
 */
function listSessions(dir = DEFAULT_SESSIONS_DIR()) {
  if (!fs.existsSync(dir)) return [];
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names
    .filter(n => n.endsWith('.json') && !n.startsWith('.'))
    .map(n => parseSessionFile(path.join(dir, n)))
    .filter(Boolean);
}

/**
 * @param {number} pid
 * @param {string} [dir]
 * @returns {import('./types').SessionInfo | null}
 */
function readSession(pid, dir = DEFAULT_SESSIONS_DIR()) {
  return parseSessionFile(path.join(dir, `${pid}.json`));
}

/**
 * @param {import('./types').SessionInfo[]} sessions
 * @returns {import('./types').SessionInfo | null}
 */
function pickActive(sessions) {
  return sessions
    .filter(s => s && s.updatedAt != null)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
}

/**
 * 按 updatedAt 倒序返回新数组（null/undefined 排末尾，稳定）。
 * 多任务展示用：最近活跃的会话排在最上。
 * @param {import('./types').SessionInfo[]} sessions
 * @returns {import('./types').SessionInfo[]}
 */
function sortByUpdatedDesc(sessions) {
  return (sessions || []).slice().sort((a, b) => {
    const ua = a && a.updatedAt != null ? a.updatedAt : -Infinity;
    const ub = b && b.updatedAt != null ? b.updatedAt : -Infinity;
    return ub - ua;
  });
}

/**
 * 默认进程信息查询：tasklist 取 Image Name。返回 { name, startedAtMs } 或 null。
 * startedAtMs 默认 null（启动时间比对为可选增强，需要时由调用方注入带 PowerShell 的 processInfo）。
 * @param {number} pid
 * @returns {{ name: string, startedAtMs: number | null } | null}
 */
function defaultProcessInfo(pid) {
  try {
    const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV'],
      { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 3000 }).toString();
    // CSV 首行形如: "node.exe","1234","Console","0","123,456 K"
    const line = out.split('\n').find(l => l.includes(String(pid)));
    if (!line) return null;
    const cols = line.trim().split(',').map(c => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < 2 || cols[1] !== String(pid)) return null;
    return { name: (cols[0] || '').toLowerCase(), startedAtMs: null };
  } catch {
    return null;
  }
}

/** CC 进程名匹配：node.exe（旧版 node 脚本发行）或 claude.exe（新版独立 exe 打包）。 */
function isCcProcessName(name) {
  return /node|claude/i.test(name || '');
}

/**
 * 会话判活（联合校验，修复幽灵卡片）：
 *  1) updatedAt 新鲜度兜底（防 session JSON 残留）
 *  2) 进程存在 + Image Name 是 CC 进程（node/claude，防 PID 复用给无关进程如 notepad/svchost）
 *  3) 可选：进程启动时间与 session.startedAt 比对（防 PID 复用给另一个 CC）
 * @param {{ pid:number, updatedAt?:number, startedAt?:number } | null} session
 * @param {{ processInfo?: (pid:number) => {{name:string, startedAtMs?:number}|null} }} [deps]
 * @param {{ staleMs?: number, startedSlackMs?: number }} [opts]
 * @returns {boolean}
 */
function isAliveSession(session, deps, opts) {
  if (!session || session.pid == null) return false;
  const slack = (opts && opts.startedSlackMs) != null ? opts.startedSlackMs : 3000;
  // 进程名校验是唯一锚点：进程存在且 Image Name 是 CC（node/claude）。
  // 不再用 updatedAt 新鲜度——空闲但活的会话会被误杀（用户反馈：CC 还在却显示无会话）。
  const info = (deps && deps.processInfo || defaultProcessInfo)(session.pid);
  if (!info || !info.name || !isCcProcessName(info.name)) return false;
  // 3) 可选启动时间比对
  if (session.startedAt != null && info.startedAtMs != null
      && Math.abs(info.startedAtMs - session.startedAt) > slack) return false;
  return true;
}

/**
 * 兼容旧接口：仅按 pid 判活（不做进程名校验）。仅供过渡/测试，新代码请用 isAliveSession。
 * @param {number} pid
 * @returns {boolean}
 */
function isAlive(pid) {
  return !!defaultProcessInfo(pid);
}

/**
 * 监听 sessions 目录变化。fs.watch 在 Windows 可能丢事件，
 * 由调用方配合周期 reconcile（见 main.js）兜底。
 * @param {string} dir
 * @param {() => void} cb
 * @returns {() => void} stopWatch
 */
function watchSessions(dir, cb) {
  let watcher;
  try {
    watcher = fs.watch(dir, { persistent: false }, () => cb());
  } catch {
    watcher = null;
  }
  return () => { try { watcher && watcher.close(); } catch {} };
}

module.exports = { parseSessionFile, listSessions, readSession, pickActive, sortByUpdatedDesc,
  DEFAULT_SESSIONS_DIR, isAlive, isAliveSession, watchSessions };
