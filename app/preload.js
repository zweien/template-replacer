'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // 拖入的 File 对象 → 本地路径（Electron ≥32 移除了 File.path，官方替代）
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },
  loadStore: () => ipcRenderer.invoke('store:load'),
  saveStore: (data) => ipcRenderer.invoke('store:save', data),
  pickZip: () => ipcRenderer.invoke('dialog:pickZip'),
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  pickFile: () => ipcRenderer.invoke('dialog:pickFile'),
  scan: (p, m) => ipcRenderer.invoke('scan', p, m),
  importMappings: () => ipcRenderer.invoke('mapping:import'),
  exportMappings: () => ipcRenderer.invoke('mapping:export'),
  generate: (req) => ipcRenderer.invoke('generate', req),
});
