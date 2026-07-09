const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { load, save, DEFAULT_CONFIG } = require('../src/core/config');

test('DEFAULT_CONFIG 含必要键', () => {
  assert.strictEqual(DEFAULT_CONFIG.window.opacity, 0.92);
  assert.strictEqual(DEFAULT_CONFIG.poll.intervalMs, 400);
});

test('load 不存在的文件 → 返回默认值深拷贝', () => {
  const c = load(path.join(os.tmpdir(), 'ccmon-no-9999.json'));
  assert.deepStrictEqual(c, DEFAULT_CONFIG);
});

test('load 坏 JSON → 返回默认值', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-cfg-')), 'bad.json');
  fs.writeFileSync(f, '{坏');
  assert.deepStrictEqual(load(f), DEFAULT_CONFIG);
});

test('save 合并 partial 并原子写', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-cfg-')), 'c.json');
  const r = save({ window: { opacity: 0.5 } }, f);
  assert.strictEqual(r.window.opacity, 0.5);
  // 落盘且可读回
  const readBack = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.strictEqual(readBack.window.opacity, 0.5);
});

test('save→load 往返一致', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-cfg-')), 'c.json');
  save({ window: { bounds: { x: 10, y: 20, w: 280, h: 200, displayId: 0 } } }, f);
  const c = load(f);
  assert.strictEqual(c.window.bounds.x, 10);
});

function tmpCfgFile() {
  return path.join(os.tmpdir(), `ccmon-cfg-${process.pid}-${Math.floor(Math.random() * 1e9)}.json`);
}

test('DEFAULT_CONFIG.display 含 showProject=true', () => {
  assert.strictEqual(DEFAULT_CONFIG.display.showProject, true);
});

test('DEFAULT_CONFIG.display 含 dirBadge=true', () => {
  assert.strictEqual(DEFAULT_CONFIG.display.dirBadge, true);
});

test('load 缺 showProject 的旧配置 → 回退默认 true（用户值保留）', () => {
  const p = tmpCfgFile();
  fs.writeFileSync(p, JSON.stringify({ display: { showContext: false } }), 'utf8');
  const cfg = load(p);
  assert.strictEqual(cfg.display.showProject, true);
  assert.strictEqual(cfg.display.showContext, false);
  fs.unlinkSync(p);
});

test('save 往返 showProject', () => {
  const p = tmpCfgFile();
  save({ display: { showProject: false } }, p);
  assert.strictEqual(load(p).display.showProject, false);
  fs.unlinkSync(p);
});
