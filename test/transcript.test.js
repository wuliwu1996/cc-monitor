const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { encodeCwd, createTail, parseLine, currentFile, lastOutput, usage, roundStartTimestamp, lastEventTimestamp, currentTool, appendEntries, lastPrompt, firstPromptFromFile, activityDelta, accumulateActivity, isUserMessage } = require('../src/core/transcript');

test('encodeCwd 盘符/空格/中文 → 连字符，不折叠不转小写', () => {
  assert.strictEqual(encodeCwd('E:\\codes\\Windows Claude Code Monitor'), 'E--codes-Windows-Claude-Code-Monitor');
  assert.strictEqual(encodeCwd('H:\\大模型性能测试脚本开发'), 'H-------------');
  assert.strictEqual(encodeCwd('C:\\a\\\\b'), 'C--a--b');
});

test('parseLine 合法行返回对象，坏行返回 null', () => {
  assert.strictEqual(parseLine('not json'), null);
  assert.strictEqual(parseLine('{"a":1}').a, 1);
});

test('createTail 增量读取已存在文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-tail-'));
  const f = path.join(dir, 'x.jsonl');
  fs.writeFileSync(f, '{"n":1}\n{"n":2}\n');
  const tail = createTail(f);
  const r1 = tail.readNew();
  assert.strictEqual(r1.length, 2);
  assert.strictEqual(r1[0].n, 1);
  assert.strictEqual(tail.readNew().length, 0); // 无新增
  fs.appendFileSync(f, '{"n":3}\n');
  const r2 = tail.readNew();
  assert.strictEqual(r2.length, 1);
  assert.strictEqual(r2[0].n, 3);
});

test('createTail 尾行写到一半时缓冲，下次补全', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-half-'));
  const f = path.join(dir, 'h.jsonl');
  fs.writeFileSync(f, '{"n":1}\n{"n":2'); // 无尾换行 → 残行
  const tail = createTail(f);
  const r1 = tail.readNew();
  assert.strictEqual(r1.length, 1); // 只拿到第一行
  fs.appendFileSync(f, '}\n');
  const r2 = tail.readNew();
  assert.strictEqual(r2.length, 1);
  assert.strictEqual(r2[0].n, 2);
});

test('createTail 文件被截断(size<offset)→重置重读', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-trunc-'));
  const f = path.join(dir, 't.jsonl');
  fs.writeFileSync(f, '{"n":1}\n{"n":2}\n{"n":3}\n');
  const tail = createTail(f);
  tail.readNew(); // offset 推到末尾
  // 截断为更短内容
  fs.writeFileSync(f, '{"n":99}\n');
  const r = tail.readNew();
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].n, 99);
});

test('createTail 不存在的文件返回空', () => {
  const tail = createTail(path.join(os.tmpdir(), 'ccmon-nofile-9999'));
  assert.strictEqual(tail.readNew().length, 0);
});

test('Tail.readNew 正常追加 → truncated=false', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-trunc-false-'));
  const f = path.join(dir, 'n.jsonl');
  fs.writeFileSync(f, '{"n":1}\n');
  const tail = createTail(f);
  tail.readNew();
  assert.strictEqual(tail.truncated, false);
  fs.appendFileSync(f, '{"n":2}\n');
  tail.readNew();
  assert.strictEqual(tail.truncated, false);
});

test('Tail.readNew 截断(size<offset) → truncated=true', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-trunc-true-'));
  const f = path.join(dir, 't.jsonl');
  fs.writeFileSync(f, '{"n":1}\n{"n":2}\n{"n":3}\n');
  const tail = createTail(f);
  tail.readNew();                 // offset 推到末尾
  fs.writeFileSync(f, '{"n":99}\n'); // 截断为更短内容
  tail.readNew();
  assert.strictEqual(tail.truncated, true);
});

