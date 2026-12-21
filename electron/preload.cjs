const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('geoCenterDesktop', {
  isDesktop: true,
  isDeliveryDesktop: true,
  platform: process.platform,
  retryLive: () => ipcRenderer.invoke('desktop:retry-live'),
  getInfo: () => ipcRenderer.invoke('desktop:get-info'),
});
