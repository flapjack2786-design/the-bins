const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bins', { call: (m, ...a) => ipcRenderer.invoke('call', m, a), on: f => ipcRenderer.on('ev', (_, n, d) => f(n, d)) });
