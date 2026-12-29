const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("voiceDesktop", {
  status: () => ipcRenderer.invoke("voice:status"),
  install: () => ipcRenderer.invoke("voice:install"),
  importModel: () => ipcRenderer.invoke("voice:import-model"),
  saveSensitivity: (value) => ipcRenderer.invoke("voice:save-sensitivity", value),
  saveCommands: (commands) => ipcRenderer.invoke("voice:save-commands", commands),
  probe: () => ipcRenderer.invoke("voice:probe"),
  enable: () => ipcRenderer.invoke("voice:enable"),
  disable: () => ipcRenderer.invoke("voice:disable"),
  hide: () => ipcRenderer.invoke("voice:hide"),
  transcript: (text) => ipcRenderer.invoke("voice:transcript", text),
  testAction: (action) => ipcRenderer.invoke("voice:test-action", action),
  onStop: (callback) => ipcRenderer.on("voice:stop", () => callback()),
});
