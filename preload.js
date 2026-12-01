const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ytmWidget', {
  getSettings: () => ipcRenderer.invoke('settings-get'),
  setSettings: (patch) => ipcRenderer.send('settings-set', patch),
  resetSettings: () => ipcRenderer.invoke('settings-reset'),
  getInfo: () => ipcRenderer.invoke('app-info'),
  settingsOpen: (open) => ipcRenderer.send('settings-open', !!open),
  viewMode: (mode) => ipcRenderer.send('view-mode', mode === 'mini' ? 'mini' : 'full'),
  control: (action, arg) => ipcRenderer.send('media-control', action, arg),
  getNowPlaying: () => ipcRenderer.invoke('now-playing-get'),
  back: () => ipcRenderer.send('nav-back'),
  forward: () => ipcRenderer.send('nav-forward'),
  minimize: () => ipcRenderer.send('win-minimize'),
  close: () => ipcRenderer.send('win-close'),
  onLevels: (cb) => {
    const listener = (_event, levels) => cb(levels);
    ipcRenderer.on('audio-levels', listener);
    return () => ipcRenderer.removeListener('audio-levels', listener);
  },
  onNowPlaying: (cb) => {
    const listener = (_event, info) => cb(info);
    ipcRenderer.on('now-playing', listener);
    return () => ipcRenderer.removeListener('now-playing', listener);
  },
});
