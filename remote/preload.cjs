const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('remote', {
  approved: () => ipcRenderer.invoke('remote:approved'),
  pair: name => ipcRenderer.invoke('remote:pair', name),
  state: () => ipcRenderer.invoke('remote:desk'),
  command: command => ipcRenderer.invoke('remote:desk', command)
});
