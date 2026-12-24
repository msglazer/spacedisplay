// The only things the window can ask the app to do.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tracker', {
  onConfig: (use) => ipcRenderer.on('config', (event, config) => use(config)),
  onStatus: (show) => ipcRenderer.on('status', (event, status) => show(status)),
  updateNow: () => ipcRenderer.send('update-now'),
  test: (kind) => ipcRenderer.send('test', kind),
  openModels: () => ipcRenderer.send('open-models'),
  openSettings: () => ipcRenderer.send('open-settings'),
});
