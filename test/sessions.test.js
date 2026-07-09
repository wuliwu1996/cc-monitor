const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { parseSessionFile, listSessions, readSession, pickActive, watchSessions, isAlive, isAliveSession, sortByUpdatedDesc } = require('../src/core/sessions');

function tmpSessionsDir(fixture) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-sess-'));
  fs.writeFileSync(path.join(dir, '100.json'), JSON.stringify(fixture));
  return dir;
}

test('parseSessionFile 解析合法 pid 文件', () => {
  const dir = tmpSessionsDir({ pid: 100, sessionId: 's1', cwd: 'C:\\x', status: 'busy', updatedAt: 1, statusUpdatedAt: 1, startedAt: 0, version: '2.1.199', kind: 'interactive', name: 'a' });
  const s = parseSessionFile(path.join(dir, '100.json'));
  assert.strictEqual(s.pid, 100);
  assert.strictEqual(s.status, 'busy');
});

test('parseSessionFile 坏文件返回 null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-bad-'));
  const f = path.join(dir, 'bad.json');
  fs.writeFileSync(f, '{不是合法json');
  assert.strictEqual(parseSessionFile(f), null);
});

test('listSessions 列出 .json 且过滤隐藏文件，跳过坏文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-list-'));
  fs.writeFileSync(path.join(dir, '1.json'), JSON.stringify({ pid: 1, status: 'idle', updatedAt: 10 }));
  fs.writeFileSync(path.join(dir, '2.json'), JSON.stringify({ pid: 2, status: 'busy', updatedAt: 20 }));
  fs.writeFileSync(path.join(dir, '.hidden.json'), JSON.stringify({ pid: 9 }));
  fs.writeFileSync(path.join(dir, 'broken.json'), 'xxx');
  const list = listSessions(dir);
  assert.strictEqual(list.length, 2);
  assert.deepStrictEqual(list.map(s => s.pid).sort(), [1, 2]);
});

test('listSessions 目录不存在返回空数组', () => {
  assert.deepStrictEqual(listSessions(path.join(os.tmpdir(), 'ccmon-nope-9999')), []);
});

test('readSession 按 pid 读取', () => {
  const dir = tmpSessionsDir({ pid: 100, status: 'busy', updatedAt: 5 });
  assert.strictEqual(readSession(100, dir).status, 'busy');
  assert.strictEqual(readSession(999, dir), null);
});

test('pickActive 选 updatedAt 最大的', () => {
  const list = [
    { pid: 1, status: 'idle', updatedAt: 10 },
    { pid: 2, status: 'busy', updatedAt: 30 },
    { pid: 3, status: 'idle', updatedAt: 20 },
  ];
  assert.strictEqual(pickActive(list).pid, 2);
});

test('pickActive 空数组返回 null', () => {
  assert.strictEqual(pickActive([]), null);
});

// 进程名 = node.exe + updatedAt 新鲜 → 存活
test('isAliveSession node 进程且新鲜 → true', () => {
  const s = { pid: 100, updatedAt: Date.now(), startedAt: 0 };
  const deps = { processInfo: () => ({ name: 'node.exe', startedAtMs: null }) };
  assert.strictEqual(isAliveSession(s, deps), true);
});

// 进程名 = claude.exe（新版 CC 独立 exe 打包）+ 新鲜 → 存活
test('isAliveSession claude.exe 进程且新鲜 → true', () => {
  const s = { pid: 100, updatedAt: Date.now() };
  const deps = { processInfo: () => ({ name: 'claude.exe', startedAtMs: null }) };
  assert.strictEqual(isAliveSession(s, deps), true);
});

// PID 复用给非 node 进程 → 判死（消灭幽灵卡片的核心）
test('isAliveSession PID 被非 node 进程复用 → false', () => {
  const s = { pid: 100, updatedAt: Date.now() };
  const deps = { processInfo: () => ({ name: 'notepad.exe', startedAtMs: null }) };
  assert.strictEqual(isAliveSession(s, deps), false);
});

// 进程不存在 → false
test('isAliveSession 进程不存在 → false', () => {
  const s = { pid: 100, updatedAt: Date.now() };
  const deps = { processInfo: () => null };
  assert.strictEqual(isAliveSession(s, deps), false);
});

// 进程在但 updatedAt 过老（空闲会话）→ 仍活（不再用新鲜度误杀空闲 CC）
test('isAliveSession 进程在但 updatedAt 过老 → 仍活', () => {
  const s = { pid: 100, updatedAt: Date.now() - 11 * 60 * 1000 }; // 11 分钟前
  const deps = { processInfo: () => ({ name: 'node.exe' }) };
  assert.strictEqual(isAliveSession(s, deps), true);
});

// 启动时间不符（PID 复用给另一个 node）→ false（可选增强）
test('isAliveSession startedAt 不符 → false', () => {
  const s = { pid: 100, updatedAt: Date.now(), startedAt: 1000 };
  const deps = { processInfo: () => ({ name: 'node.exe', startedAtMs: 999999 }) };
  assert.strictEqual(isAliveSession(s, deps), false);
});

test('watchSessions 文件新增触发回调', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-watch-'));
  let fired = 0;
  const stop = watchSessions(dir, () => { fired++; });
  // 写入新会话文件触发 fs.watch
  fs.writeFileSync(path.join(dir, '500.json'), JSON.stringify({ pid: 500, status: 'busy', updatedAt: 1 }));
  await new Promise(r => setTimeout(r, 1000));
  stop();
  assert.ok(fired >= 1, `期望 fired>=1, 实际 ${fired}`);
});

test('sortByUpdatedDesc 按 updatedAt 倒序', () => {
  const r = sortByUpdatedDesc([
    { sessionId: 'a', updatedAt: 1 },
    { sessionId: 'b', updatedAt: 3 },
    { sessionId: 'c', updatedAt: 2 },
  ]);
  assert.deepEqual(r.map(s => s.sessionId), ['b', 'c', 'a']);
});

test('sortByUpdatedDesc null/undefined updatedAt 排末尾，不改变输入', () => {
  const input = [{ sessionId: 'a', updatedAt: 5 }, { sessionId: 'b', updatedAt: null }, { sessionId: 'c' }];
  const r = sortByUpdatedDesc(input);
  assert.deepEqual(r.map(s => s.sessionId), ['a', 'b', 'c']);
  assert.equal(input[0].sessionId, 'a'); // 未改变原数组
});

test('sortByUpdatedDesc 稳定：相同 updatedAt 保持原顺序', () => {
  const r = sortByUpdatedDesc([
    { sessionId: 'a', updatedAt: 1 },
    { sessionId: 'b', updatedAt: 1 },
  ]);
  assert.deepEqual(r.map(s => s.sessionId), ['a', 'b']);
});
