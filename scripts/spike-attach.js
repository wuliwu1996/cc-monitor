// Phase 0 探针（纯 AttachThreadInput，不发 ALT → 不弹开始菜单）：
// 验证「最新 CC pid → 父链 powershell 宿主 → MainWindowHandle → AttachThreadInput+SetForegroundWindow」能否真正前置。
// 用法：node scripts/spike-attach.js          （自动取 updatedAt 最新的 CC session）
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const HOSTS = new Set([
  'powershell.exe', 'pwsh.exe', 'windowsterminal.exe',
  'cmd.exe', 'conhost.exe', 'openconsole.exe', 'code.exe',
]);

function ps(script) {
  return execFileSync('powershell.exe', ['-NoProfile', '-Command', script], {
    windowsHide: true, timeout: 6000, encoding: 'utf8',
  });
}

// 1) 进程父子表
const out = ps('Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Csv -NoTypeInformation');
const tree = new Map();
for (const ln of out.trim().split(/\r?\n/).slice(1)) {
  const m = /^"(\d+)","(\d+)","([^"]+)"/.exec(ln.trim());
  if (m) tree.set(+m[1], { ppid: +m[2], name: m[3] });
}
console.log(`进程表: ${tree.size} 个`);

// 2) 最新 CC session pid（按 updatedAt）
const sessDir = path.join(os.homedir(), '.claude', 'sessions');
const files = fs.readdirSync(sessDir).filter(f => /^\d+\.json$/.test(f));
const pidOf = {};
for (const f of files) {
  try { pidOf[f.replace(/\.json$/, '')] = JSON.parse(fs.readFileSync(path.join(sessDir, f), 'utf8')).updatedAt || 0; }
  catch { pidOf[f.replace(/\.json$/, '')] = 0; }
}
const ccPid = +files.map(f => f.replace(/\.json$/, ''))
  .sort((a, b) => (pidOf[a] || 0) - (pidOf[b] || 0)).pop();
console.log('最新 CC pid:', ccPid);

// 3) 沿父链找宿主
let cur = ccPid, host = null;
const visited = new Set();
while (tree.has(cur) && !visited.has(cur)) {
  visited.add(cur);
  const info = tree.get(cur);
  if (HOSTS.has(info.name.toLowerCase())) { host = { hostPid: cur, hostName: info.name }; break; }
  cur = info.ppid;
}
if (!host) { console.log('未找到终端宿主'); process.exit(0); }
console.log('宿主:', JSON.stringify(host));

// 4) AttachThreadInput 激活（无 ALT，无开始菜单副作用）
const activateScript = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public class U {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int n);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
}
"@
$h = (Get-Process -Id ${host.hostPid} -ErrorAction SilentlyContinue).MainWindowHandle
if ($h -eq 0) { Write-Output "hwnd=0（无可见窗口）"; exit }
$beforeFg = [U]::GetForegroundWindow()
$myTid = [U]::GetCurrentThreadId()
$fgTid = [U]::GetWindowThreadProcessId($beforeFg, [ref]([uint32]0))
[U]::AttachThreadInput($myTid, $fgTid, $true)
[U]::ShowWindowAsync($h, 9)
[U]::SetForegroundWindow($h)
[U]::AttachThreadInput($myTid, $fgTid, $false)
Start-Sleep -Milliseconds 250
$afterFg = [U]::GetForegroundWindow()
Write-Output "hwnd=$h before=$beforeFg after=$afterFg match=$($afterFg -eq $h)"
`;
console.log('=== 激活（AttachThreadInput，无 ALT）===');
console.log(ps(activateScript).trim());
