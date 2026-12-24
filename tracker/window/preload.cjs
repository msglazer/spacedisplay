// The only things the windows can ask the app to do.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tracker', {
  // Main window
  onConfig: (use) => ipcRenderer.on('config', (event, config) => use(config)),
  onStatus: (show) => ipcRenderer.on('status', (event, status) => show(status)),
  updateNow: () => ipcRenderer.send('update-now'),
  test: (kind) => ipcRenderer.send('test', kind),
  openSettings: () => ipcRenderer.send('open-settings'),
  // Settings page
  loadSettings: () => ipcRenderer.invoke('load-settings'),
  saveSettings: (changed, basedOn) => ipcRenderer.invoke('save-settings', changed, basedOn),
  search: (text) => ipcRenderer.invoke('search', text),
  addModels: () => ipcRenderer.invoke('add-models'),
  openModels: () => ipcRenderer.send('open-models'),
  openSettingsFile: () => ipcRenderer.send('open-settings-file'),
});
