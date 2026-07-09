const test = require('node:test');
const assert = require('node:assert');
const { pickHostFromTree, TERMINAL_HOSTS, resolveHost, activate } = require('../src/core/hostproc');

function tree(entries) {
  const m = new Map();
  for (const [pid, ppid, name] of entries) m.set(pid, { ppid, name });
  return m;
}

test('直接父是 powershell.exe → 命中', () => {
  const t = tree([[100, 10, 'node.exe'], [10, 1, 'powershell.exe'], [1, 0, 'explorer.exe']]);
  const r = pickHostFromTree(100, t);
  assert.equal(r.hostPid, 10);
  assert.equal(r.hostName, 'powershell.exe');
  assert.deepEqual(r.chain, [100, 10]);
});

test('中间有 cmd wrapper → cmd 命中（第一个终端宿主）', () => {
  const t = tree([[100, 50, 'node.exe'], [50, 10, 'cmd.exe'], [10, 1, 'powershell.exe'], [1, 0, 'explorer.exe']]);
  const r = pickHostFromTree(100, t);
  assert.equal(r.hostPid, 50);
  assert.equal(r.hostName, 'cmd.exe');
});

test('找不到终端宿主 → null', () => {
  const t = tree([[100, 10, 'node.exe'], [10, 1, 'svc.exe'], [1, 0, 'System']]);
  assert.equal(pickHostFromTree(100, t), null);
});

test('pid 不在表中 → null', () => {
  assert.equal(pickHostFromTree(999, tree([[1, 0, 'x']])), null);
});

test('大小写不敏感', () => {
  const t = tree([[100, 10, 'node.exe'], [10, 1, 'POWERSHELL.EXE'], [1, 0, 'explorer.exe']]);
  const r = pickHostFromTree(100, t);
  assert.equal(r.hostPid, 10);
});

test('链上有环不无限递归', () => {
  const t = tree([[100, 10, 'node.exe'], [10, 20, 'svc.exe'], [20, 10, 'svc2.exe']]);
  assert.equal(pickHostFromTree(100, t), null);
});

test('TERMINAL_HOSTS 含 powershell/pwsh/cmd/WindowsTerminal/Code', () => {
  for (const n of ['powershell.exe', 'pwsh.exe', 'cmd.exe', 'windowsterminal.exe', 'code.exe']) {
    assert.ok(TERMINAL_HOSTS.has(n), `缺 ${n}`);
  }
});

test('resolveHost 编排：取树 → pickHost → 取 hwnd', async () => {
  const tree = new Map([[100, { ppid: 10, name: 'node.exe' }], [10, { ppid: 1, name: 'powershell.exe' }]]);
  const deps = {
    fetchProcessTree: async () => tree,
    fetchMainWindowHandle: async (pid) => pid === 10 ? 4242 : 0,
  };
  const r = await resolveHost(100, deps);
  assert.equal(r.hostPid, 10);
  assert.equal(r.hwnd, 4242);
  assert.equal(r.hostName, 'powershell.exe');
});

test('resolveHost 无宿主 → null', async () => {
  const tree = new Map([[100, { ppid: 1, name: 'node.exe' }], [1, { ppid: 0, name: 'svc' }]]);
  const r = await resolveHost(100, { fetchProcessTree: async () => tree, fetchMainWindowHandle: async () => 1 });
  assert.equal(r, null);
});

test('resolveHost 宿主无窗口 → hwnd=0 但仍返回（由上层决定回退）', async () => {
  const tree = new Map([[100, { ppid: 10, name: 'node.exe' }], [10, { ppid: 1, name: 'powershell.exe' }]]);
  const r = await resolveHost(100, { fetchProcessTree: async () => tree, fetchMainWindowHandle: async () => 0 });
  assert.equal(r.hostPid, 10);
  assert.equal(r.hwnd, 0);
});

test('activate 调用 setForeground 原语并返回其结果', async () => {
  let called = 0;
  const ok = await activate(999, { setForeground: async (h) => { called++; return h === 999; } });
  assert.equal(called, 1);
  assert.equal(ok, true);
});

// === 幽灵卡片判别契约（真实 bug：CC 多层 claude.exe 衍生子进程也写 session 文件）===
// 真实用户任务：claude 直接挂在终端宿主(powershell)下 → 命中。
test('真实 CC 会话(claude→powershell→explorer) → 命中 powershell', () => {
  const t = tree([[12108, 12536, 'claude.exe'], [12536, 7460, 'powershell.exe'], [7460, 0, 'explorer.exe']]);
  const r = pickHostFromTree(12108, t);
  assert.equal(r && r.hostName, 'powershell.exe');
});

// CC 衍生子进程链：claude→claude→claude→… 整条父链无终端宿主 → null（幽灵，须过滤）。
test('CC 衍生子进程链(claude→claude→claude→explorer，无终端宿主) → null', () => {
  const t = tree([
    [20940, 21736, 'claude.exe'], [21736, 16116, 'claude.exe'],
    [16116, 5068, 'claude.exe'], [5068, 0, 'explorer.exe'],
  ]);
  assert.equal(pickHostFromTree(20940, t), null);
});

// 边界：父进程已退出（链断在 claude 上）→ 仍判 null（无终端可跳=幽灵/bg）。
test('父链断在 claude 上(父已退出) → null', () => {
  const t = tree([[20940, 99999, 'claude.exe']]); // 99999 不在表 = 已退出
  assert.equal(pickHostFromTree(20940, t), null);
});
