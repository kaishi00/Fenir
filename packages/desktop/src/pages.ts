// The pages of the bots' browsers in the app. They are real pages, each bot's with sign-ins of its own. What shows
// them is a window; where no window does, they rest in one that nobody sees, and go on there.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { app, BaseWindow, clipboard, session, WebContentsView, type Rectangle, type Session, type WebContents } from "electron"
import { joinPages, openBrowsers, type Browsers, type BrowserContext, type Place, type Touch } from "@fenir/browser/pages"
import { openWire, type Wire } from "./wire.ts"

// Chromium throws away what is pressed while a page hasn't drawn anything yet, and says that it went through. A bot would
// then believe that something happened. The server's browser has the same switch, from Playwright.
app.commandLine.appendSwitch("allow-pre-commit-input")

/** As large as the server's are, until something shows them. */
const size = { width: 1280, height: 800 }
/** macOS moves a window that lies outside the screens back into view, but lets a hidden one draw. The others don't. */
const hides = process.platform === "darwin"

type Hands = {
  /** What this page offers for download is for the person, who has it now. */
  theirs?: (c: WebContents) => boolean
  /** The person did this in a page, with their own hand. */
  touched?: (c: WebContents, how: Touch) => void
}
/** `folder`: one person's, in the app's own. `wayOut`: the address and port that everything the pages fetch goes through. */
export function openPages({ folder, wayOut }: Pick<Place, "folder"> & { wayOut: string }, { theirs = () => false, touched, ...o }: NonNullable<Parameters<typeof openBrowsers>[1]> & Hands = {}) {
  const views = new Map<WebContents, WebContentsView>(), wires = new Map<string, Wire>()
  let resting: BaseWindow | undefined, closed = false

  const wireOf = (c: WebContents) => [...wires.values()].find((w) => w.has(c))

  function rest(v: WebContentsView): void {
    if (!resting) {
      resting = new BaseWindow({ ...size, x: -30_000, y: -30_000, frame: false, skipTaskbar: true, focusable: false, show: false, hasShadow: false })
      if (!hides) resting.showInactive()
    }
    resting.contentView.addChildView(v)
    v.setBorderRadius(0)
    v.setBounds({ x: 0, y: 0, ...size })
  }
  function take(c: WebContentsView): WebContents {
    const contents = c.webContents
    views.set(contents, c)
    // Before anything is loaded: otherwise a page could ask around the proxy.
    contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp")
    contents.on("destroyed", () => { views.delete(contents); for (const w of [resting, ...BaseWindow.getAllWindows()]) if (w && !w.isDestroyed()) w.contentView.removeChildView(c) })
    contents.on("before-input-event", (_, i) => {
      if (i.type !== "keyDown" || /^(Shift|Control|Alt|Meta|CapsLock)$/.test(i.key)) return
      // What Windows types with AltGr comes as Ctrl and Alt.
      const command = (i.control && !i.alt) || i.meta
      touched?.(contents, !command && [...i.key].length === 1 ? { text: i.key } : { key: i.key })
      // What is pasted comes from nowhere else.
      if ((command && /^v$/i.test(i.key)) || (i.shift && i.key === "Insert")) void clipboard.readText().then((text) => ({ text }), () => ({ key: "Unidentified" })).then((how) => { if (!contents.isDestroyed()) touched?.(contents, how) }).catch(() => {})
    })
    const hand = (type: string, x = 0, y = 0) => { if (wireOf(contents)?.byHand(contents, type, x, y)) touched?.(contents, { press: true }) }
    contents.on("before-mouse-event", (_, m) => { if (m.type === "mouseDown") hand(m.type, m.x, m.y) })
    contents.on("input-event", (_, i) => { const m = i as Electron.MouseInputEvent; if (m.type === "mouseWheel") hand(m.type, m.x, m.y) })
    rest(c)
    return contents
  }

  async function profile(folder: string): Promise<Session> {
    const own = session.fromPath(path.join(folder, "data"))
    await own.setProxy({ proxyRules: wayOut, proxyBypassRules: "<-loopback>" })
    // To sites it is the Chromium that it is. Some turn away what names itself as an app around it.
    own.setUserAgent(own.getUserAgent().replace(/ (?!Mozilla|AppleWebKit|Chrome|Safari)[\w.@-]+\/[\d.]+[\w.-]*(?= |$)/g, ""))
    if (!own.getPreloadScripts().length) own.registerPreloadScript({ type: "frame", filePath: path.join(import.meta.dirname, "mouse.cjs") })
    // A page gets nothing of this computer.
    own.setPermissionRequestHandler((_, _what, answer) => answer(false))
    own.setPermissionCheckHandler(() => false)
    return own
  }

  async function start(bot: string, folder: string, anew: boolean): Promise<BrowserContext> {
    const own = await profile(folder), downloads = path.join(folder, "downloads"), webPreferences = { session: own, sandbox: true, contextIsolation: true, backgroundThrottling: false }
    if (anew) { await own.clearStorageData(); await own.clearCache() }
    fs.rmSync(downloads, { recursive: true, force: true }) // what nobody took before it was stopped
    fs.mkdirSync(downloads, { recursive: true, mode: 0o700 })
    const wire = openWire(own, async () => {
      const contents = take(new WebContentsView({ webPreferences }))
      opens(contents)
      await contents.loadURL("about:blank")
      return contents
    })
    /** A page that another one opens is one of the same bot's. */
    const opens = (c: WebContents) => c.setWindowOpenHandler(() => ({
      action: "allow", outlivesOpener: true,
      createWindow: (options) => { const contents = take(new WebContentsView({ ...options, webPreferences: { ...options.webPreferences, ...webPreferences } })); opens(contents); void wire.add(contents, c).catch(() => {}); return contents },
    }))
    const offer = (_: unknown, item: Electron.DownloadItem, from: WebContents) => {
      if (theirs(from)) return // as in any browser, they are asked where it goes
      const guid = randomUUID()
      item.setSavePath(path.join(downloads, guid))
      wire.offered(from, guid, { url: item.getURL(), name: item.getFilename(), cancel: () => item.cancel() })
      item.once("done", (_, state) => wire.arrived(guid, state === "completed"))
    }
    own.on("will-download", offer)
    wires.set(bot, wire)
    const end = () => { own.off("will-download", offer); wire.over.close(); if (wires.get(bot) === wire) wires.delete(bot) }
    try {
      const context = await joinPages(wire.over, downloads)
      context.on("close", end)
      return context
    } catch (e) { end(); throw e }
  }

  const browsers: Browsers = openBrowsers({ folder, wayOut, check: async () => undefined }, { most: Infinity, ...o, start })
  return {
    browsers,
    /** Shows a page in a window, or lets it rest again. Gives the page, if it is there. */
    show(bot: string, target: string, where?: { window: BaseWindow; at: Rectangle }): WebContents | undefined {
      const contents = wires.get(bot)?.of(target), v = contents && views.get(contents)
      if (!v) return
      if (!where) { rest(v); return contents }
      if (!where.window.contentView.children.includes(v)) where.window.contentView.addChildView(v)
      v.setBorderRadius(10)
      v.setBounds(where.at)
      return contents
    },
    /** Who gets to choose when the page in front asks for a file. */
    choosing: async (bot: string, target: string, who: "bot" | "person"): Promise<void> => { const w = wires.get(bot), c = w?.of(target); if (w && c) await w.asks(c, who === "bot") },
    async close(): Promise<void> {
      if (closed) return
      closed = true
      await browsers.close()
      if (resting && !resting.isDestroyed()) resting.destroy()
    },
  }
}
export type Pages = ReturnType<typeof openPages>
