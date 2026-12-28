const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('islandSettings', {
  getState: () => ipcRenderer.invoke('settings:get'),
  update: (action) => ipcRenderer.invoke('settings:update', action),
  setShortcut: (accelerator) => ipcRenderer.invoke('settings:set-shortcut', accelerator),
  setSetting: (key, value) => ipcRenderer.invoke('settings:set', key, value),
  toggleIsland: () => ipcRenderer.invoke('settings:toggle-island'),
  testPulse: () => ipcRenderer.send('settings:test-pulse'),
  close: () => ipcRenderer.send('settings:close'),
  onState: (listener) => {
    const handler = (_event, state) => listener(state);
    ipcRenderer.on('settings:state', handler);
    return () => ipcRenderer.removeListener('settings:state', handler);
  },
});