const FILE_EDIT = { type: 'assistant', isSidechain: false, timestamp: '2026-07-06T10:00:02.000Z',
  message: { model: 'GLM-5.2', role: 'assistant', stop_reason: 'tool_use',
    content: [ { type: 'tool_use', name: 'Edit', input: { file_path: 'C:\\proj\\UserService.java' } } ],
    usage: { input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 50, cache_read_input_tokens: 1000 } } };
const FINAL_TEXT = { type: 'assistant', isSidechain: false, timestamp: '2026-07-06T10:00:03.000Z',
  message: { model: 'GLM-5.2', role: 'assistant', stop_reason: 'end_turn',
    content: [ { type: 'text', text: 'Refactored UserService to use DI.' } ],
    usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 1100 } } };
const SIDECHAIN = { type: 'assistant', isSidechain: true, timestamp: '2026-07-06T10:00:01.000Z',
  message: { model: 'GLM-5.2', content: [ { type: 'tool_use', name: 'Edit', input: { file_path: 'IGNORE.java' } } ] } };
const TOOL_RESULT = { type: 'user', uuid: 'tr', timestamp: '2026-07-06T10:00:02.500Z',
  message: { role: 'user', content: [ { type: 'tool_result', tool_use_id: 'x' } ] } };
const REAL_USER = { type: 'user', uuid: 'ru', timestamp: '2026-07-06T10:00:00.000Z',
  message: { role: 'user', content: '请重构 UserService' } };

const ENTRIES = [REAL_USER, SIDECHAIN, TOOL_RESULT, FILE_EDIT, FINAL_TEXT];

test('currentFile 取最新非 sidechain 的 Edit/Write/Read tool_use', () => {
  assert.strictEqual(currentFile(ENTRIES), 'C:\\proj\\UserService.java');
});

test('currentFile 忽略 sidechain', () => {
  assert.strictEqual(currentFile([SIDECHAIN, REAL_USER]), null);
});

test('currentFile 空数组返回 null', () => {
  assert.strictEqual(currentFile([]), null);
});

test('lastOutput 取最后非 sidechain assistant 的 text 块', () => {
  assert.strictEqual(lastOutput(ENTRIES), 'Refactored UserService to use DI.');
});

test('lastOutput 无 assistant text 返回空串', () => {
  assert.strictEqual(lastOutput([REAL_USER]), '');
});

test('usage 求和最后非 sidechain assistant 的 tokens', () => {
  const u = usage(ENTRIES);
  assert.ok(u);
  assert.strictEqual(u.model, 'GLM-5.2');
  // input120 + cache_read1100 = 1220（不含 output，output 不占当前上下文）
  assert.strictEqual(u.used, 1220);
});

test('usage 无 assistant 返回 null', () => {
  assert.strictEqual(usage([REAL_USER]), null);
});

test('roundStartTimestamp 取最后一条真实 user 输入(字符串 content)', () => {
  const ts = roundStartTimestamp(ENTRIES);
  assert.strictEqual(ts, Date.parse('2026-07-06T10:00:00.000Z'));
});

test('roundStartTimestamp 忽略 tool_result(数组 content)', () => {
  assert.strictEqual(roundStartTimestamp([TOOL_RESULT]), null);
});

test('lastEventTimestamp 取最后一条 user/assistant 的 timestamp', () => {
  // ENTRIES 末尾是 FINAL_TEXT(assistant, 10:00:03)
  assert.strictEqual(lastEventTimestamp(ENTRIES), Date.parse('2026-07-06T10:00:03.000Z'));
});

test('lastEventTimestamp 忽略 last-prompt 元数据（CC 内部写入、非会话推进；即便 timestamp 更晚也不取）', () => {
  const lp = { type: 'last-prompt', lastPrompt: '最新提问', timestamp: '2026-07-06T10:00:09.000Z' };
  assert.strictEqual(lastEventTimestamp([...ENTRIES, lp]), Date.parse('2026-07-06T10:00:03.000Z'));
});

