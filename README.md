<h1 align="center">CC Monitor</h1>

<p align="center">
  An always-on-top, read-only status overlay for Claude Code on Windows.<br/>
  Windows 上 Claude Code 的常驻置顶状态浮窗 · 只读 · 零侵入
</p>

<p align="center">
  <a href="https://github.com/wuliwu1996/cc-monitor/blob/main/LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="#"><img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6.svg"></a>
  <a href="#"><img alt="Electron" src="https://img.shields.io/badge/Electron-33-47848F.svg"></a>
  <a href="#"><img alt="Zero intrusion" src="https://img.shields.io/badge/intrusion-zero-brightgreen.svg"></a>
  <a href="#"><img alt="No billing" src="https://img.shields.io/badge/billing-none-lightgrey.svg"></a>
</p>

<p align="center">
  <sub>
    📖 <a href="#-english">English</a>　·　<a href="#-中文文档">中文文档</a>
  </sub>
</p>

---

<p align="center">
  <img src="docs/screenshots/main.png" width="440" alt="Main view — multi-task cards" />
</p>
<p align="center">
  <img src="docs/screenshots/right-click-menu.png" width="440" alt="Card right-click menu" />
</p>

---

## 📖 English

### What is it

Claude Code runs inside a terminal. While a long task is running, there is no way to tell at a glance whether it is **working / waiting for your input / just finished / errored** without switching back to that terminal window. Constant window-switching breaks your flow.

CC Monitor is a tiny, **always-on-top, semi-transparent, frameless** floating window that **read-only** watches Claude Code's own state files and surfaces all of the above — flashing + sound + Windows native toast on **done / error / permission-needed**.

- **No billing / cost / token-price monitoring.**
- **Zero intrusion**: it never edits your `~/.claude/settings.json` and installs no hooks.

### Features

- **Six-state status** — Working / Done / Waiting / Waiting(permission) / Error / Stale, each with its own color and pulse.
- **Multi-task** — automatically lists every live Claude Code session as a card; sorted *intervention-first* then by recency.
- **Per-card info** — project · branch · model · current tool · round timer · session scale (Σ tokens · turns · tools) · last output.
- **Click a card** → focus that session's terminal window (`pid → parent terminal host → window handle → SetForegroundWindow`).
- **Right-click a card** → jump to terminal / open project dir / launch a new Claude in that dir / hide cards.
- **Tray** — left-click toggles show/hide; right-click menu; icon blinks while any session needs intervention.
- **One-shot "Stop blinking"** — silences the current intervention round, automatically re-arms on the next one.
- **Notifications** — flash frame + sound + native toast on done/error, gated by per-event toggles and quiet hours.
- **Windowing** — edge corner-snapping, width resize, auto-height (no scrollbar unless content overflows the screen), multi-display safe.
- **Portable single `.exe`** — no installer, no registry writes.

### Download & install

**Portable (recommended)**

