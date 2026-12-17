'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('veroCapture', {
  // Overlay selezione area
  onOverlayInit: (cb) => ipcRenderer.on('overlay:init', (_e, data) => cb(data)),
  submitSelection: (payload) => ipcRenderer.invoke('overlay:submit', payload),
  cancelOverlay: () => ipcRenderer.invoke('overlay:cancel'),

  // Toast anteprima post-cattura
  onToastInit: (cb) => ipcRenderer.on('toast:init', (_e, data) => cb(data)),
  toastAction: (action, payload) => ipcRenderer.invoke('toast:action', { action, payload }),

  // Editor annotazioni + sfocatura GDPR
  onEditorInit: (cb) => ipcRenderer.on('editor:init', (_e, data) => cb(data)),
  saveEditedImage: (payload) => ipcRenderer.invoke('editor:save', payload),
  copyEditedImage: (payload) => ipcRenderer.invoke('editor:copy', payload),

  // Barra registrazione video
  onRecorderInit: (cb) => ipcRenderer.on('recorder:init', (_e, data) => cb(data)),
  recorderSaveChunk: (arrayBuffer) => ipcRenderer.invoke('recorder:chunk', arrayBuffer),
  recorderFinish: (payload) => ipcRenderer.invoke('recorder:finish', payload),
  recorderCancel: () => ipcRenderer.invoke('recorder:cancel'),
  recorderResize: (width, height) => ipcRenderer.invoke('recorder:resize', { width, height }),

  // Impostazioni & Cronologia
  getState: () => ipcRenderer.invoke('app:get-state'),
  saveSettings: (patch) => ipcRenderer.invoke('app:save-settings', patch),
  chooseSaveDir: () => ipcRenderer.invoke('app:choose-save-dir'),
  triggerAction: (action, payload) => ipcRenderer.invoke('app:trigger', { action, payload }),
  onStateChanged: (cb) => ipcRenderer.on('app:state-changed', (_e, data) => cb(data)),
});
