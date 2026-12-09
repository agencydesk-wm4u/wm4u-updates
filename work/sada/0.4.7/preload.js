const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  lic: { get: () => ipcRenderer.invoke('lic:get'), activate: k => ipcRenderer.invoke('lic:activate', k), refresh: () => ipcRenderer.invoke('lic:refresh') },
  win: { min: () => ipcRenderer.invoke('win:min'), max: () => ipcRenderer.invoke('win:max'), close: () => ipcRenderer.invoke('win:close') },
  data: { get: () => ipcRenderer.invoke('data:get'), save: d => ipcRenderer.invoke('data:save', d) },
  app: { version: () => ipcRenderer.invoke('app:version') },
  upd: { check: () => ipcRenderer.invoke('upd:check'), last: () => ipcRenderer.invoke('upd:last'),
    openDownload: u => ipcRenderer.invoke('upd:openDownload', u), openFolder: () => ipcRenderer.invoke('upd:openFolder'),
    log: () => ipcRenderer.invoke('upd:log') },
  acc: {
    check: id => ipcRenderer.invoke('acc:check', id),
    login: id => ipcRenderer.invoke('acc:login', id),
    onSess: cb => ipcRenderer.on('acc:sess', (_e, p) => cb(p))
  },
  media: { pick: kind => ipcRenderer.invoke('media:pick', kind) },
  fb: { fetch: (accountId, kind, page) => ipcRenderer.invoke('fb:fetch', { accountId, kind, page }), onProgress: cb => ipcRenderer.on('fb:progress', (_e, p) => cb(p)) },
  groups: { stats: () => ipcRenderer.invoke('groups:stats') },
  finder: { search: (accountId, keyword, page) => ipcRenderer.invoke('finder:search', { accountId, keyword, page }), export: p => ipcRenderer.invoke('finder:export', p) },
  report: { runs: () => ipcRenderer.invoke('report:runs'), exportCsv: id => ipcRenderer.invoke('report:export', id), image: () => ipcRenderer.invoke('report:image') },
  run: {
    start: () => ipcRenderer.invoke('run:start'), pause: () => ipcRenderer.invoke('run:pause'),
    resume: () => ipcRenderer.invoke('run:resume'), stop: () => ipcRenderer.invoke('run:stop'),
    reset: () => ipcRenderer.invoke('run:reset'), status: () => ipcRenderer.invoke('run:status'),
    plan: () => ipcRenderer.invoke('run:plan'),
    onStatus: cb => ipcRenderer.on('run:status', (_e, st) => cb(st))
  }
});
