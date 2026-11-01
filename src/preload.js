const { contextBridge, ipcRenderer } = require('electron');

const on = (channel, cb) => {
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('api', {
  ensureTools: () => ipcRenderer.invoke('tools:ensure'),
  parseUrl: (text) => ipcRenderer.invoke('url:parse', text),
  getInfo: (url) => ipcRenderer.invoke('info:get', url),
  startJob: (url, options) => ipcRenderer.invoke('job:start', { url, options }),
  cancelJob: () => ipcRenderer.send('job:cancel'),
  showFile: (file) => ipcRenderer.send('shell:show', file),
  historyList: () => ipcRenderer.invoke('history:list'),
  historyRemove: (id) => ipcRenderer.invoke('history:remove', id),
  historyClear: () => ipcRenderer.invoke('history:clear'),
  historyOpen: (id) => ipcRenderer.send('history:open', id),
  historyShow: (id) => ipcRenderer.invoke('history:show', id),
  hide: () => ipcRenderer.send('win:hide'),
  onOpen: (cb) => on('open', cb),
  onToolsProgress: (cb) => on('tools:progress', cb),
  onJobProgress: (cb) => on('job:progress', cb),
});
