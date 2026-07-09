// @ts-check
// Phase 0：监听 CC sessions 文件，记录 status/waitingFor 变化序列到 stdout。
// 用法： node scripts/spike-status.js   （Ctrl-C 退出，把输出贴给分析）
const path = require('node:path');
const os = require('node:os');
const { listSessions, watchSessions } = require('../src/core/sessions');

const prev = new Map(); // pid -> "status|waitingFor"

function snapshot() {
  const sessions = listSessions();
  for (const s of sessions) {
    const key = `${s.status}|${s.waitingFor || ''}`;
    const old = prev.get(s.pid);
    if (old !== key) {
      prev.set(s.pid, key);
      const ts = new Date().toISOString();
      console.log(`[${ts}] pid=${s.pid} name=${s.name || '?'} status=${s.status} waitingFor=${s.waitingFor || '-'} statusUpdatedAt=${s.statusUpdatedAt} cwd=${s.cwd}`);
    }
  }
}

console.log('ccmon spike：监听 ~/.claude/sessions/*.json 的 status 变化。正常使用 CC 几分钟，Ctrl-C 退出。');
snapshot();
setInterval(snapshot, 300); // 兜底轮询（spike 不依赖 fs.watch 可靠性）
watchSessions(path.join(os.homedir(), '.claude', 'sessions'), snapshot);
