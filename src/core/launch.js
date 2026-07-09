// @ts-check
const { spawn, execFileSync } = require('node:child_process');

/** PowerShell 单引号字符串转义：内部单引号 → 两个单引号。 */
function psQuote(s) {
  return "'" + String(s == null ? '' : s).replace(/'/g, "''") + "'";
}

/** 模型名白名单（防注入）：仅字母/数字/点/横线，否则回退 opus。 */
function sanitizeModel(model) {
  return /^[a-z0-9.\-]+$/i.test(String(model || '')) ? String(model) : 'opus';
}

/**
 * 构造 powershell -Command 脚本（纯函数）：切到 cwd 后跑 claude。
 * @param {string} cwd   工作目录
 * @param {string} model 模型名（经 sanitizeModel 校验）
 * @returns {string}
 */
function buildLaunchCommand(cwd, model) {
  const m = sanitizeModel(model);
  return `Set-Location -LiteralPath ${psQuote(cwd)}; claude --dangerously-skip-permissions --model ${m}`;
}

/**
 * 副作用：校验 claude 在 PATH，开新 powershell 窗口在 cwd 跑 claude。
 * @param {string} cwd
 * @param {string} model
 * @returns {boolean} 是否成功派生窗口
 */
function launchClaudeInCwd(cwd, model) {
  if (!cwd) return false;
  try {
    execFileSync('where.exe', ['claude'], { windowsHide: true, stdio: 'ignore' });
  } catch {
    console.warn(`[ccmon] claude 不在 PATH，取消在 ${cwd} 启动`);
    return false;
  }
  const script = buildLaunchCommand(cwd, model);
  const child = spawn('cmd.exe',
    ['/c', 'start', '""', 'powershell.exe', '-NoExit', '-NoProfile', '-Command', script],
    { detached: true, stdio: 'ignore', windowsHide: false });
  // detached+stdio:ignore+unref 下 spawn 异步 error 无监听器会升级为 uncaughtException 崩主进程；
  // cmd.exe 总在 System32 + where 已校验，触发概率极低，兜底吞掉并记 warn。
  child.on('error', (e) => console.warn('[ccmon] 启动 claude 窗口失败:', e.message));
  child.unref();
  return true;
}

module.exports = { psQuote, sanitizeModel, buildLaunchCommand, launchClaudeInCwd };
