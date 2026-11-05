'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('saturnOverlay', {
  onState: (fn) => ipcRenderer.on('overlay:state', (_e, s) => fn(s)),
  onCursor: (fn) => ipcRenderer.on('overlay:cursor', (_e, c) => fn(c)),
  layout: (layout, height) => ipcRenderer.send('overlay:layout', { layout, height }),
  action: (type, arg) => ipcRenderer.send('overlay:action', { type, arg }),
});
