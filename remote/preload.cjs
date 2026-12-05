const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('remote', {
  approved: () => ipcRenderer.invoke('remote:approved'),
  pair: name => ipcRenderer.invoke('remote:pair', name),
  state: () => ipcRenderer.invoke('remote:state'),
  mode: live => ipcRenderer.invoke('remote:mode', live),
  command: command => ipcRenderer.invoke('remote:command', command)
});
