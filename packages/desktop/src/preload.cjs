// What the app's own page may ask for. Fenir's pages get nothing.
const { contextBridge, ipcRenderer } = require("electron")
if (location.protocol === "file:") contextBridge.exposeInMainWorld("fenir", { connect: (typed) => ipcRenderer.invoke("connect", typed) })
