// Fenir as an app for a computer. It shows the same pages that the server gives every browser, so there is one
// Fenir to build, and adds what a browser tab can't do: it goes on when its window is closed.
import fs from "node:fs"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { app, BrowserWindow, ipcMain, dialog, Menu, nativeImage, nativeTheme, net, Notification, screen, session, shell, Tray, webContents, type MenuItemConstructorOptions, type WebContents } from "electron"
import { find, leads, startOf, Untrusted } from "./address.ts"
import { openBotBrowser, type BotBrowser } from "./browser.ts"
import { catches, endOf } from "./caught.ts"
import { openKept } from "./kept.ts"

const here = import.meta.dirname, icon = path.join(here, "icon.png"), letter = path.join(here, "letter.png"), first = path.join(here, "first.html"), mac = process.platform === "darwin"
// Every page runs in Chromium's sandbox, whatever it is.
app.enableSandbox()
// For tests and for trying two at once.
if (process.env.FENIR_APP_FOLDER) { fs.mkdirSync(process.env.FENIR_APP_FOLDER, { recursive: true }); app.setPath("userData", process.env.FENIR_APP_FOLDER) }

let window: BrowserWindow | undefined, browser: BotBrowser | undefined, tray: Tray | undefined, ending = false, again: NodeJS.Timeout | undefined
const kept = openKept(app.getPath("userData"))
/** Goes up whenever the window gets something else to show, so that a search from before changes nothing anymore. */
let turn = 0
/** The page says that it opens by itself once Fenir answers. */
let waits = false
/** With what this computer trusts, as its browser. */
const look = (typed: string) => find(typed, net.fetch as typeof fetch)

/** The last time that the window was closed, until someone opens it again. */
let resting: object | undefined
/** Hides the window, and its page goes on. On Linux, if Chromium is just drawing the page then, the page can stand still until it is shown again. So it is, without coming to the front, just until it answers. */
async function rest(w: BrowserWindow): Promise<void> {
  const mine = resting = {}, over = () => resting !== mine || w.isDestroyed() || w.webContents.isCrashed()
  const answers = () => Promise.race([w.webContents.mainFrame.executeJavaScript("1").then(() => true, () => true), pause(2000, false)])
  w.hide()
  if (process.platform !== "linux") return
  // It can still answer at first, and stand still at what it draws after that.
  for (const later of [0, 300, 1000, 3000]) {
    await pause(later)
    if (over()) return
    if (await answers() || over()) continue
    w.showInactive()
    await answers()
    if (!over()) w.hide()
  }
}

