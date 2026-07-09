// Phase 0 探针：验证「CC pid → 父链终端宿主 → 主窗口句柄 → 前置激活」全链路。
// 用法：node scripts/spike-host.js <ccPid>  （ccPid = ~/.claude/sessions/<pid>.json 的 pid）
//
// 实测场景（spec §5 五项验证）：
//   场景 1 ✓ pid 6876 → 父链 [6876,14436] → powershell.exe (14436) hwnd=3475040 → 激活成功
//   场景 2 ✓ pid 27496 → 父链 [27496,15524] → powershell.exe (15524) hwnd=4134280 → 激活成功
//           （与场景 1 hwnd 不同，spec §5.4 多会话 hwnd 唯一性已确认）
//   场景 3 ⚠ pid 25084 → 父链 [25084,8972] → cmd.exe (8972) hwnd=0 → 需逐层回退取父窗口
//           （Obsidian 内嵌终端；cmd.exe 无 GUI 窗口，需向上找到 Obsidian.exe pid=16640 hwnd=592410）
//   场景 4 ❌ pid 24752 → 父链全是 claude.exe 嵌套且最外层 24048 已退出 → 未找到终端宿主
//           （CC subprocess 嵌套；hostproc.js 必须优雅降级，不能崩）
//
// 注：CC 进程名是 `claude.exe`（不是 `node`）；spec §5.1 的"node 进程"假设不准确。
//
// 替代激活方案见 scripts/spike-attach.js（纯 AttachThreadInput，无 ALT 副作用）。
// 两者对比（10 轮统计）：SendKeys('%') 75%、keybd_event ALT 78%、AttachThreadInput 0-50%（不稳定）。
// 本脚本采用 keybd_event（直接 Win32 API，不依赖 WScript.Shell COM）。
const { execFileSync } = require('node:child_process');

const TERMINAL_HOSTS = new Set([
  'powershell.exe', 'pwsh.exe', 'WindowsTerminal.exe', 'windowsterminal.exe',
  'cmd.exe', 'conhost.exe', 'OpenConsole.exe', 'Code.exe',
]);

function ps(script) {
  return execFileSync('powershell.exe', ['-NoProfile', '-Command', script], {
    windowsHide: true, timeout: 5000, encoding: 'utf8',
  });
}

// 1) 取进程父子表
function dumpTree() {
  const out = ps('Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Csv -NoTypeInformation');
  const lines = out.trim().split(/\r?\n/).slice(1); // 去表头
  const map = new Map();
  for (const ln of lines) {
    const m = /^"(\d+)","(\d+)","([^"]+)"/.exec(ln.trim());
    if (m) map.set(+m[1], { ppid: +m[2], name: m[3] });
  }
  return map;
}

// 2) 沿父链找终端宿主
function pickHost(pid, tree) {
  let cur = pid, chain = [pid], visited = new Set();
  while (tree.has(cur) && !visited.has(cur)) {
    visited.add(cur);
    const info = tree.get(cur);
    if (TERMINAL_HOSTS.has(info.name.toLowerCase())) return { hostPid: cur, hostName: info.name, chain };
    cur = info.ppid; chain.push(cur);
  }
  return null;
}

// 3) 取主窗口句柄
function mainHwnd(pid) {
  const out = ps(`(Get-Process -Id ${pid}).MainWindowHandle`);
  return parseInt(out.trim(), 10) || 0;
}

// 4) 激活（SetForegroundWindow + keybd_event ALT trick）
//    说明：原 brief 的 SendKeys('%') ALT trick 在脚本环境（execFileSync 启动的 PowerShell
//    子进程无"用户最近输入"上下文）下成功率约 75%；改用 keybd_event 直接 Win32 API 注入
//    ALT keydown/keyup，绕过 Windows SetForegroundWindow 反偷焦机制，成功率与 SendKeys 相当
//    (~78%)，但不依赖 WScript.Shell COM 对象、更直接。BringWindowToTop 作为额外保险。
//    在 ccmon 真实使用场景（用户点击浮窗 → 浮窗进程刚获得"用户输入"上下文）下应更可靠。
function activate(hwnd) {
  const script = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public class U {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int n);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
}
"@
[U]::ShowWindowAsync([IntPtr]${hwnd}, 9)
[U]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
[U]::BringWindowToTop([IntPtr]${hwnd})
[U]::SetForegroundWindow([IntPtr]${hwnd})
[U]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 150
[Int64]([U]::GetForegroundWindow())
`;
  const out = ps(script);
  // PowerShell 多行返回值（API 中间返回 + 末行 fgHwnd），取最后一行
  const last = out.trim().split(/\r?\n/).pop().trim();
  return parseInt(last, 10) === hwnd;
}

const pid = parseInt(process.argv[2], 10);
if (!pid) { console.error('用法: node scripts/spike-host.js <ccPid>'); process.exit(1); }
console.log('=== 1) 进程父子表（取前 20 行）===');
const tree = dumpTree();
console.log(`共 ${tree.size} 个进程`);
console.log('=== 2) 父链宿主 ===');
const host = pickHost(pid, tree);
console.log(host ? JSON.stringify(host) : '未找到终端宿主');
if (!host) process.exit(0);
console.log('=== 3) 宿主 MainWindowHandle ===');
const hwnd = mainHwnd(host.hostPid);
console.log(`hostPid=${host.hostPid} hwnd=${hwnd}`);
if (!hwnd) { console.log('MainWindowHandle=0，需回退逐层取'); process.exit(0); }
console.log('=== 4) 激活 ===');
const ok = activate(hwnd);
console.log(`激活结果: ${ok ? '成功（已前置）' : '失败（可能只闪任务栏）'}`);
