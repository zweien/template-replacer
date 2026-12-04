'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // 拖入的 File 对象 → 本地路径（Electron ≥32 移除了 File.path，官方替代）
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },
  appInfo: () => ipcRenderer.invoke('app:info'),
  changelog: () => ipcRenderer.invoke('app:changelog'),
  settingsLoad: () => ipcRenderer.invoke('settings:load'),
  settingsSave: (data) => ipcRenderer.invoke('settings:save', data),
  centerTest: (url) => ipcRenderer.invoke('center:test', url),
  centerPull: (url) => ipcRenderer.invoke('center:pull', url),
  centerPush: (url, adminPass) => ipcRenderer.invoke('center:push', url, adminPass),
  loadStore: () => ipcRenderer.invoke('store:load'),
  saveStore: (data) => ipcRenderer.invoke('store:save', data),
  profileSwitch: (name) => ipcRenderer.invoke('profile:switch', name),
  profileAdd: (name) => ipcRenderer.invoke('profile:add', name),
  profileRename: (oldName, newName) => ipcRenderer.invoke('profile:rename', oldName, newName),
  profileDelete: (name) => ipcRenderer.invoke('profile:delete', name),
  preview: (p, mode) => ipcRenderer.invoke('preview', p, mode),
  pickZip: () => ipcRenderer.invoke('dialog:pickZip'),
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  pickFile: () => ipcRenderer.invoke('dialog:pickFile'),
  scan: (p, m) => ipcRenderer.invoke('scan', p, m),
  importMappings: () => ipcRenderer.invoke('mapping:import'),
  importPath: (p) => ipcRenderer.invoke('mapping:importPath', p),
  exportMappings: () => ipcRenderer.invoke('mapping:export'),
  generate: (req) => ipcRenderer.invoke('generate', req),
});
