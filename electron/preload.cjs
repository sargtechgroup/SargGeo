const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('geoCenterDesktop', {
  isDesktop: true,
  platform: process.platform,
  retryLive: () => ipcRenderer.invoke('desktop:retry-live'),
  openOfflineGis: () => ipcRenderer.invoke('desktop:open-offline-gis'),
  getInfo: () => ipcRenderer.invoke('desktop:get-info'),
});
