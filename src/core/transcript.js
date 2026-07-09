// @ts-check
const fs = require('node:fs');

/**
 * @param {string} cwd
 * @returns {string}
 */
function encodeCwd(cwd) {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}

/**
 * @param {string} raw
 * @returns {import('./types').ParsedEntry | null}
 */
function parseLine(raw) {
  try {
    const o = JSON.parse(raw);
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}

class Tail {
  /**
   * @param {string} filePath
   */
  constructor(filePath) {
    this.path = filePath;
    this.offset = 0;
    this.buf = '';
    this.truncated = false;
  }

  /**
   * @returns {import('./types').ParsedEntry[]}
   */
  readNew() {
    this.truncated = false;
    let st;
    try { st = fs.statSync(this.path); } catch { return []; }
    // 截断/清空：重置
    if (st.size < this.offset) { this.offset = 0; this.buf = ''; this.truncated = true; }
    if (st.size === this.offset) return [];
    const len = st.size - this.offset;
    const fd = fs.openSync(this.path, 'r');
    try {
      const chunk = Buffer.alloc(len);
      fs.readSync(fd, chunk, 0, len, this.offset);
      this.offset = st.size;
      this.buf += chunk.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
    const parts = this.buf.split('\n');
    this.buf = /** @type {string} */ (parts.pop()); // 最后一段若无换行 → 残行缓冲
    return parts.filter(Boolean).map(parseLine).filter(Boolean);
  }
}

/**
 * @param {string} filePath
 * @returns {Tail}
 */
function createTail(filePath) {
  return new Tail(filePath);
}

const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Read']);

/** 取所有非 sidechain assistant 行（保持原顺序） */
function realAssistants(entries) {
  return (entries || []).filter(e => e && e.type === 'assistant' && !e.isSidechain);
}

/** 是否为「真实用户对话」entry：type=user 且 content 为字符串（tool_result 是数组，自动排除）。 */
function isUserMessage(e) {
  return !!(e && e.type === 'user' && e.message && typeof e.message.content === 'string');
}

/**
 * @param {import('./types').ParsedEntry[]} entries
 * @returns {string | null}
 */
function currentFile(entries) {
  const as = realAssistants(entries);
  for (let i = as.length - 1; i >= 0; i--) {
    const blocks = (as[i].message && as[i].message.content) || [];
    for (let j = blocks.length - 1; j >= 0; j--) {
      const b = blocks[j];
      if (b && b.type === 'tool_use' && FILE_TOOLS.has(b.name) && b.input && b.input.file_path) {
        return String(b.input.file_path);
      }
    }
  }
  return null;
}

/**
 * @param {import('./types').ParsedEntry[]} entries
 * @returns {string}
 */
function lastOutput(entries) {
  const as = realAssistants(entries);
  for (let i = as.length - 1; i >= 0; i--) {
    const blocks = (as[i].message && as[i].message.content) || [];
    for (let j = blocks.length - 1; j >= 0; j--) {
      const b = blocks[j];
      if (b && b.type === 'text' && typeof b.text === 'string') return b.text;
    }
  }
  return '';
}

/**
 * @param {import('./types').ParsedEntry[]} entries
 * @returns {{ used: number, model: string } | null}
 */
function usage(entries) {
  const as = realAssistants(entries);
  if (as.length === 0) return null;
  const last = as[as.length - 1];
  const u = (last.message && last.message.usage) || {};
  // 已占上下文 = 该轮总输入（input + cache_creation + cache_read），不含 output
  // （output 是本轮生成、尚未进窗口）——与 CC 客户端的 context-left 算法一致
  const used = (u.input_tokens || 0)
    + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  return { used, model: (last.message && last.message.model) || '' };
}

/**
 * @param {import('./types').ParsedEntry[]} entries
 * @returns {number | null}
 */
function roundStartTimestamp(entries) {
  const users = (entries || []).filter(isUserMessage);
  for (let i = users.length - 1; i >= 0; i--) {
    if (users[i].timestamp) {
      const t = Date.parse(users[i].timestamp);
      if (!Number.isNaN(t)) return t;
    }
  }
  return null;
}

/**
 * 取最后一条「会话事件」(user/assistant) 的 timestamp——即 CC 本轮最后一次推进的时间。
 * 与 roundStartTimestamp 对称：从末尾向前找第一条 type∈{user,assistant} 且 timestamp 可解析的 entry。
 * - 排除 last-prompt（CC 内部写的元数据，非会话推进）；
 * - 不过滤 sidechain——子代理活动也是 CC 推进，应计入。
 * 卡片时钟 = lastEventTimestamp − roundStartTimestamp（纯 CC 事件时间，
 * CC 不写新事件即定格，不再用墙钟 Date.now() 外推 → 与 CC 自身时间一致）。
 * @param {import('./types').ParsedEntry[]} entries
 * @returns {number | null}
 */
function lastEventTimestamp(entries) {
  for (let i = (entries || []).length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e && (e.type === 'user' || e.type === 'assistant') && e.timestamp) {
      const t = Date.parse(e.timestamp);
      if (!Number.isNaN(t)) return t;
    }
  }
  return null;
}

// === 当前工具（中间执行过程，v1.1）===
const TOOL_META = {
  Edit: ['✎', 'Editing'], Write: ['✎', 'Writing'], MultiEdit: ['✎', 'Editing'],
  NotebookEdit: ['✎', 'Editing'], Read: ['📖', 'Reading'],
  Bash: ['⌘', 'Bash'], Grep: ['🔍', 'Searching'], Glob: ['🔍', 'Finding'],
  WebSearch: ['🌐', 'Searching web'], WebFetch: ['🌐', 'Fetching'],
  Task: ['🤖', 'Subagent'],
};

function basename(p) {
  const parts = String(p).split(/[\\/]/);
  return parts[parts.length - 1] || String(p);
}

function truncateDetail(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function toolDetail(name, input) {
  if (!input) return '';
  if (input.file_path) return truncateDetail(basename(input.file_path), 80);
  if (name === 'Bash' && input.command) return truncateDetail(input.command, 80);
  if (input.pattern) return truncateDetail(input.pattern, 80);
  if (input.query) return truncateDetail(input.query, 80);
  if (input.url) return truncateDetail(input.url, 80);
  if (input.description) return truncateDetail(input.description, 80);
  return '';
}

/**
 * 取最新非 sidechain tool_use，返回 { name, icon, verb, detail }。
 * detail 为 basename/截断版（单行显示；truncateDetail 统一截到 80 字符+'…'，CSS 再 ellipsis 适配窄卡）。
 * @param {import('./types').ParsedEntry[]} entries
 * @returns {{ name: string, icon: string, verb: string, detail: string } | null}
 */
function currentTool(entries) {
  const as = realAssistants(entries);
  for (let i = as.length - 1; i >= 0; i--) {
    const blocks = (as[i].message && as[i].message.content) || [];
    for (let j = blocks.length - 1; j >= 0; j--) {
      const b = blocks[j];
      if (b && b.type === 'tool_use' && b.name) {
        const meta = TOOL_META[b.name];
        return {
          name: b.name,
          icon: meta ? meta[0] : '·',
          verb: meta ? meta[1] : b.name,
          detail: toolDetail(b.name, b.input),
        };
      }
    }
  }
  return null;
}

/**
 * 取最新一条 last-prompt 元数据 entry 的 lastPrompt（CC 写的"最近一次用户提问"，
 * 即 PowerShell 标题栏显示的那句、卡片简介的数据源）。无则返回空串。
 * last-prompt 是 CC 写的元数据 entry，无 isSidechain 字段，按 type 取最新即可，
 * 不像 realAssistants 那样过滤 sidechain。
 * 受 appendEntries 的 cap=200 截尾约束（与 roundStartTimestamp 同），可接受。
 * @param {import('./types').ParsedEntry[]} entries
 * @returns {string}
 */
function lastPrompt(entries) {
  for (let i = (entries || []).length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e && e.type === 'last-prompt') return String(e.lastPrompt || '');
  }
  return '';
}

/**
 * 从 transcript 文件头读「初始问题」——逐行 parse，命中第一条 last-prompt 即返回短路。
 * 不依赖累积 entries，故不受 appendEntries cap=200 截尾影响（长会话也能取到首条提问）。
 * 每会话仅由 main.js 在首次 buildCard 时调用一次并缓存于 ctx。
 * @param {string} filePath
 * @returns {string}
 */
function firstPromptFromFile(filePath) {
  let raw;
  try { raw = fs.readFileSync(filePath, 'utf8'); } catch { return ''; }
  for (const ln of raw.split('\n')) {
    if (!ln) continue;
    try {
      const o = JSON.parse(ln);
      if (o && o.type === 'last-prompt' && o.lastPrompt) return String(o.lastPrompt);
    } catch { /* 跳过非 JSON 行 */ }
  }
  return '';
}

/**
 * 统计一段 entries 的会话规模净增量（供主进程增量累加；每次只喂 Tail.readNew() 的新增行）。
 * - tokens：含子代理，净口径 input + cache_creation + output（不含 cache_read，避免重复计算）
 * - tools：含子代理（tool_use 计数）
 * - rounds：对话轮次 = 主会话用户发送对话次数（content 为字符串的 user entry；不含 sidechain）
 * @param {import('./types').ParsedEntry[]} entries
 * @returns {{ tokens: number, rounds: number, tools: number }}
 */
function activityDelta(entries) {
  let tokens = 0, rounds = 0, tools = 0;
  for (const e of (entries || [])) {
    if (!e) continue;
    if (e.type === 'assistant') {
      const u = (e.message && e.message.usage) || {};
      tokens += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
      for (const b of ((e.message && e.message.content) || []))
        if (b && b.type === 'tool_use') tools++;
    } else if (isUserMessage(e) && !e.isSidechain) {
      rounds++;
    }
  }
  return { tokens, rounds, tools };
}

/**
 * 累加器：把 delta 累加到 prev。truncated=true（transcript 截断/轮转）时丢弃 prev、
 * 从 0 重算——因为 Tail 会重读全量，若继承旧 prev 会 double。
 * @param {{tokens:number,rounds:number,tools:number}} prev
 * @param {{tokens:number,rounds:number,tools:number}} delta
 * @param {boolean} truncated
 * @returns {{tokens:number,rounds:number,tools:number}}
 */
function accumulateActivity(prev, delta, truncated) {
  const base = truncated ? { tokens: 0, rounds: 0, tools: 0 } : prev;
  return {
    tokens: (base.tokens || 0) + delta.tokens,
    rounds: (base.rounds || 0) + delta.rounds,
    tools: (base.tools || 0) + delta.tools,
  };
}

/**
 * 累积 entries 缓冲：把增量 next 追加到 prev，超过 cap 则截尾保留最新。
 * 配合 currentTool/lastOutput/usage/roundStartTimestamp（均从末尾找最新），
 * 使卡片详情稳定显示最新值，不再因增量读取空数组而「一闪而过」。
 * @param {any[] | null} prev
 * @param {any[] | null} next
 * @param {number} [cap=200]
 * @returns {any[]}
 */
function appendEntries(prev, next, cap = 200) {
  const all = (prev || []).concat(next || []);
  return cap && all.length > cap ? all.slice(all.length - cap) : all;
}

module.exports = { encodeCwd, parseLine, createTail, Tail,
  currentFile, lastOutput, usage, roundStartTimestamp, lastEventTimestamp, currentTool, appendEntries, lastPrompt, firstPromptFromFile,
  activityDelta, accumulateActivity, isUserMessage };
