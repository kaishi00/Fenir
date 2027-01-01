// Fenir as an app for a computer. It shows the same pages that the server gives every browser, so there is one
// Fenir to build, and adds what a browser tab can't do: it goes on when its window is closed.
import path from "node:path"
import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, screen, session, shell, Tray, type MenuItemConstructorOptions, type WebContents } from "electron"
import { find, leads } from "./address.ts"
import { openBotBrowser, type BotBrowser } from "./browser.ts"
import { openKept } from "./kept.ts"

const here = import.meta.dirname, icon = path.join(here, "icon.png"), first = path.join(here, "first.html"), mac = process.platform === "darwin"
// Every page runs in Chromium's sandbox, whatever it is.
app.enableSandbox()
// For tests and for trying two at once.
if (process.env.FENIR_APP_FOLDER) app.setPath("userData", process.env.FENIR_APP_FOLDER)

let window: BrowserWindow | undefined, browser: BotBrowser | undefined, tray: Tray | undefined, ending = false, again: NodeJS.Timeout | undefined
const kept = openKept(app.getPath("userData"))

function show(): void {
  if (!window) return open()
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

/** The app's own page: which Fenir, or that it doesn't answer. */
function ask(away = false): void {
  clearTimeout(again)
  void window?.loadFile(first, { query: { at: kept.get().at ?? "", ...(away ? { away: "1" } : {}) } }).catch(() => {})
  if (away) wait()
}
/** It opens by itself once Fenir answers, as when this computer or the server wakes up. */
function wait(): void {
  clearTimeout(again)
  again = setTimeout(async () => {
    const { at } = kept.get(), there = !!at && !!await find(at)
    if (isFirst(window?.webContents)) there ? enter() : wait()
  }, 3000)
}
const isFirst = (c: WebContents | undefined): boolean => !!c && !c.isDestroyed() && c.getURL().startsWith("file:")
function enter(): void {
  clearTimeout(again)
  const { at } = kept.get()
  if (!at) return ask()
  void window?.loadURL(at).catch(() => {}) // did-fail-load tells of it
}

function open(): void {
  const { window: was } = kept.get(), on = was?.x !== undefined && was.y !== undefined && screen.getAllDisplays().some(({ workArea: a }) => was.x! < a.x + a.width - 80 && was.x! + was.width > a.x + 80 && was.y! >= a.y - 20 && was.y! < a.y + a.height - 80)
  const w = window = new BrowserWindow({
    width: was?.width ?? 1280, height: was?.height ?? 820, ...(on ? { x: was!.x!, y: was!.y! } : {}), minWidth: 360, minHeight: 480, show: false, backgroundColor: "#080b14", title: "Fenir", icon, autoHideMenuBar: true,
    webPreferences: { partition: "persist:fenir", preload: path.join(here, "preload.cjs"), sandbox: true, contextIsolation: true },
  })
  if (was?.large) w.maximize()
  w.once("ready-to-show", () => w.show())
  w.on("close", (e) => {
    kept.set({ window: { ...w.getNormalBounds(), large: w.isMaximized() } })
    if (ending) return
    // Its page stays as it is, so it is there at once the next time.
    e.preventDefault()
    w.hide()
    if (!kept.get().told && Notification.isSupported()) { kept.set({ told: true }); new Notification({ title: "Fenir is still running", body: mac ? "You find it in the menu bar, and quit it there." : "You find it beside the clock, and quit it there." }).show() }
  })
  w.on("closed", () => { window = undefined })
  for (const e of ["show", "hide", "minimize", "restore"] as const) w.on(e as "show", () => browser?.lay())
  w.webContents.on("did-start-navigation", (e) => { if (e.isMainFrame && !e.isSameDocument) browser?.hide() })
  w.webContents.on("did-finish-load", () => { if (!isFirst(w.webContents)) browser?.connect() })
  w.webContents.on("did-fail-load", (_, code, _why, _url, isMain) => { if (isMain && code !== -3) ask(true) }) // -3: another page came instead
  enter()
}

/** Only Fenir's pages are shown here. Everything else is for the computer's own browser. The bots' pages go by rules of their own, in pages.ts. */
app.on("web-contents-created", (_, c) => {
  if (c.session !== session.fromPartition("persist:fenir")) return
  const out = (to: string) => { if (leads(to, kept.get().at) === "outside") void shell.openExternal(to) }
  const stay = (e: { preventDefault(): void; url: string; isMainFrame?: boolean }) => { if (e.isMainFrame !== false && leads(e.url, kept.get().at) !== "fenir") { e.preventDefault(); out(e.url) } }
  c.on("will-navigate", stay)
  c.on("will-redirect", stay)
  c.on("will-attach-webview", (e) => e.preventDefault())
  c.setWindowOpenHandler(({ url }) => {
    if (leads(url, kept.get().at) !== "fenir") { out(url); return { action: "deny" } }
    return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, icon, webPreferences: { partition: "persist:fenir", sandbox: true, contextIsolation: true } } }
  })
})

