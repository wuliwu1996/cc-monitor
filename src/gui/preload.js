// @ts-check
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ccmon', {
  /** @param {(state: any) => void} cb */
  onState(cb) { ipcRenderer.on('ccmon:state', (_e, state) => cb(state)); },
  /** @param {(file: string) => void} cb */
  onSound(cb) { ipcRenderer.on('ccmon:sound', (_e, file) => cb(file)); },
  /** @param {() => void} cb */
  action(name, sid) { ipcRenderer.send('ccmon:action', name, sid); },
  /** 点击卡片跳转对应终端窗口。返回 main 侧 activate 结果。 */
  focusSession(sid) { return ipcRenderer.invoke('ccmon:focus-session', sid); },
  /** renderer 上报内容实测高度，主进程据此调整窗口高（自适应，不持久化 h）。 */
  autoHeight(h) { ipcRenderer.send('ccmon:auto-height', h); },
  /** 宽度 resize：edge 为 'left'|'right'；主进程用 screen.getCursorScreenPoint 持续计算。 */
  resize(edge) { ipcRenderer.send('ccmon:resize', edge); },
});