Grab `ccmon-portable-<version>.exe` from [Releases](https://github.com/wuliwu1996/cc-monitor/releases), double-click, done. Config is stored at `%LOCALAPPDATA%\CCMonitor\ccmon.json`.

> The portable exe extracts to a temp dir at startup; that's why config lives in `userData` rather than next to the exe.

**From source**

```bash
git clone https://github.com/wuliwu1996/cc-monitor.git
cd cc-monitor
npm install        # pulls Electron (~100MB on first run)
npm start          # launch the overlay
```

Optional — generate a `~/ccmon.bat` launcher for source-mode use:

```bash
npm run install-ccmon                  # create launcher
npm run install-ccmon -- --uninstall   # remove it
```

### How it works

Read-only tails two existing Claude Code data sources. It instruments nothing and writes nothing shared — only its own config:

| Source | Used for |
|---|---|
| `~/.claude/sessions/<pid>.json` | `status` / `waitingFor`, session discovery, pid liveness |
| `~/.claude/projects/<enc-cwd>/<sid>.jsonl` | current file, last output, session scale, round timer, model |

`status` field (CC v2.1.199): `busy` / `idle` / `waiting` (`waitingFor="dialog open"` ⇒ permission). These fold into the six display states; the **`busy → idle` falling edge** fires the Done notification (with a short idle-settle confirmation to avoid step-gap flicker).

Path encoding: `cwd.replace(/[^A-Za-z0-9]/g, '-')` (no collapsing, no lowercasing). e.g. `E:\codes\foo bar` → `E--codes-foo-bar`.

### Configuration

Dev: `config/ccmon.json` · Portable: `%LOCALAPPDATA%\CCMonitor\ccmon.json`.

```jsonc
{
  "window":  { "opacity": 0.92, "cornerSnap": true, "bounds": { "w": 364 }, "mode": "card" },
  "notify":  { "soundOnDone": true, "soundOnError": true, "quietHours": "22:00-08:00",
               "flashOnDone": 3, "toastOnDone": true, "toastOnError": true, "toastOnPermission": true },
  "display": { "showContext": true, "showModel": true, "showProject": true, "maxOutputChars": 80 },
  "launch":  { "model": "opus" },
  "poll":    { "intervalMs": 400, "reconcileMs": 2000 }
}
```

| Key | Default | Meaning |
|---|---|---|
| `window.opacity` | `0.92` | Window opacity |
| `window.cornerSnap` | `true` | Snap to screen edges when dragging |
| `window.bounds.w` | `364` | Remembered width (**position is not persisted** — always opens top-right of the primary display) |
| `notify.flashOnDone` | `3` | Flash the taskbar N times on done |
| `notify.quietHours` | `"22:00-08:00"` | Suppress notifications in this local time window |
| `notify.soundOn*` / `toastOn*` | `true` | Per-event sound/toast toggles |
| `display.maxOutputChars` | `80` | Truncate last output to N chars |
| `launch.model` | `"opus"` | Model used by "Launch Claude in this dir" |
| `poll.intervalMs` / `reconcileMs` | `400` / `2000` | Poll interval / full-reconcile interval |

### Usage

- **Tray icon** — left-click toggles the overlay; right-click → show/hide, stop blinking, quit.
- **Move** — drag the top handle bar; auto-snaps within 8px of a screen edge.
- **Resize width** — drag the left/right edge.
- **Card click** — focus that session's terminal.
- **Card right-click** — jump to terminal / open project dir / launch Claude here / hide cards.

### Development

```
src/core/      pure Node logic (fs / fs.watch), no Electron dependency — unit-tested
src/gui/       Electron main / preload / renderer (HTML+CSS+JS)
test/          node:test unit tests
scripts/       status vocabulary spike + source-mode installer
docs/          screenshots
```

```bash
npm test            # core unit tests
npm run dist        # build the portable .exe (electron-builder)
npm run spike       # (optional) record CC's status vocabulary
```

Core logic lives in `src/core/*` as pure functions on purpose — keep it Electron-free and covered by `test/*`.

### Known limitations

- **Windows-only** — relies on Win32 focus APIs and PowerShell.
- Focus uses `SetForegroundWindow`, which is subject to the Windows foreground lock; occasionally a window only flashes the taskbar instead of coming forward.
- The portable single-exe config does **not** travel with the exe (it lives in `userData`).

### Roadmap

- StatusLine injection for an accurate context-window gauge.
- Pet mode (sprite/lottie six-state companion).

### Contributing

PRs welcome. Please match the existing pure-function style in `src/core/*` and add `node:test` cases in `test/*`.

### License

[MIT](LICENSE) © 2026 wuliwu1996

---

## 🇨🇳 中文文档

### 这是什么

Claude Code 跑在终端里。长任务进行时，不切回那个终端窗口，就无法一眼看出它**正在干活 / 在等你输入 / 这一轮刚完成 / 出错了**。频繁切窗打断别的工作流。

CC Monitor 是一个**永远置顶、半透明、无边框**的 Windows 小浮窗，**只读**地观察 Claude Code 自己实时落盘的状态文件，显示上述状态 + 当前文件 + 计时 + 会话规模 + 最后输出，并在**完成 / 出错 / 等待授权**时发出**闪烁 + 声音 + Windows 原生 toast**。

- **不含任何费用 / 计费 / token 价格监控。**
- **零侵入**：不改 `~/.claude/settings.json`、不挂 hook。

### 功能特性

- **六态状态** — Working（工作中）/ Done（完成）/ Waiting（等待输入）/ Waiting(permission)（需要授权）/ Error（出错）/ Stale（失活），各有专属颜色与脉冲。
- **多任务** — 自动列出全部存活 Claude Code 会话的卡片，按*需介入优先*再按最近活跃排序。
- **卡片信息** — 项目名 · 分支 · 模型 · 当前工具 · 本轮计时 · 会话规模（Σ token · 对话轮次 · 工具）· 最后输出。
- **点一张卡** → 前置对应终端窗口（`pid → 父链终端宿主 → 窗口句柄 → SetForegroundWindow`）。
- **右键某卡** → 跳转终端 / 打开工作目录 / 在此目录启动 Claude / 隐藏卡片区。
- **托盘** — 左键切换显示/隐藏；右键菜单；有会话需介入时图标闪烁。
- **一次性「停止闪烁」** — 抑制当前这轮介入提醒，下一轮介入自动恢复。
- **通知** — 完成/出错时闪 + 声音 + toast，受各开关与免打扰时段门控。
- **窗口行为** — 边缘吸附、宽度可调、高度自适应（不超屏不出滚动条）、多显示器安全。
- **便携单 `.exe`** — 免安装、不写注册表。

### 下载与安装

**便携版（推荐）**

从 [Releases](https://github.com/wuliwu1996/cc-monitor/releases) 下载 `ccmon-portable-<version>.exe`，双击即用。配置存于 `%LOCALAPPDATA%\CCMonitor\ccmon.json`。

> 便携 exe 启动时会解压到临时目录，故配置落在 `userData` 而非 exe 同目录。

**源码运行**

```bash
git clone https://github.com/wuliwu1996/cc-monitor.git
cd cc-monitor
npm install        # 装 Electron（首次约 100MB）
npm start          # 启动浮窗
```

可选 — 为源码态生成 `~/ccmon.bat` 启动器：

```bash
npm run install-ccmon                  # 生成启动器
npm run install-ccmon -- --uninstall   # 移除启动器
```

### 工作原理

只读 tail 两个 Claude Code 既定数据源。**不埋点、不写共享文件**（只写自身 config）：

| 数据源 | 用途 |
|---|---|
| `~/.claude/sessions/<pid>.json` | `status` / `waitingFor`、会话发现、pid 失活判定 |
| `~/.claude/projects/<enc-cwd>/<sid>.jsonl` | 当前文件、最后输出、会话规模、本轮计时、模型名 |

`status` 字段（CC v2.1.199）：`busy` / `idle` / `waiting`（`waitingFor="dialog open"` 即权限）。折叠为六态显示；**`busy → idle` 下降沿**触发完成通知（带短暂 idle 稳定确认，过滤多步任务步间隙抖动）。

路径编码：`cwd.replace(/[^A-Za-z0-9]/g, '-')`（不折叠、不转小写）。例 `E:\codes\foo bar` → `E--codes-foo-bar`。

### 配置

开发态：`config/ccmon.json` · 便携版：`%LOCALAPPDATA%\CCMonitor\ccmon.json`。

```jsonc
{
  "window":  { "opacity": 0.92, "cornerSnap": true, "bounds": { "w": 364 }, "mode": "card" },
  "notify":  { "soundOnDone": true, "soundOnError": true, "quietHours": "22:00-08:00",
               "flashOnDone": 3, "toastOnDone": true, "toastOnError": true, "toastOnPermission": true },
  "display": { "showContext": true, "showModel": true, "showProject": true, "maxOutputChars": 80 },
  "launch":  { "model": "opus" },
  "poll":    { "intervalMs": 400, "reconcileMs": 2000 }
}
```

| 键 | 默认值 | 含义 |
|---|---|---|
| `window.opacity` | `0.92` | 窗口透明度 |
| `window.cornerSnap` | `true` | 拖动时吸附屏幕边缘 |
| `window.bounds.w` | `364` | 记忆的宽度（**位置不记忆** — 每次启动固定主屏右上角） |
| `notify.flashOnDone` | `3` | 完成时任务栏闪烁次数 |
| `notify.quietHours` | `"22:00-08:00"` | 本地免打扰时段，抑制通知 |
| `notify.soundOn*` / `toastOn*` | `true` | 各事件声音/toast 开关 |
| `display.maxOutputChars` | `80` | 最后输出截断到 N 字符 |
| `launch.model` | `"opus"` | 「在此目录启动 Claude」使用的模型 |
| `poll.intervalMs` / `reconcileMs` | `400` / `2000` | 轮询间隔 / 全量 reconcile 间隔 |

### 使用

- **托盘图标** — 左键切换浮窗；右键 → 显示/隐藏、停止闪烁、退出。
- **移动** — 拖动顶部横杠手柄；靠近屏幕边缘 8px 内自动吸附。
- **调整宽度** — 拖动左/右边缘。
- **点卡片** — 前置该会话的终端。
- **右键卡片** — 跳转终端 / 打开工作目录 / 在此目录启动 Claude / 隐藏卡片区。

### 开发

```
src/core/      纯 Node 逻辑（fs / fs.watch），不依赖 Electron — 可单测
src/gui/       Electron 主进程 / preload / 渲染层（HTML+CSS+JS）
test/          node:test 单元测试
scripts/       status 词表探测 + 源码态安装器
docs/          截图
```

```bash
npm test            # core 单测
npm run dist        # 构建便携 .exe（electron-builder）
npm run spike       # （可选）探测 CC 的 status 字段词表
```

核心逻辑刻意放在 `src/core/*` 做成纯函数 —— 请保持其不依赖 Electron，并用 `test/*` 覆盖。

### 已知限制

- **仅支持 Windows** — 依赖 Win32 前置 API 与 PowerShell。
- 跳转依赖 `SetForegroundWindow`，受 Windows 前台锁约束；个别情况下窗口可能只闪任务栏而未真正前置。
- 便携单 exe 的配置**不随 exe 拷贝**（落在 `userData`）。

### 后续规划

- StatusLine 注入，获得精确的 context window 用量。
- 宠物模式（sprite/lottie 六态形象）。

### 贡献

欢迎 PR。请遵循 `src/core/*` 现有的纯函数风格，并在 `test/*` 补 `node:test` 用例。

### 许可证

[MIT](LICENSE) © 2026 wuliwu1996
