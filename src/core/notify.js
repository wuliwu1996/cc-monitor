// @ts-check

/**
 * 判断某时刻是否在免打扰时段。
 * quietHours 形如 "22:00-08:00"（跨午夜）或 "09:00-12:00"（不跨）或 ""（禁用）。
 * @param {string} quietHours
 * @param {number} nowMs
 * @returns {boolean}
 */
function inQuietHours(quietHours, nowMs) {
  if (!quietHours || !quietHours.includes('-')) return false;
  const [s, e] = quietHours.split('-').map(parseHHMM);
  if (s == null || e == null) return false;
  const d = new Date(nowMs);
  const cur = d.getHours() * 60 + d.getMinutes();
  return s < e ? (cur >= s && cur < e)   // 不跨午夜
              : (cur >= s || cur < e);   // 跨午夜
}

function parseHHMM(x) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(x).trim());
  return m ? (+m[1]) * 60 + (+m[2]) : null;
}

/**
 * 决定某事件类型在当前配置/时间下应否播放提示音（纯逻辑）。
 * @param {'done'|'error'} kind
 * @param {import('./types').NotifyConfig} cfg
 * @param {number} nowMs
 * @returns {boolean}
 */
function decideNotify(kind, cfg, nowMs) {
  if (inQuietHours(cfg.quietHours, nowMs)) return false;
  if (kind === 'done') return !!cfg.soundOnDone;
  if (kind === 'error') return !!cfg.soundOnError;
  return false;
}

module.exports = { decideNotify, inQuietHours };