ipcMain.handle("connect", async (e, typed: unknown): Promise<boolean> => {
  // Only from the app's own page. Fenir's pages have nothing to ask here.
  if (!isFirst(e.sender) || e.senderFrame !== e.sender.mainFrame || typeof typed !== "string") return false
  const at = await find(typed)
  if (!at) return false
  kept.set({ at })
  enter()
  return true
})

/** What Fenir's page says about a bot's browser. */
ipcMain.handle("browser", (e, x: unknown) => {
  if (!window || e.sender !== window.webContents || e.senderFrame !== e.sender.mainFrame || leads(e.senderFrame?.url ?? "", kept.get().at) !== "fenir") return
  return browser?.asked(e, x)
})

function menus(): void {
  const other: MenuItemConstructorOptions = { label: "Use another Fenir", click: () => { show(); ask() } }, quit: MenuItemConstructorOptions = { label: "Quit Fenir", accelerator: "CommandOrControl+Q", click: () => app.quit() }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    mac ? { label: "Fenir", submenu: [{ role: "about" }, other, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { type: "separator" }, quit] } : { label: "Fenir", submenu: [other, { type: "separator" }, quit] },
    { role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" },
  ]))
  const small = nativeImage.createFromPath(icon).resize({ width: mac ? 18 : 24, height: mac ? 18 : 24 })
  tray = new Tray(small)
  tray.setToolTip("Fenir")
  tray.setContextMenu(Menu.buildFromTemplate([{ label: "Open Fenir", click: show }, other, { type: "separator" }, quit]))
  if (!mac) tray.on("click", show)
}

// A second start shows the one that runs.
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on("second-instance", show)
  app.on("activate", show)
  app.on("before-quit", (e) => {
    ending = true
    if (!browser) return
    // Its pages are kept first, so that they are there again the next time.
    e.preventDefault()
    const closing = browser
    browser = undefined
    void Promise.race([closing.close(), new Promise((r) => setTimeout(r, 5000))]).finally(() => app.quit())
  })
  app.on("window-all-closed", () => {}) // it goes on without one
  // Not awaited: Electron is only ready once this file has run to its end.
  void app.whenReady().then(begin)
}

function begin(): void {
  const own = session.fromPartition("persist:fenir"), may = (from: string) => leads(from, kept.get().at) === "fenir"
  // As in a browser, but nobody is asked: it is their own Fenir, which asks by itself where that matters.
  own.setPermissionRequestHandler((_, _what, answer, { requestingUrl }) => answer(may(requestingUrl)))
  own.setPermissionCheckHandler((_, _what, from) => may(from))
  browser = openBotBrowser({ folder: app.getPath("userData"), own, fenir: () => kept.get().at, window: () => window })
  menus()
  open()
}
