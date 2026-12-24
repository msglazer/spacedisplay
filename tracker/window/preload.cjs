// The only things the windows can ask the app to do.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tracker', {
  // Both windows, once a second
  onStatus: (show) => ipcRenderer.on('status', (event, status) => show(status)),
  // Main window
  onConfig: (use) => ipcRenderer.on('config', (event, config) => use(config)),
  fullScreen: () => ipcRenderer.send('full-screen'),
  openSettings: () => ipcRenderer.send('open-settings'),
  ionResult: (result) => ipcRenderer.send('ion-result', result),
  // Settings page
  updateNow: () => ipcRenderer.send('update-now'),
  test: (kind) => ipcRenderer.send('test', kind),
  loadSettings: () => ipcRenderer.invoke('load-settings'),
  saveSettings: (changed, basedOn) => ipcRenderer.invoke('save-settings', changed, basedOn),
  search: (text) => ipcRenderer.invoke('search', text),
  addModels: () => ipcRenderer.invoke('add-models'),
  openModels: () => ipcRenderer.send('open-models'),
  openSettingsFile: () => ipcRenderer.send('open-settings-file'),
});