function show(): void {
  if (!window) return open()
  resting = undefined
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

/** The app's own page: which Fenir, or that it doesn't answer. */
function ask(away = false): void {
  clearTimeout(again)
  turn++
  waits = away
  void window?.loadFile(first, { query: { at: kept.get().at ?? "", ...(away ? { away: "1" } : {}) } }).catch(() => {})
  if (away) wait()
}
/** It opens by itself once Fenir answers, as when this computer or the server wakes up. */
function wait(): void {
  clearTimeout(again)
  again = setTimeout(async () => {
    const { at } = kept.get(), mine = turn, there = !!at && !!await look(at).catch(() => undefined)
    if (mine === turn && isFirst(window?.webContents)) there ? enter() : wait()
  }, 3000)
}
const isFirst = (c: WebContents | undefined): boolean => !!c && !c.isDestroyed() && c.getURL().startsWith("file:")
function enter(to = kept.get().at): void {
  clearTimeout(again)
  turn++
  waits = false
  if (!to) return ask()
  void window?.loadURL(to).catch(() => {}) // did-fail-load tells of it
}

/** The window's own buttons, over whatever the page has there. A Mac draws its own. */
const buttons = (dark: boolean) => (mac ? true : { color: "#00000000", symbolColor: dark ? "#080b14" : "#eef2ff" })
/** Whether they lie over the page in this window. */
let over = true
function mark(dark: boolean): void { const how = buttons(dark); if (over && typeof how === "object") window?.setTitleBarOverlay(how) }
/** A Fenir from before its pages knew of these buttons has its own up there. It gets a window with a title bar of its own, now and from the next start on. */
async function fits(w: BrowserWindow): Promise<void> {
  const c = w.webContents
  if (isFirst(c)) return
  const plain = !await c.executeJavaScript('!!document.querySelector("meta[name=fenir-top]")')
  if (w !== window || isFirst(c)) return // it shows something else by now
  if (plain !== !!kept.get().plain) try { kept.set({ plain }) } catch { /* then it is found out again the next time */ }
  if (!plain || !over) return // one with a title bar stays as it is until the next start, since a new one would lose what is open in it
  const at = c.getURL(), shown = w.isVisible()
  remember(w)
  window = undefined
  open(at, true, shown)
  w.destroy()
}
function remember(w: BrowserWindow): void { try { kept.set({ window: { ...w.getNormalBounds(), large: w.isMaximized() } }) } catch { /* then it opens as it did before */ } }
nativeTheme.on("updated", () => { if (isFirst(window?.webContents)) mark(!nativeTheme.shouldUseDarkColors) })

function open(to?: string, plain = kept.get().plain === true, seen = true): void {
  over = !plain
  const { window: was } = kept.get(), on = was?.x !== undefined && was.y !== undefined && screen.getAllDisplays().some(({ workArea: a }) => was.x! < a.x + a.width - 80 && was.x! + was.width > a.x + 80 && was.y! >= a.y - 20 && was.y! < a.y + a.height - 80)
  const w = window = new BrowserWindow({
    width: was?.width ?? 1280, height: was?.height ?? 820, ...(on ? { x: was!.x!, y: was!.y! } : {}), minWidth: 360, minHeight: 480, show: false, backgroundColor: "#080b14", title: "Fenir", icon, autoHideMenuBar: true,
    // The page goes up to the top edge, and the system's buttons lie over it (title-bar.css in packages/web).
    ...(over ? { titleBarStyle: "hidden", titleBarOverlay: buttons(!nativeTheme.shouldUseDarkColors) } : {}),
    webPreferences: { partition: "persist:fenir", preload: path.join(here, "preload.cjs"), sandbox: true, contextIsolation: true },
  })
  let own = false
  if (was?.large) w.maximize()
  if (seen) w.once("ready-to-show", () => w.show())
  w.on("close", (e) => {
    remember(w)
    if (ending) return
    // Its page stays as it is, so it is there at once the next time.
    e.preventDefault()
    void rest(w)
    if (!kept.get().told && Notification.isSupported()) { try { kept.set({ told: true }) } catch { /* then it is said again */ } new Notification({ title: "Fenir is still running", body: mac ? "You find it in the menu bar, and quit it there." : "You find it beside the clock, and quit it there." }).show() }
  })
  w.on("closed", () => { if (w === window) window = undefined })
  for (const e of ["show", "hide", "minimize", "restore"] as const) w.on(e as "show", () => browser?.lay())
  w.webContents.on("did-start-navigation", (e) => { if (e.isMainFrame && !e.isSameDocument) browser?.hide() })
  w.webContents.on("dom-ready", () => void fits(w).catch(() => {})) // it can be gone by then
  w.webContents.on("did-finish-load", () => { if (!isFirst(w.webContents)) browser?.connect() })
  // A server that is starting or a proxy in front of it can answer with a page of an error.
  w.webContents.on("did-navigate", (_, to, code) => {
    if (code >= 400) return ask(true)
    // Back never leads to the app's own page, or to a Fenir from before.
    const leaves = own
    own = to.startsWith("file:")
    if (own) mark(!nativeTheme.shouldUseDarkColors) // Fenir's page says it itself
    if (leaves && !own) w.webContents.navigationHistory.clear()
  })
  w.webContents.on("did-fail-load", (_, code, _why, _url, isMain) => { if (isMain && code !== -3) ask(true) }) // -3: another page came instead
  enter(to)
}

/** Only Fenir's pages are shown here. Everything else is for the computer's own browser. The bots' pages go by rules of their own, in pages.ts. */
app.on("web-contents-created", (_, c) => {
  if (c.session !== session.fromPartition("persist:fenir")) return
  const out = (to: string) => { if (leads(to, kept.get().at) === "outside") shell.openExternal(new URL(to).href).catch(() => { dialog.showMessageBox({ type: "info", message: "This link can’t be opened", detail: `No program on this computer opens it: ${to.slice(0, 300)}` }).catch(() => {}) }) }
  const stay = (e: { preventDefault(): void; url: string; isMainFrame?: boolean }) => { if (e.isMainFrame !== false && leads(e.url, kept.get().at) !== "fenir") { e.preventDefault(); out(e.url) } }
  c.on("will-navigate", stay)
  c.on("will-redirect", stay)
  c.on("will-attach-webview", (e) => e.preventDefault())
  c.setWindowOpenHandler(({ url }) => {
    if (leads(url, kept.get().at) !== "fenir") { out(url); return { action: "deny" } }
    return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, icon, webPreferences: { partition: "persist:fenir", sandbox: true, contextIsolation: true } } }
  })
})

