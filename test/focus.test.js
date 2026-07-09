const test = require('node:test');
const assert = require('node:assert');
const { focusSessionById, findActivatableHwnd, SKIP_HOSTS } = require('../src/core/focus');

function tree(entries) {
  const m = new Map();
  for (const [pid, ppid, name] of entries) m.set(pid, { ppid, name });
  return m;
}

test('findActivatableHwnd 沿 ppid 上溯找首个非0窗口（cmd.exe→Obsidian 内嵌场景）', async () => {
  // cmd.exe(50,hwnd=0) → Obsidian.exe(40,hwnd=592410) → explorer.exe(1)
  const t = tree([[50, 40, 'cmd.exe'], [40, 1, 'Obsidian.exe'], [1, 0, 'explorer.exe']]);
  const hwnds = { 50: 0, 40: 592410 };
  const r = await findActivatableHwnd(50, t, async (pid) => hwnds[pid] || 0);
  assert.equal(r.hwnd, 592410);
  assert.equal(r.hostPid, 40);
  assert.equal(r.hostName, 'Obsidian.exe');
});

test('findActivatableHwnd 跳过 explorer/system 等不可激活进程', async () => {
  const t = tree([[10, 1, 'explorer.exe'], [1, 0, 'system']]);
  const r = await findActivatableHwnd(10, t, async () => 999);
  assert.equal(r, null);
});

test('findActivatableHwnd startPid 自身有窗口 → 直接返回', async () => {
  const t = tree([[10, 1, 'powershell.exe']]);
  const r = await findActivatableHwnd(10, t, async (pid) => pid === 10 ? 1234 : 0);
  assert.equal(r.hwnd, 1234);
  assert.equal(r.hostPid, 10);
});

test('findActivatableHwnd 防环', async () => {
  const t = tree([[10, 20, 'a.exe'], [20, 10, 'b.exe']]);
  const r = await findActivatableHwnd(10, t, async () => 0);
  assert.equal(r, null);
});

test('SKIP_HOSTS 含 explorer/system/svchost 等', () => {
  for (const n of ['explorer.exe', 'system', 'svchost.exe', 'lsass.exe']) {
    assert.ok(SKIP_HOSTS.has(n), `缺 ${n}`);
  }
});

test('focusSessionById session 不存在 → false', async () => {
  const r = await focusSessionById('nope', {
    currentSessions: new Map(), hostCache: new Map(),
    resolveHost: async () => null, fetchProcessTree: async () => new Map(),
    fetchMainWindowHandle: async () => 0, activate: async () => true,
  });
  assert.equal(r, false);
});

test('focusSessionById hostCache 命中(TTL内,有hwnd) → 直接 activate，不重解析', async () => {
  const currentSessions = new Map([['s1', { pid: 100 }]]);
  const hostCache = new Map([[100, { hostPid: 10, hostName: 'powershell.exe', hwnd: 4242, resolvedAt: Date.now() }]]);
  let activated = 0;
  const r = await focusSessionById('s1', {
    currentSessions, hostCache,
    resolveHost: async () => { throw new Error('不该调 resolveHost'); },
    fetchProcessTree: async () => { throw new Error('不该调 fetchProcessTree'); },
    fetchMainWindowHandle: async () => { throw new Error('不该调 fetchMainWindowHandle'); },
    activate: async (h) => { activated++; return h === 4242; },
  });
  assert.equal(activated, 1);
  assert.equal(r, true);
});

test('focusSessionById 宿主 hwnd=0 → 沿 ppid 回退找窗口（C1 回归防护）', async () => {
  const currentSessions = new Map([['s1', { pid: 100 }]]);
  const hostCache = new Map();
  const t = tree([[50, 40, 'cmd.exe'], [40, 1, 'Obsidian.exe'], [1, 0, 'explorer.exe']]);
  let activatedHwnd = 0;
  const r = await focusSessionById('s1', {
    currentSessions, hostCache,
    resolveHost: async () => ({ hostPid: 50, hostName: 'cmd.exe', hwnd: 0, chain: [100, 50] }),
    fetchProcessTree: async () => t,
    fetchMainWindowHandle: async (pid) => pid === 40 ? 592410 : 0,
    activate: async (h) => { activatedHwnd = h; return true; },
  });
  assert.equal(activatedHwnd, 592410);
  assert.equal(r, true);
});

test('focusSessionById activate 失败 → 删 hostCache', async () => {
  const currentSessions = new Map([['s1', { pid: 100 }]]);
  const hostCache = new Map([[100, { hostPid: 10, hostName: 'powershell.exe', hwnd: 4242, resolvedAt: Date.now() }]]);
  const r = await focusSessionById('s1', {
    currentSessions, hostCache,
    resolveHost: async () => null, fetchProcessTree: async () => new Map(),
    fetchMainWindowHandle: async () => 0,
    activate: async () => false,
  });
  assert.equal(r, false);
  assert.equal(hostCache.has(100), false);
});

test('focusSessionById 无窗口 → false（不激活）', async () => {
  const currentSessions = new Map([['s1', { pid: 100 }]]);
  const hostCache = new Map();
  const r = await focusSessionById('s1', {
    currentSessions, hostCache,
    resolveHost: async () => ({ hostPid: 50, hostName: 'x', hwnd: 0, chain: [] }),
    fetchProcessTree: async () => new Map(),
    fetchMainWindowHandle: async () => 0,
    activate: async () => true,
  });
  assert.equal(r, false);
});
