// What the app lets the page in its window ask for. The app's own first page can connect to a Fenir. Fenir's page can
// say where a bot's browser is shown and whether the window's buttons need dark signs, and have OpenAI's page opened for a
// sign-in, whose end the app then brings back, and nothing else. main.ts checks again who asks.
const { contextBridge, ipcRenderer } = require("electron")
if (location.protocol === "file:") contextBridge.exposeInMainWorld("fenir", { connect: (typed) => ipcRenderer.invoke("connect", typed) })
else contextBridge.exposeInMainWorld("fenirApp", {
  marks: (dark) => ipcRenderer.send("marks", dark),
  signIn: (url) => ipcRenderer.invoke("sign-in", url),
  browser: (ask) => ipcRenderer.invoke("browser", ask),
  onBrowser: (hear) => { const on = (_, told) => hear(told); ipcRenderer.on("browser", on); return () => ipcRenderer.off("browser", on) },
})
