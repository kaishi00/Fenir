// What only the app's pages have to do. Run by pages.ts, inside Electron.
import assert from "node:assert/strict"
import dgram from "node:dgram"
import { once } from "node:events"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { describe, test } from "node:test"
import { setTimeout as pause } from "node:timers/promises"
import { BaseWindow, clipboard, webContents } from "electron"
import { openPages } from "../../src/pages.ts"
import { filter, folder, lan, person, ref, site, until } from "../../../browser/test/rig.ts"

const counter = `<title>Count</title><button onclick="this.textContent = +this.textContent + 1">0</button><label>Note <input></label>`

describe("the app's pages", { timeout: 240_000 }, () => {
  test("a page goes on as it is when its window closes, is minimized, and opens again", async (t) => {
    const dir = folder(t), web = await site(t, (_, r) => r.end(counter)), f = await filter(t, dir, { "site.test": web.port }), p = openPages({ folder: dir, wayOut: f.at })
    t.after(() => p.close())
    const open = () => { const w = new BaseWindow({ width: 1000, height: 700 }); t.after(() => { if (!w.isDestroyed()) w.destroy() }); return w }, at = { x: 300, y: 0, width: 700, height: 700 }
    let d = await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const c = webContents.getAllWebContents().find((x) => x.getURL() === "http://site.test/")!, target = (await c.debugger.sendCommand("Target.getTargetInfo")).targetInfo.targetId as string
    const press = async (n: number) => { d = await p.browsers.act("nova", "c1", { do: "click", ref: ref(d.page!.text.includes("button") ? d.page!.text : (await p.browsers.act("nova", "c1", { do: "read" })).page!.text, /button/), page: d.page!.number }); assert.equal(await c.executeJavaScript("document.querySelector('button').textContent"), String(n), d.why) }
    await press(1)
    const w = open()
    p.show("nova", target, { window: w, at })
    await until("the page in the window", async () => await c.executeJavaScript("innerWidth") === 700)
    await press(2)
    w.minimize()
    p.show("nova", target) // which the app does when its window goes
    await press(3)
    p.show("nova", target, { window: w, at })
    p.show("nova", target)
    w.destroy()
    await press(4)
    const look = await p.browsers.act("nova", "c1", { do: "look" })
    assert.equal(look.done, "yes", look.why)
    assert.deepEqual([look.picture!.width, look.picture!.height], [1280, 800])
    p.show("nova", target, { window: open(), at })
    await press(5)
    assert.equal(web.seen.filter((u) => u === "/").length, 1, "it was never opened again")
  })

  test("a key counts also while a page hasn't drawn anything yet", async (t) => {
    const dir = folder(t), web = await site(t, (q, r) => r.end(q.url === "/next" ? `<body onkeydown="fetch('/pressed')">` : "<h1>Page</h1>")), f = await filter(t, dir, { "site.test": web.port }), p = openPages({ folder: dir, wayOut: f.at })
    t.after(() => p.close())
    const { page } = await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const next = await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/next", page: page!.number })
    assert.equal((await p.browsers.act("nova", "c1", { do: "key", key: "a", page: next.page!.number })).done, "yes")
    await until("the key", () => web.seen.includes("/pressed"), 2000)
  })

  test("a page that hangs ends with its tab", async (t) => {
    const dir = folder(t), web = await site(t, (_, r) => r.end("<script>onunload = onpagehide = () => navigator.sendBeacon('/bye')</script><h1>Page</h1>")), f = await filter(t, dir, { "site.test": web.port }), p = openPages({ folder: dir, wayOut: f.at })
    t.after(() => p.close())
    await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const c = webContents.getAllWebContents().find((x) => x.getURL() === "http://site.test/")!, pid = c.getOSProcessId()
    c.executeJavaScript("fetch('/hangs'); for (const end = Date.now() + 25000; Date.now() < end;);").catch(() => {})
    await until("that it hangs", () => web.seen.includes("/hangs"))
    await p.browsers.takeOver("nova", "c1")
    await p.browsers.input("nova", "c1", { do: "close", tab: 1 })
    await until("its end", () => { try { process.kill(pid, 0); return false } catch { return true } }, 8000)
  })

  test("the mouse's buttons go back and forward in the page that they are pressed in", { tags: ["app.back"] }, async (t) => {
    const dir = folder(t), web = await site(t, (q, r) => r.end(`<h1>${q.url}</h1>`)), f = await filter(t, dir, { "site.test": web.port }), p = openPages({ folder: dir, wayOut: f.at })
    t.after(() => p.close())
    const { page } = await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/one" })
    await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/two", page: page!.number })
    const c = webContents.getAllWebContents().find((c) => c.getURL() === "http://site.test/two")!
    if (!c.debugger.isAttached()) c.debugger.attach()
    for (const [button, to] of [["back", "one"], ["forward", "two"]] as const) {
      for (const type of ["mousePressed", "mouseReleased"]) await c.debugger.sendCommand("Input.dispatchMouseEvent", { type, x: 300, y: 300, button, clickCount: 1 })
      await until(`page ${to}`, () => c.getURL() === `http://site.test/${to}`, 5000)
    }
  })

  test("a filter that is away for a moment is asked again", async (t) => {
    const early = http.createServer(), late = http.createServer((_, r) => { r.setHeader("content-type", "text/html"); r.end("<h1>One</h1>") }).on("connect", (_, c) => c.destroy())
    early.listen(0, "127.0.0.1")
    await once(early, "listening")
    const { port } = early.address() as AddressInfo, p = openPages({ folder: folder(t), wayOut: `127.0.0.1:${port}` })
    early.close()
    t.after(async () => { await p.close(); late.closeAllConnections(); late.close() })
    const d = p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })
    await until("the page", () => webContents.getAllWebContents().some((c) => c.getURL() === "http://site.test/" || c.getURL() === "chrome-error://chromewebdata/"))
    late.listen(port, "127.0.0.1")
    assert.match((await d).page!.text, /One/)
  })

  test("a bot that is stopped while the filter is away stops at once", async (t) => {
    const gone = http.createServer().listen(0, "127.0.0.1")
    await once(gone, "listening")
    const p = openPages({ folder: folder(t), wayOut: `127.0.0.1:${(gone.address() as AddressInfo).port}` }), stop = new AbortController()
    gone.close()
    t.after(() => p.close())
    const d = p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" }, stop.signal)
    await pause(5000) // the fifth wait, of four seconds, began about a second ago
    const from = Date.now()
    stop.abort()
    assert.notEqual((await d).done, "yes")
    assert.ok(Date.now() - from < 1500, `it took ${Date.now() - from} ms`)
  })

  test("a site that answered isn't asked again when the filter goes away after that", async (t) => {
    let asked = 0
    const way = http.createServer((q, r) => { if (!q.url!.endsWith("/once")) return void r.end("Two"); asked++; way.close(); r.writeHead(302, { location: "http://two.test/", connection: "close" }).end() }).on("connect", (_, c) => c.destroy())
    way.listen(0, "127.0.0.1")
    await once(way, "listening")
    const { port } = way.address() as AddressInfo, p = openPages({ folder: folder(t), wayOut: `127.0.0.1:${port}` })
    t.after(async () => { await p.close(); way.closeAllConnections(); way.close() })
    const d = p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/once" })
    await until("the filter to be away", () => !way.listening)
    await pause(100)
    way.listen(port, "127.0.0.1")
    await d
    assert.equal(asked, 1)
  })

  test("what the bot presses and types is never taken for the person's hand", async (t) => {
    const touched: unknown[] = [], dir = folder(t), web = await site(t, (q, r) => r.end(`<form action="/sent"><label>Note <input name=n></label></form><button>Press</button>`)), f = await filter(t, dir, { "site.test": web.port }), p = openPages({ folder: dir, wayOut: f.at }, { touched: (_, how) => { touched.push(how) } }), w = new BaseWindow({ width: 1000, height: 700 })
    t.after(async () => { await p.close(); w.destroy() })
    let d = await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const c = webContents.getAllWebContents().find((x) => x.getURL() === "http://site.test/")!, target = (await c.debugger.sendCommand("Target.getTargetInfo")).targetInfo.targetId as string
    p.show("nova", target, { window: w, at: { x: 0, y: 0, width: 800, height: 600 } })
    d = await p.browsers.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Press/), page: d.page!.number })
    d = await p.browsers.act("nova", "c1", { do: "key", key: "Tab", page: d.page!.number })
    d = await p.browsers.act("nova", "c1", { do: "type", ref: ref((await p.browsers.act("nova", "c1", { do: "read" })).page!.text, /Note/), text: "pear", enter: true, page: d.page!.number })
    await until("what was sent", () => web.seen.includes("/sent?n=pear"))
    assert.deepEqual(touched, [])
    c.focus()
    c.sendInputEvent({ type: "keyDown", keyCode: "a" })
    await until("the person's own", () => touched.length)
    // What is pasted in any way counts as their words, and so does what Windows types with AltGr, which comes as Ctrl and Alt.
    const copied = await clipboard.readText()
    try {
      await clipboard.writeText("plum31")
      c.sendInputEvent({ type: "keyDown", keyCode: "Insert", modifiers: ["shift"] })
      await until("what was pasted", () => touched.some((x) => (x as { text?: string }).text === "plum31"))
      c.sendInputEvent({ type: "keyDown", keyCode: "q", modifiers: ["control", "alt"] })
      await until("what AltGr typed", () => touched.some((x) => (x as { text?: string }).text === "q"))
    } finally { await clipboard.writeText(copied) }
  })

  test("a browser starts also while others are just ending", async (t) => {
    const p = await person(t, { "/": "<h1>One</h1>" }), address = "http://site.test/"
    for (let i = 0; i < 12; i++) {
      const before = p.open()
      await before.act("nova", "c1", { do: "open", address })
      const next = p.open(), opening = next.act("remy", "c1", { do: "open", address })
      await pause(i * 3) // somewhere in the other's start
      const ending = before.close(), d = await opening
      assert.match(d.page?.text ?? JSON.stringify(d), /One/)
      await Promise.all([ending, next.close()])
    }
  })

  test("nothing that a page does gets around the way out", async (t) => {
    const dir = folder(t), web = await site(t, (_, r) => r.end("<h1>Page</h1>")), home = await site(t, (_, r) => { r.setHeader("access-control-allow-origin", "*"); r.end("home") }, "0.0.0.0"), f = await filter(t, dir, { "site.test": web.port }), p = openPages({ folder: dir, wayOut: f.at })
    t.after(() => p.close())
    const udp = dgram.createSocket("udp4"), came: string[] = []
    udp.on("message", () => { came.push("udp") })
    udp.bind(0, "0.0.0.0")
    await once(udp, "listening")
    t.after(() => udp.close())
    await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })
    const c = webContents.getAllWebContents().find((x) => x.getURL() === "http://site.test/")!
    for (const host of [lan, "127.0.0.1", "localhost"]) {
      await c.executeJavaScript(`(async () => { const at = "${host}:${home.port}"
        await fetch("http://" + at + "/fetch", { mode: "no-cors" }).catch(() => {})
        await new Promise((r) => { const s = new WebSocket("ws://" + at + "/socket"); s.onerror = s.onclose = s.onopen = r })
        await new Promise((r) => { const i = new Image(); i.onload = i.onerror = r; i.src = "http://" + at + "/image" })
        const c = new RTCPeerConnection({ iceServers: [{ urls: "stun:${host}:${udp.address().port}" }] }); c.createDataChannel("x"); await c.setLocalDescription(await c.createOffer()); await new Promise((r) => setTimeout(r, 1500)); c.close() })()`)
    }
    assert.deepEqual([home.seen, came], [[], []])
    assert.ok(f.refused.length, "they were asked of the way out")
  })

  test("sites see Chromium, not an app around it", async (t) => {
    const dir = folder(t), said: string[] = [], web = await site(t, (q, r) => { said.push(q.headers["user-agent"]!); r.end("<h1 id=a></h1><script>a.textContent = navigator.userAgent</script>") }), f = await filter(t, dir, { "site.test": web.port }), p = openPages({ folder: dir, wayOut: f.at })
    t.after(() => p.close())
    const d = await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })
    assert.match(said[0]!, /^Mozilla\/5\.0 \([^)]+\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/[\d.]+ Safari\/537\.36$/)
    assert.ok(d.page!.text.includes(said[0]!))
  })

  test("a page gets nothing of this computer, and one bot's sign-ins are never another's", async (t) => {
    const dir = folder(t), web = await site(t, (q, r) => { if (q.url === "/in") r.setHeader("set-cookie", "who=gia; Max-Age=9999"); r.end(`<h1>${/who=gia/.test(q.headers.cookie ?? "") ? "Known" : "Stranger"}</h1>`) }), f = await filter(t, dir, { "site.test": web.port }), p = openPages({ folder: dir, wayOut: f.at })
    t.after(() => p.close())
    const open = async (bot: string, at: string) => { const now = (await p.browsers.act(bot, "c1", { do: "read" })).page?.number; return (await p.browsers.act(bot, "c1", { do: "open", address: `http://site.test${at}`, ...(now ? { page: now } : {}) })).page!.text }
    await open("nova", "/in")
    assert.match(await open("nova", "/"), /Known/)
    assert.match(await open("remy", "/"), /Stranger/)
    const c = webContents.getAllWebContents().find((x) => x.getURL() === "http://site.test/")!
    assert.deepEqual(await c.executeJavaScript(`Promise.all([typeof require, typeof process, Notification.permission, navigator.mediaDevices ? navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "heard", () => "no") : "no"])`), ["undefined", "undefined", "denied", "no"])
  })
})
