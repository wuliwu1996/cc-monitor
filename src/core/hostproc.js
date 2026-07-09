// @ts-check

/** 终端宿主进程名集合（小写）。命中即视为承载 CC 的终端窗口宿主。 */
const TERMINAL_HOSTS = new Set([
  'powershell.exe', 'pwsh.exe',
  'windowsterminal.exe',
  'cmd.exe', 'conhost.exe', 'openconsole.exe',
  'code.exe',
  'wezterm-gui.exe', 'alacritty.exe', 'tabby.exe',
]);

/**
 * 沿父链上溯找终端宿主（纯逻辑，可单测）。
 * @param {number} pid            起始 pid（通常是 CC 的 node 进程）
 * @param {Map<number,{ppid:number,name:string}>} procs   pid → {父pid, 进程名}
 * @param {Set<string>} [hosts=TERMINAL_HOSTS]  小写宿主名集合
 * @returns {{hostPid:number, hostName:string, chain:number[]} | null}
 */
function pickHostFromTree(pid, procs, hosts = TERMINAL_HOSTS) {
  let cur = pid;
  const chain = [pid];
  const visited = new Set();
  while (procs.has(cur) && !visited.has(cur)) {
    visited.add(cur);
    const info = procs.get(cur);
    if (hosts.has(String(info.name).toLowerCase())) {
      return { hostPid: cur, hostName: info.name, chain };
    }
    cur = info.ppid;
    chain.push(cur);
  }
  return null;
}

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileP = promisify(execFile);

/** PowerShell 执行器：统一 -NoProfile / windowsHide / 超时 / 失败抛错。 */
function ps(script, timeoutMs = 5000) {
  return execFileP('powershell.exe', ['-NoProfile', '-Command', script],
    { windowsHide: true, timeout: timeoutMs, encoding: 'utf8' });
}

/**
 * 真实副作用：dump 进程父子表。
 * @returns {Promise<Map<number,{ppid:number,name:string}>>}
 */
async function fetchProcessTree() {
  const { stdout } = await ps('Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Csv -NoTypeInformation');
  const map = new Map();
  for (const ln of stdout.split(/\r?\n/).slice(1)) {
    const m = /^"(\d+)","(\d+)","([^"]*)"/.exec(ln.trim());
    if (m) map.set(+m[1], { ppid: +m[2], name: m[3] });
  }
  return map;
}

/**
 * 真实副作用：取某 pid 的主窗口句柄（0 = 无可见窗口）。
 * @param {number} pid
 * @returns {Promise<number>}
 */
async function fetchMainWindowHandle(pid) {
  const { stdout } = await ps(`(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).MainWindowHandle`);
  return parseInt((stdout || '').trim(), 10) || 0;
}

/**
 * 真实副作用：AttachThreadInput 双 attach（fg + target）+ ShowWindowAsync(SW_RESTORE)
 * + BringWindowToTop + SetForegroundWindow。不发 ALT（避免弹开始菜单副作用）。
 * 返回 GetForegroundWindow()===hwnd 视为成功。
 * 注：在「用户刚点了浮窗」的上下文（Electron 主进程为前台进程）下 SFW 合法、成功率高；
 *    spike 中 powershell 子进程非前台故可能 false（已在 Phase 0 记录）。
 * @param {number} hwnd
 * @returns {Promise<boolean>}
 */
async function setForeground(hwnd) {
  if (!hwnd) return false;
  const script = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public class U {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int n);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
}
"@
$h = [IntPtr]${hwnd}
$beforeFg = [U]::GetForegroundWindow()
$myTid = [U]::GetCurrentThreadId()
$fgTid = [U]::GetWindowThreadProcessId($beforeFg, [ref]([uint32]0))
$targetTid = [U]::GetWindowThreadProcessId($h, [ref]([uint32]0))
[U]::AttachThreadInput($myTid, $fgTid, $true)
[U]::AttachThreadInput($myTid, $targetTid, $true)
[U]::ShowWindowAsync($h, 9)
[U]::BringWindowToTop($h)
[U]::SetForegroundWindow($h)
[U]::AttachThreadInput($myTid, $targetTid, $false)
[U]::AttachThreadInput($myTid, $fgTid, $false)
Start-Sleep -Milliseconds 200
[Int64]([U]::GetForegroundWindow())
`;
  const { stdout } = await ps(script, 3000);
  return parseInt((stdout || '').trim(), 10) === hwnd;
}

/**
 * 编排：CC pid → 宿主 → hwnd。原语可注入便于单测。
 * @param {number} ccPid
 * @param {{fetchProcessTree?:Function, fetchMainWindowHandle?:Function}} [deps]
 * @returns {Promise<{hostPid:number,hostName:string,hwnd:number,chain:number[]}|null>}
 */
async function resolveHost(ccPid, deps = {}) {
  const getTree = deps.fetchProcessTree || fetchProcessTree;
  const getHwnd = deps.fetchMainWindowHandle || fetchMainWindowHandle;
  const tree = await getTree();
  const hit = pickHostFromTree(ccPid, tree);
  if (!hit) return null;
  let hwnd = 0;
  try { hwnd = await getHwnd(hit.hostPid); } catch { hwnd = 0; }
  return { hostPid: hit.hostPid, hostName: hit.hostName, hwnd, chain: hit.chain };
}

/**
 * 编排：激活窗口。原语可注入便于单测。
 * @param {number} hwnd
 * @param {{setForeground?:Function}} [deps]
 * @returns {Promise<boolean>}
 */
async function activate(hwnd, deps = {}) {
  const fg = deps.setForeground || setForeground;
  return fg(hwnd);
}

module.exports = { TERMINAL_HOSTS, pickHostFromTree,
  fetchProcessTree, fetchMainWindowHandle, setForeground, resolveHost, activate };
