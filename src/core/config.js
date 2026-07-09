// @ts-check
const fs = require('node:fs');
const path = require('node:path');

/** @type {import('./types').Config} */
const DEFAULT_CONFIG = {
  window:  { opacity: 0.92, cornerSnap: true, mode: 'card',
             bounds: { x: null, y: null, w: 280, h: 200, displayId: null } },
  notify:  { soundOnDone: true, soundOnError: true, quietHours: '22:00-08:00',
             flashOnDone: 3, toastOnDone: true, toastOnError: true, toastOnPermission: true },
  display: { showContext: true, showModel: true, showProject: true, dirBadge: true, maxOutputChars: 80 },
  launch:  { model: 'opus' },
  poll:    { intervalMs: 400, reconcileMs: 2000 },
};

const DEFAULT_PATH = path.join(__dirname, '..', '..', 'config', 'ccmon.json');

function clone(x) { return JSON.parse(JSON.stringify(x)); }

/** 深合并 partial 到 base（仅对象递归，数组/标量直接覆盖） */
function merge(base, partial) {
  if (!partial || typeof partial !== 'object') return base;
  const out = clone(base);
  for (const k of Object.keys(partial)) {
    if (out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])
        && partial[k] && typeof partial[k] === 'object' && !Array.isArray(partial[k])) {
      out[k] = merge(out[k], partial[k]);
    } else {
      out[k] = clone(partial[k]);
    }
  }
  return out;
}

/**
 * @param {string} [filePath]
 * @returns {import('./types').Config}
 */
function load(filePath = DEFAULT_PATH) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const obj = JSON.parse(raw);
    return merge(DEFAULT_CONFIG, obj);
  } catch {
    return clone(DEFAULT_CONFIG);
  }
}

/**
 * @param {Partial<import('./types').Config>} partial
 * @param {string} [filePath]
 * @returns {import('./types').Config}
 */
function save(partial, filePath = DEFAULT_PATH) {
  const merged = merge(load(filePath), partial);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), 'utf8');
  fs.renameSync(tmp, filePath); // 原子写
  return merged;
}

module.exports = { load, save, DEFAULT_CONFIG };
