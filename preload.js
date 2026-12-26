const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nova', {
  config: {
    get: () => ipcRenderer.invoke('config:get'),
    set: (key, value) => ipcRenderer.invoke('config:set', key, value),
    onUpdated: (cb) => ipcRenderer.on('config:updated', (_, key, value) => cb(key, value))
  },
  media: {
    detect: () => ipcRenderer.invoke('media:detect')
  },
  lyrics: {
    fetch: (artist, track) => ipcRenderer.invoke('lyrics:fetch', artist, track),
    parseLRC: (lrc) => ipcRenderer.invoke('lyrics:parse-lrc', lrc)
  },
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:maximize'),
    close: () => ipcRenderer.send('window:close'),
    drag: (event) => ipcRenderer.send('window:drag', event),
    wallpaper: (enabled) => ipcRenderer.invoke('window:wallpaper', enabled),
    mini: (enabled) => ipcRenderer.invoke('window:mini', enabled),
    onMiniIsland: (cb) => ipcRenderer.on('ui:mini-island', (_, enabled) => cb(enabled)),
    onWallpaper: (cb) => ipcRenderer.on('ui:wallpaper', (_, enabled) => cb(enabled))
  },
  mediaKeys: {
    onPlayPause: (cb) => ipcRenderer.on('media:play-pause', cb),
    onNext: (cb) => ipcRenderer.on('media:next', cb),
    onPrev: (cb) => ipcRenderer.on('media:prev', cb)
  },
  shell: {
    openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url)
  }
});
