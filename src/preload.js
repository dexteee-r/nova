const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Pont sécurisé : le renderer n'a accès qu'à ces fonctions, jamais à Node ni à la clé.
contextBridge.exposeInMainWorld('api', {
  getSettings: () => ipcRenderer.invoke('getSettings'),
  setApiKey: (key) => ipcRenderer.invoke('setApiKey', key),
  chooseOutputDir: () => ipcRenderer.invoke('chooseOutputDir'),
  getBalance: () => ipcRenderer.invoke('getBalance'),
  listCreations: () => ipcRenderer.invoke('listCreations'),
  showCreation: (id) => ipcRenderer.invoke('showCreation', id),
  deleteCreation: (id) => ipcRenderer.invoke('deleteCreation', id),
  repeatCreation: (id) => ipcRenderer.invoke('repeatCreation', id),
  resumeCreation: (id) => ipcRenderer.invoke('resumeCreation', id),
  openOutputs: () => ipcRenderer.invoke('openOutputs'),
  // Chemin réel d'un fichier choisi ou glissé par l'utilisateur.
  pathOf: (file) => webUtils.getPathForFile(file),
  generate: (req) => ipcRenderer.invoke('generate', req),
  onProgress: (cb) => ipcRenderer.on('progress', (_e, msg) => cb(msg)),
});
