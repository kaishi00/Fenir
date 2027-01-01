// How one bot's pages in the app are driven: as if they were a browser of their own, over Electron's own way into a
// page. So no port is open that another program could use, and who drives one bot's pages can't see another's.
import { setTimeout as pause } from "node:timers/promises"
import type { Session, WebContents } from "electron"

type Message = { id?: number; method?: string; params?: Record<string, unknown>; sessionId?: string; result?: unknown; error?: { message: string } }
type One = { contents: WebContents; target: string; frame: string; /** Who listens to the page itself. The first is its driver. */ sessions: string[]; children: Set<string> }

/** Settled once something has drawn a page in this app. */
const draws = Promise.withResolvers<void>()

/** `create`: makes a page. Popups come through `add`. */
export function openWire(own: Session, create: () => Promise<WebContents>) {
  const pages = new Map<WebContents, One>(), context = "fenir", wholes = new Set<string>()
  let n = 0, attaching = false, closed = false
  const info = (p: One, opener?: One) => ({ targetId: p.target, type: "page", title: "", url: p.contents.getURL() || "about:blank", attached: true, canAccessOpener: false, browserContextId: context, ...(opener ? { openerId: opener.target } : {}) })
  const say = (m: Message) => { if (!closed) over.onmessage?.(m) }
  const attached = (p: One, sessionId: string, opener?: One) => say({ method: "Target.attachedToTarget", params: { sessionId, targetInfo: info(p, opener), waitingForDebugger: false } })

  /** What draws for the pages can take seconds to start on a busy computer. Until then they lose every key, and nothing can be clicked. If it never does, they can still be read. Once it draws one, no other waits: on a Mac, one that hangs holds up those that are new. */
  const drawn = (c: WebContents): Promise<void> => Promise.race([draws.promise, c.executeJavaScript("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(0))))").then(() => draws.resolve(), () => {}), pause(30_000, undefined, { ref: false })])

  async function add(contents: WebContents, opener?: WebContents): Promise<One> {
    const d = contents.debugger
    d.attach("1.3")
    const { targetInfo } = await d.sendCommand("Target.getTargetInfo") as { targetInfo: { targetId: string } }, { frameTree } = await d.sendCommand("Page.getFrameTree") as { frameTree: { frame: { id: string } } }
    // A bot types and clicks also while the person is in another window or page.
    await d.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true })
    if (!opener) await drawn(contents) // what another page opened, draws as that one does
    const p: One = { contents, target: targetInfo.targetId, frame: frameTree.frame.id, sessions: [`page-${++n}`], children: new Set() }
    pages.set(contents, p)
    d.on("message", (_, method, params, sessionId) => {
      if (method === "Target.attachedToTarget") p.children.add(params.sessionId)
      if (method === "Target.detachedFromTarget") p.children.delete(params.sessionId)
      for (const s of sessionId ? [sessionId] : p.sessions) say({ sessionId: s, method, params })
    })
    const gone = () => { if (pages.delete(contents)) for (const sessionId of p.sessions) say({ method: "Target.detachedFromTarget", params: { sessionId, targetId: p.target } }) }
    d.on("detach", gone)
    contents.on("destroyed", gone)
    if (attaching) attached(p, p.sessions[0]!, opener && pages.get(opener))
    return p
  }

  const byTarget = (id: unknown) => [...pages.values()].find((p) => p.target === id) ?? no("No such page")
  const no = (why: string): never => { throw new Error(why) }
  /** What is meant for the whole browser. Only what these pages need, and only for them. */
  async function whole(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case "Browser.getVersion": return { protocolVersion: "1.3", product: `Chrome/${process.versions.chrome}`, revision: "", userAgent: own.getUserAgent(), jsVersion: process.versions.v8 }
      case "Target.setAutoAttach": attaching = true; for (const p of pages.values()) attached(p, p.sessions[0]!); return {}
      case "Target.getTargetInfo": return { targetInfo: { targetId: context, type: "browser", title: "", url: "", attached: true, canAccessOpener: false } }
      case "Target.createTarget": return { targetId: (await add(await create())).target }
      case "Target.closeTarget": byTarget(params.targetId).contents.close(); return { success: true }
      case "Target.attachToBrowserTarget": { const sessionId = `whole-${++n}`; wholes.add(sessionId); return { sessionId } }
      case "Target.attachToTarget": { const p = byTarget(params.targetId), sessionId = `more-${++n}`; p.sessions.push(sessionId); return { sessionId } }
      case "Target.detachFromTarget": wholes.delete(params.sessionId as string); for (const p of pages.values()) p.sessions = p.sessions.filter((s, i) => i === 0 || s !== params.sessionId); return {}
      case "Browser.setDownloadBehavior": return {} // they come from `offered`
      case "Browser.cancelDownload": offers.get(params.guid as string)?.(); return {}
      default: return no(`The app doesn't do ${method}`)
    }
  }
  async function to(p: One, method: string, params: Record<string, unknown>): Promise<unknown> {
    if (method === "Target.attachToTarget" || (method === "Target.detachFromTarget" && !p.children.has(params.sessionId as string))) return whole(method, params)
    // Electron answers in order, so this would wait for the very page that it should stop.
    if (method === "Page.stopLoading") { p.contents.stop(); return {} }
    if (method === "Input.dispatchMouseEvent" && params.type !== "mouseMoved") {
      const one = { contents: p.contents, type: params.type === "mousePressed" ? "mouseDown" : params.type === "mouseReleased" ? "mouseUp" : "mouseWheel", x: Math.round(params.x as number), y: Math.round(params.y as number) }
      ours.push(one)
      try { return await p.contents.debugger.sendCommand(method, params) } finally { setTimeout(() => { const i = ours.indexOf(one); if (i >= 0) ours.splice(i, 1) }, 200) }
    }
    return p.contents.debugger.sendCommand(method, params)
  }
  async function run({ method = "", params = {}, sessionId }: Message): Promise<unknown> {
    // A part of a page from another site never goes on in Electron once it was held here.
    if (sessionId && method === "Target.setAutoAttach") params = { ...params, waitForDebuggerOnStart: false }
    if (!sessionId || wholes.has(sessionId)) return whole(method, params)
    for (const p of pages.values()) {
      if (p.sessions.includes(sessionId)) return to(p, method, params)
      if (p.children.has(sessionId)) return p.contents.debugger.sendCommand(method, params, sessionId)
    }
    return no("This page is gone")
  }
  const over: { onmessage?: (m: object) => void; onclose?: (why?: string) => void; send(m: object): void; close(): void } = {
    send(m: Message) { void run(m).then((result) => ({ result: result ?? {} }), (e) => ({ error: { message: (e as Error).message } })).then((said) => say({ id: m.id!, ...(m.sessionId ? { sessionId: m.sessionId } : {}), ...said })) },
    close() { if (closed) return; closed = true; for (const { contents: c } of pages.values()) if (!c.isDestroyed()) c.close(); over.onclose?.() },
  }

  /** What is pressed or turned for the bot, which a page can't tell from a hand. */
  const ours: { contents: WebContents; type: string; x: number; y: number }[] = []
  const offers = new Map<string, () => void>()
  return {
    over, add,
    /** One that a page offers, which goes to `guid` in the folder for them. */
    offered(contents: WebContents, guid: string, item: { url: string; name: string; cancel(): void }): void {
      offers.set(guid, item.cancel)
      say({ method: "Browser.downloadWillBegin", params: { frameId: pages.get(contents)?.frame ?? "", guid, url: item.url, suggestedFilename: item.name } })
    },
    arrived(guid: string, whole: boolean): void { offers.delete(guid); say({ method: "Browser.downloadProgress", params: { guid, totalBytes: 0, receivedBytes: 0, state: whole ? "completed" : "canceled" } }) },
    /** Whether the person's own hand did this, and nothing that drives the page. */
    byHand: (contents: WebContents, type: string, x: number, y: number): boolean => !ours.some((o) => o.contents === contents && o.type === type && Math.abs(o.x - x) < 2 && Math.abs(o.y - y) < 2),
    /** Whether a page's wish for a file goes to who drives it. Otherwise the person gets to choose one. */
    async asks(contents: WebContents, enabled: boolean): Promise<void> {
      const p = pages.get(contents)
      for (const s of p ? [undefined, ...p.children] : []) await contents.debugger.sendCommand("Page.setInterceptFileChooserDialog", { enabled }, s).catch(() => {})
    },
    has: (contents: WebContents): boolean => pages.has(contents),
    of: (target: string): WebContents | undefined => [...pages.values()].find((p) => p.target === target)?.contents,
  }
}
export type Wire = ReturnType<typeof openWire>