ipcMain.handle("connect", async (e, typed: unknown): Promise<boolean | "untrusted"> => {
  // Only from the app's own page. Fenir's pages have nothing to ask here.
  if (!isFirst(e.sender) || e.senderFrame !== e.sender.mainFrame || typeof typed !== "string") return false
  clearTimeout(again)
  const mine = ++turn
  try {
    const at = await look(typed).catch((e) => { if (e instanceof Untrusted) return "untrusted" as const; throw e })
    if (mine !== turn) return true // the window shows something else by now
    if (!at) return false
    if (at === "untrusted") return "untrusted"
    const was = kept.get().at
    kept.set({ at })
    if (was !== at) for (const w of BrowserWindow.getAllWindows()) if (w !== window) w.destroy()
    enter(startOf(typed, at))
    return true
  } finally { if (mine === turn && waits) wait() } // it came to nothing, and the page still says that it opens by itself
})

ipcMain.on("marks", (e, dark: unknown) => {
  if (window && e.sender === window.webContents && e.senderFrame === e.sender.mainFrame && !isFirst(e.sender)) mark(dark === true)
})
/** What Fenir's page says about a bot's browser. */
ipcMain.handle("browser", (e, x: unknown) => {
  if (!window || e.sender !== window.webContents || e.senderFrame !== e.sender.mainFrame || leads(e.senderFrame?.url ?? "", kept.get().at) !== "fenir") return
  return browser?.asked(e, x)
})

/** The sign-in that is waited for. A new one takes its place. */
let signing = new AbortController()
/** Opens OpenAI's page in the computer's own browser. Gives the address where it ended, or nothing if it has to come another way. */
ipcMain.handle("sign-in", async (e, url: unknown): Promise<string | undefined> => {
  if (!window || e.sender !== window.webContents || e.senderFrame !== e.sender.mainFrame || leads(e.senderFrame?.url ?? "", kept.get().at) !== "fenir" || typeof url !== "string" || !endOf(url)) return
  signing.abort()
  const mine = signing = new AbortController()
  // Fenir itself gives up after as long.
  const caught = await catches(url, AbortSignal.any([mine.signal, AbortSignal.timeout(10 * 60_000)]))
  if (mine.signal.aborted) return
  await shell.openExternal(new URL(url).href).catch(() => {})
  const address = await caught.address
  if (address) show()
  return address
})

/** In the page that has the keyboard. By the mouse it is mouse.cjs. */
function step(to: "goBack" | "goForward"): void { const c = webContents.getFocusedWebContents(); if (c && !isFirst(c)) c.navigationHistory[to]() }

function menus(): void {
  const other: MenuItemConstructorOptions = { label: "Use another Fenir", click: () => { show(); ask() } }, quit: MenuItemConstructorOptions = { label: "Quit Fenir", accelerator: "CommandOrControl+Q", click: () => app.quit() }
  // By its keys, a page hears of it itself.
  const paste: MenuItemConstructorOptions = { label: "Paste", accelerator: "CommandOrControl+V", registerAccelerator: false, click: (_, _w, e) => { if (e?.triggeredByAccelerator || !browser?.paste()) webContents.getFocusedWebContents()?.paste() } }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    mac ? { label: "Fenir", submenu: [{ role: "about" }, other, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { type: "separator" }, quit] } : { label: "Fenir", submenu: [other, { type: "separator" }, quit] },
    { label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, paste, { role: "selectAll" }] }, { role: "viewMenu" },
    { label: "Go", submenu: [{ label: "Back", accelerator: mac ? "Command+[" : "Alt+Left", click: () => step("goBack") }, { label: "Forward", accelerator: mac ? "Command+]" : "Alt+Right", click: () => step("goForward") }] }, { role: "windowMenu" },
  ]))
  // The app's own picture is too fine to be seen this small.
  const small = nativeImage.createFromPath(letter).resize({ width: mac ? 18 : 24, height: mac ? 18 : 24 })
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
  own.registerPreloadScript({ type: "frame", filePath: path.join(here, "mouse.cjs") })
  browser = openBotBrowser({ folder: app.getPath("userData"), own, fenir: () => kept.get().at, window: () => window })
  menus()
  open()
}
