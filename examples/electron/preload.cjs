// The one thing the window may ask of the main process: an engine call.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  voice: (name, args) => ipcRenderer.invoke("voice", name, args),
});