test('lastEventTimestamp 只有 last-prompt 元数据 → null', () => {
  assert.strictEqual(lastEventTimestamp([{ type: 'last-prompt', lastPrompt: 'x', timestamp: '2026-07-06T10:00:09.000Z' }]), null);
});

test('lastEventTimestamp 空 / null → null', () => {
  assert.strictEqual(lastEventTimestamp([]), null);
  assert.strictEqual(lastEventTimestamp(null), null);
});

test('currentFile 多个并行 tool_use 取最后一个', () => {
  const entries = [{
    type: 'assistant', isSidechain: false, message: { model: 'M', content: [
      { type: 'tool_use', name: 'Read', input: { file_path: 'A.java' } },
      { type: 'tool_use', name: 'Edit', input: { file_path: 'B.java' } },
    ] },
  }];
  assert.strictEqual(currentFile(entries), 'B.java');
});

test('currentTool Edit → ✎ Editing + file basename', () => {
  const t = currentTool([FILE_EDIT]);
  assert.strictEqual(t.name, 'Edit');
  assert.strictEqual(t.icon, '✎');
  assert.strictEqual(t.verb, 'Editing');
  assert.ok(t.detail.includes('UserService.java'), `detail=${t.detail}`);
});

test('currentTool Read → 📖 Reading', () => {
  const entries = [{ type: 'assistant', isSidechain: false, message: { content: [
    { type: 'tool_use', name: 'Read', input: { file_path: 'C:\\proj\\config.js' } } ] } }];
  const t = currentTool(entries);
  assert.strictEqual(t.icon, '📖');
  assert.strictEqual(t.verb, 'Reading');
  assert.strictEqual(t.detail, 'config.js');
});

test('currentTool Bash → ⌘ + command 超长截断到 80', () => {
  const entries = [{ type: 'assistant', isSidechain: false, message: { content: [
    { type: 'tool_use', name: 'Bash', input: { command: 'echo ' + 'x'.repeat(100) } } ] } }];
  const t = currentTool(entries);
  assert.strictEqual(t.icon, '⌘');
  assert.strictEqual(t.verb, 'Bash');
  assert.ok(t.detail.endsWith('…'), `detail=${t.detail}`);             // 超长 → 截断加 …
  assert.ok(t.detail.length <= 80, `detail.length=${t.detail.length}`); // truncateDetail(_, 80)
});

test('currentTool 未知 tool → · + name, detail 空', () => {
  const entries = [{ type: 'assistant', isSidechain: false, message: { content: [
    { type: 'tool_use', name: 'WeirdTool', input: {} } ] } }];
  const t = currentTool(entries);
  assert.strictEqual(t.icon, '·');
  assert.strictEqual(t.verb, 'WeirdTool');
  assert.strictEqual(t.detail, '');
});

test('currentTool 无 tool_use → null', () => {
  assert.strictEqual(currentTool([REAL_USER]), null);
  assert.strictEqual(currentTool([]), null);
});

test('currentTool 忽略 sidechain', () => {
  assert.strictEqual(currentTool([SIDECHAIN]), null);
});

test('appendEntries 累积追加', () => {
  assert.deepStrictEqual(appendEntries([1, 2], [3, 4]), [1, 2, 3, 4]);
});
test('appendEntries 超过 cap 截尾保留最新', () => {
  assert.deepStrictEqual(appendEntries([1, 2, 3], [4, 5], 3), [3, 4, 5]);
});
test('appendEntries 空 prev / 空 next 容错', () => {
  assert.deepStrictEqual(appendEntries(null, [1]), [1]);
  assert.deepStrictEqual(appendEntries([1], null), [1]);
});

const LAST_PROMPT_1 = { type: 'last-prompt', lastPrompt: '帮我修登录bug', leafUuid: 'a', sessionId: 's1' };
const LAST_PROMPT_2 = { type: 'last-prompt', lastPrompt: '再加个注册页', leafUuid: 'b', sessionId: 's1' };

