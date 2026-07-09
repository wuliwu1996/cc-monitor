const test = require('node:test');
const assert = require('node:assert');
const { psQuote, sanitizeModel, buildLaunchCommand } = require('../src/core/launch');

test('psQuote 普通路径', () => {
  assert.strictEqual(psQuote('E:\\proj'), "'E:\\proj'");
});

test('psQuote 含单引号 → 双单引号转义', () => {
  assert.strictEqual(psQuote("D:\\bob's"), "'D:\\bob''s'");
});

test('psQuote null/空 → 空引号串', () => {
  assert.strictEqual(psQuote(null), "''");
  assert.strictEqual(psQuote(''), "''");
});

test('sanitizeModel 合法名 → 原样', () => {
  assert.strictEqual(sanitizeModel('opus'), 'opus');
  assert.strictEqual(sanitizeModel('claude-sonnet-5'), 'claude-sonnet-5');
});

test('sanitizeModel 非法/空 → 回退 opus', () => {
  assert.strictEqual(sanitizeModel('opus; rm -rf x'), 'opus');
  assert.strictEqual(sanitizeModel('a b'), 'opus');
  assert.strictEqual(sanitizeModel(undefined), 'opus');
  assert.strictEqual(sanitizeModel(''), 'opus');
});

test('buildLaunchCommand 普通路径', () => {
  assert.strictEqual(buildLaunchCommand('E:\\proj', 'opus'),
    "Set-Location -LiteralPath 'E:\\proj'; claude --dangerously-skip-permissions --model opus");
});

test('buildLaunchCommand 含空格路径（单引号包裹）', () => {
  assert.strictEqual(buildLaunchCommand('E:\\codes\\Windows Claude Code Monitor', 'opus'),
    "Set-Location -LiteralPath 'E:\\codes\\Windows Claude Code Monitor'; claude --dangerously-skip-permissions --model opus");
});

test('buildLaunchCommand 含单引号路径（转义）', () => {
  assert.strictEqual(buildLaunchCommand("D:\\bob's", 'opus'),
    "Set-Location -LiteralPath 'D:\\bob''s'; claude --dangerously-skip-permissions --model opus");
});

test('buildLaunchCommand 中文路径', () => {
  assert.strictEqual(buildLaunchCommand('E:\\项目\\测试', 'opus'),
    "Set-Location -LiteralPath 'E:\\项目\\测试'; claude --dangerously-skip-permissions --model opus");
});

test('buildLaunchCommand UNC 路径', () => {
  assert.strictEqual(buildLaunchCommand('\\\\server\\share\\dir', 'opus'),
    "Set-Location -LiteralPath '\\\\server\\share\\dir'; claude --dangerously-skip-permissions --model opus");
});

test('buildLaunchCommand 注入模型名 → 回退 opus', () => {
  assert.strictEqual(buildLaunchCommand('E:\\proj', 'opus; rm -rf x'),
    "Set-Location -LiteralPath 'E:\\proj'; claude --dangerously-skip-permissions --model opus");
});
