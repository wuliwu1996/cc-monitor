// @ts-check
// ccmon 安装器（v1 零侵入：不改 settings.json、不挂 hook）
// 用法： npm run install-ccmon            生成 ~/ccmon.bat 启动器
//       npm run install-ccmon -- --uninstall   移除启动器
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DEFAULT_CONFIG } = require('../src/core/config');

const ROOT = path.join(__dirname, '..');
const mode = process.argv[2];

if (mode === '--uninstall') {
  const bat = path.join(os.homedir(), 'ccmon.bat');
  if (fs.existsSync(bat)) fs.unlinkSync(bat);
  console.log('已移除启动器 ccmon.bat（config/ccmon.json 保留以便记忆位置）。');
  process.exit(0);
}

// 1) 确保 config 存在（缺则用 DEFAULT_CONFIG 生成）
const cfgDir = path.join(ROOT, 'config');
fs.mkdirSync(cfgDir, { recursive: true });
const cfgPath = path.join(cfgDir, 'ccmon.json');
if (!fs.existsSync(cfgPath)) {
  fs.writeFileSync(cfgPath, JSON.stringify(DEFAULT_CONFIG, null, 2), 'utf8');
  console.log('已生成默认 config/ccmon.json');
}

// 2) 生成启动器（指向 npm start）
const bat = path.join(os.homedir(), 'ccmon.bat');
fs.writeFileSync(bat, `@echo off\r\ncd /d "${ROOT}"\r\nnpm start\r\n`, 'utf8');
console.log(`安装完成。启动器：${bat}`);
console.log('v1 零侵入：未修改 settings.json、未挂 hook。');