test('lastPrompt 取最后一条 last-prompt 的 lastPrompt', () => {
  assert.strictEqual(lastPrompt([REAL_USER, LAST_PROMPT_1, LAST_PROMPT_2]), '再加个注册页');
});

test('lastPrompt 只有 assistant/tool 无 last-prompt → 空串', () => {
  assert.strictEqual(lastPrompt(ENTRIES), '');
});

test('lastPrompt 空数组 → 空串', () => {
  assert.strictEqual(lastPrompt([]), '');
});

test('firstPromptFromFile 取第一条 last-prompt（短路，不读后续）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-fp-'));
  const f = path.join(dir, 't.jsonl');
  fs.writeFileSync(f, [
    JSON.stringify({ type: 'user', message: { content: 'hi' } }),
    JSON.stringify({ type: 'last-prompt', lastPrompt: '初始问题' }),
    JSON.stringify({ type: 'assistant', message: { content: [] } }),
    JSON.stringify({ type: 'last-prompt', lastPrompt: '最新问题' }),
    '',
  ].join('\n'));
  assert.strictEqual(firstPromptFromFile(f), '初始问题');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('firstPromptFromFile 无 last-prompt 行 → 空串', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-fp2-'));
  const f = path.join(dir, 't.jsonl');
  fs.writeFileSync(f, JSON.stringify({ type: 'user' }) + '\n');
  assert.strictEqual(firstPromptFromFile(f), '');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('firstPromptFromFile 文件不存在 → 空串（不抛错）', () => {
  assert.strictEqual(firstPromptFromFile(path.join(os.tmpdir(), 'ccmon-fp-nope-9999.jsonl')), '');
});

test('firstPromptFromFile 首条 last-prompt 无文本(仅 leafUuid 占位) → 跳过取下一个有文本的', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmon-fp3-'));
  const f = path.join(dir, 't.jsonl');
  fs.writeFileSync(f, [
    JSON.stringify({ type: 'last-prompt', leafUuid: 'x', sessionId: 's' }), // CC 首条占位：无 lastPrompt 字段
    JSON.stringify({ type: 'last-prompt', lastPrompt: '真正的初始问题' }),
    '',
  ].join('\n'));
  assert.strictEqual(firstPromptFromFile(f), '真正的初始问题');
  fs.rmSync(dir, { recursive: true, force: true });
});

// === isUserMessage：真实用户对话判定（content 为字符串的 user entry）===
test('isUserMessage：user + 字符串 content → true', () => {
  assert.strictEqual(isUserMessage({ type: 'user', message: { content: '请重构' } }), true);
});
test('isUserMessage：user + 数组 content(tool_result) → false', () => {
  assert.strictEqual(isUserMessage({ type: 'user', message: { content: [{ type: 'tool_result' }] } }), false);
});
test('isUserMessage：assistant → false', () => {
  assert.strictEqual(isUserMessage({ type: 'assistant', message: { content: 'x' } }), false);
});
test('isUserMessage：缺 message / 非 user / 缺 content → false', () => {
  assert.strictEqual(isUserMessage({ type: 'user' }), false);
  assert.strictEqual(isUserMessage({ type: 'last-prompt', lastPrompt: 'x' }), false);
  assert.strictEqual(isUserMessage({ type: 'user', message: {} }), false);
  assert.strictEqual(isUserMessage(null), false);
});

// === activityDelta：会话规模净增量 ===
test('activityDelta 复用 ENTRIES：cache_read 不计、sidechain 不计入对话轮次', () => {
  const d = activityDelta(ENTRIES);
  assert.strictEqual(d.tokens, 320); // FILE_EDIT 170(100in+50创+20out) + FINAL_TEXT 150(120in+30out)；cache_read 1000/1100 不计
  assert.strictEqual(d.rounds, 1);   // 仅 REAL_USER（字符串 user）一条；TOOL_RESULT 数组不计、assistant 不计
  assert.strictEqual(d.tools, 2);    // SIDECHAIN 的 Edit + FILE_EDIT 的 Edit
});

