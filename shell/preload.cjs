const { contextBridge, ipcRenderer, webUtils } = require('electron')
// 화면이 onGoto 를 걸기 전에 온 자리는 붙들었다가 건넨다
let goto = null
let waiting = null
ipcRenderer.on('ade:goto', (_e, path) => { if (goto) goto(path); else waiting = path })
contextBridge.exposeInMainWorld('ade', {
  contract: 1,
  hide: () => ipcRenderer.send('ade:hide'),
  onGoto: (cb) => {
    goto = cb
    if (waiting !== null) cb(waiting)
    waiting = null
  },
  openExternal: (url) => ipcRenderer.send('ade:open', String(url)),
  // 끌어다 놓은 파일의 자리. 화면에서는 알 수 없다
  pathOf: (file) => webUtils.getPathForFile(file),
})