test('activityDelta 计入 sidechain entry 的 token 与 tool_use（锁定含子代理约束）', () => {
  const sideWithUsage = { type: 'assistant', isSidechain: true,
    message: { model: 'M',
      usage: { input_tokens: 7, output_tokens: 3, cache_creation_input_tokens: 0, cache_read_input_tokens: 100 },
      content: [{ type: 'tool_use', name: 'Read', input: {} }] } };
  const d = activityDelta([sideWithUsage]);
  assert.strictEqual(d.tokens, 10);   // 7+3，cache_read 100 不计
  assert.strictEqual(d.tools, 1);     // sidechain 的 tool_use 计入
  assert.strictEqual(d.rounds, 0);    // sidechain 不计轮
});

test('activityDelta 缺 usage 的 assistant 行：token 计 0、tools 仍计、rounds 为 0（无 user 对话）', () => {
  const e = [{ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash' }] } }];
  const d = activityDelta(e);
  assert.strictEqual(d.tokens, 0);
  assert.strictEqual(d.rounds, 0);   // 只有 assistant、无 user 文本消息
  assert.strictEqual(d.tools, 1);
});

test('activityDelta 单条 assistant 多 tool_use 块累加（rounds 为 0：无 user）', () => {
  const e = [{ type: 'assistant', message: { usage: { input_tokens: 10, output_tokens: 5 }, content: [
    { type: 'tool_use', name: 'Read' }, { type: 'tool_use', name: 'Edit' } ] } }];
  const d = activityDelta(e);
  assert.strictEqual(d.tokens, 15);
  assert.strictEqual(d.tools, 2);
  assert.strictEqual(d.rounds, 0);
});

test('activityDelta 多轮 user 文本消息累加 rounds、tokens/tools 为 0', () => {
  const e = [
    { type: 'user', message: { content: '第一个问题' } },
    { type: 'assistant', message: { usage: { input_tokens: 5, output_tokens: 5 }, content: [] } },
    { type: 'user', message: { content: '第二个问题' } },
  ];
  const d = activityDelta(e);
  assert.strictEqual(d.rounds, 2);   // 两条字符串 user
  assert.strictEqual(d.tokens, 10);  // 仅 assistant 那条
  assert.strictEqual(d.tools, 0);
});

test('activityDelta tool_result(数组 content)不计 rounds', () => {
  const e = [{ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x' }] } }];
  assert.strictEqual(activityDelta(e).rounds, 0);
});

test('activityDelta sidechain 的 user 文本消息不计 rounds', () => {
  const e = [{ type: 'user', isSidechain: true, message: { content: '子代理里的提问' } }];
  assert.strictEqual(activityDelta(e).rounds, 0);
});

test('activityDelta 空数组 / null 返回 {0,0,0}', () => {
  assert.deepStrictEqual(activityDelta([]), { tokens: 0, rounds: 0, tools: 0 });
  assert.deepStrictEqual(activityDelta(null), { tokens: 0, rounds: 0, tools: 0 });
});

// === accumulateActivity：累加器（含截断重置） ===
test('accumulateActivity 正常累加', () => {
  assert.deepStrictEqual(
    accumulateActivity({ tokens: 100, rounds: 2, tools: 3 }, { tokens: 50, rounds: 1, tools: 2 }, false),
    { tokens: 150, rounds: 3, tools: 5 });
});

test('accumulateActivity 截断时丢弃 prev、从 0 重算', () => {
  assert.deepStrictEqual(
    accumulateActivity({ tokens: 999, rounds: 9, tools: 9 }, { tokens: 50, rounds: 1, tools: 2 }, true),
    { tokens: 50, rounds: 1, tools: 2 });
});
