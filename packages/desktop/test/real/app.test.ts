// The real app, with a real server behind it. It needs Electron's program, which a plain install doesn't get:
//   node packages/desktop/node_modules/electron/install.js
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import type { Server as Web } from "node:http"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { createRequire } from "node:module"
import fs from "node:fs"
import path from "node:path"
import { test as anyTest, type TestContext } from "node:test"
import { setTimeout as pause } from "node:timers/promises"
import { _electron, expect as expects, type ElectronApplication, type Page } from "@playwright/test"
import { openPeople } from "../../../server/src/people.ts"
import { openAsks } from "../../../runner/src/asks.ts"
import { openBrowser } from "../../../server/src/browser.ts"
import { openChats } from "../../../server/src/chats.ts"
import { Refused } from "../../../server/src/commands.ts"
import { serve } from "../../../server/src/routes.ts"
import { openAppAsks } from "../../../server/src/runner-asks.ts"
import { openServer } from "../../../server/src/storage.ts"
import { folder, until } from "../../../runner/test/helpers.ts"
import { ref } from "../../../browser/test/rig.ts"
import { usualPortion } from "@fenir/protocol"

/** A busy computer can take a while to start the app and show a page. */
const expect = expects.configure({ timeout: 15_000 })
const main = path.join(import.meta.dirname, "..", ".."), password = "a password of Ana's"
const program = createRequire(import.meta.url)("electron") as unknown as string

/** One that hangs ends by itself, and the others still run. */
const test = (name: string, o: { tags: string[]; skip?: string | boolean }, run: (t: TestContext) => Promise<void>) => void anyTest(name, { timeout: 120_000, ...o }, run)
/** What a page that stands still never answers fails early, and says what it was. */
const soon = <T>(what: string, is: Promise<T>): Promise<T> => Promise.race([is, pause(20_000, undefined, { ref: false }).then(() => { throw new Error(`Waited in vain for ${what}`) })])

async function fenir(t: TestContext) {
  const server = openServer(folder(t)), people = openPeople(server), appAsks = openAppAsks(server, people), f = { web: undefined as Web | undefined, port: 0, get at() { return `localhost:${f.port}` }, start, stop }
  await people.setUp(people.setUpCode()!, "Ana", password, "The start")
  async function start(): Promise<void> {
    f.web = serve(server, { people, appAsks, web: path.join(main, "..", "web", "dist") })
    f.web.listen(f.port, "127.0.0.1")
    await once(f.web, "listening")
    f.port = (f.web.address() as AddressInfo).port
  }
  async function stop(): Promise<void> { const gone = once(f.web!, "close"); f.web!.close(); f.web!.closeAllConnections(); await gone }
  await start()
  t.after(async () => { await stop().catch(() => {}); server.close() })
  return Object.assign(f, { server, people, appAsks })
}
/** `opened`: what it gave to the computer's own browser. */
async function start(t: TestContext, kept: string): Promise<{ app: ElectronApplication; page: Page; opened(): Promise<string[]> }> {
  const app = await _electron.launch({ executablePath: program, args: [main], env: { ...process.env as Record<string, string>, FENIR_APP_FOLDER: kept } })
  // It ends also if a page that stands still keeps it from closing.
  const own = app.process()
  t.after(async () => { await Promise.race([app.close().catch(() => {}), pause(15_000, undefined, { ref: false })]); own.kill("SIGKILL") })
  const page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  await app.evaluate(({ shell }) => { const all: string[] = (globalThis as any).opened = []; shell.openExternal = async (u) => { all.push(u) } })
  return { app, page, opened: () => app.evaluate(() => (globalThis as any).opened) }
}
/** The web app keeps itself for when there is no connection, a while after it opened. Without that, the app's own page comes. */
const forget = (app: ElectronApplication) => app.evaluate(({ session }) => session.fromPartition("persist:fenir").clearStorageData({ storages: ["serviceworkers", "cachestorage"] }))
/** It has ended, so another one can start with what it kept. */
async function quit(app: ElectronApplication): Promise<void> { const p = app.process(), gone = p.exitCode === null ? once(p, "exit") : undefined; await app.evaluate(({ app }) => app.quit()).catch(() => {}); await gone }
const windows = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()))
const type = async (page: Page, at: string): Promise<void> => { await page.getByLabel("Address").fill(at); await page.getByRole("button", { name: "Connect" }).click() }
/** It looks for up to 8 seconds at each step, which a busy computer that just started the app can need more than. Then this presses Connect again, as a person would. If Fenir's page doesn't come, it says what the window shows instead. */
async function connect(page: Page, at: string): Promise<void> {
  await type(page, at)
  const again = page.getByText("There’s no Fenir at", { exact: false }).waitFor({ timeout: 40_000 }).then(() => type(page, at))
  again.catch(() => {}) // It came at once.
  await page.waitForURL((u) => u.protocol !== "file:", { timeout: 60_000, waitUntil: "commit" }).catch(async (e) => { throw new Error(`Fenir's page didn't come. The window shows: ${await page.locator("body").innerText().catch(() => "nothing")}`, { cause: e }) })
}
async function signIn(page: Page): Promise<void> {
  await page.getByLabel("Name").fill("Ana")
  await page.getByLabel("Password", { exact: true }).fill(password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("link", { name: "Home" }).first()).toBeVisible()
}

test("it finds the person's Fenir, shows their chats, and goes on without its window", { tags: ["desktop.open"] }, async (t) => {
  const f = await fenir(t), kept = folder(t)
  let { app, page } = await start(t, kept)
  await type(page, "localhost:1")
  await expect(page.getByRole("alert")).toContainText("There’s no Fenir at localhost:1")
  await connect(page, f.at)
  await signIn(page)
  await page.evaluate(() => { (globalThis as any).same = true })

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await expect.poll(() => windows(app)).toEqual([false])
  assert.equal(await soon("its page to reach Fenir with its window closed", page.evaluate(async () => (await fetch("/v1/house")).ok)), true, "it can't reach Fenir with its window closed")
  await app.evaluate(({ app }) => { app.emit("second-instance") })
  await expect.poll(() => windows(app)).toEqual([true])
  assert.equal(await soon("its page to answer once it is open again", page.evaluate(() => (globalThis as any).same)), true, "the page isn't the same one")

  await quit(app)
  ;({ app, page } = await start(t, kept))
  await expect(page.getByRole("link", { name: "Home" }).first()).toBeVisible()
})

test("its page goes up to the window's top edge, with nothing to press under the system's buttons", { tags: ["desktop.open"] }, async (t) => {
  const f = await fenir(t), { app, page } = await start(t, folder(t))
  if (process.platform !== "darwin") await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]!, all: unknown[] = (globalThis as any).marks = [], set = w.setTitleBarOverlay.bind(w); w.setTitleBarOverlay = (o) => { all.push(o.symbolColor); set(o) } })
  await connect(page, f.at)
  await signIn(page)
  await page.getByRole("link", { name: /^New session|^Fenir/ }).first().click()
  const top = page.locator(".top.its")
  await expect(top).toBeVisible()
  const at = await page.evaluate(() => { const e = document.body.appendChild(document.createElement("div")); e.style.height = "env(titlebar-area-height, 0px)"; const over = e.offsetHeight; e.remove(); return { over, top: document.querySelector(".top.its")!.getBoundingClientRect().top, under: [...document.querySelectorAll("a, button, input, textarea")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.bottom > 0 && r.top < over - 1 }).map((e) => e.textContent) } })
  assert.ok(at.over > 0, "the system's buttons lie in a title bar of their own")
  assert.equal(at.top, 0)
  assert.deepEqual(at.under, [])
  // Dark signs on a bot's pale color, and light ones on the dark page.
  if (process.platform === "darwin") return
  await expect.poll(() => app.evaluate(() => (globalThis as any).marks.at(-1))).toBe("#080b14")
  await page.getByRole("link", { name: "Files" }).first().click()
  await expect.poll(() => app.evaluate(() => (globalThis as any).marks.at(-1)), { timeout: 15_000 }).toBe(await page.evaluate(() => document.documentElement.dataset.brightness) === "light" ? "#080b14" : "#eef2ff")
})

test("a Fenir from before that gets a window with a title bar, also at the next start, until it is updated", { tags: ["desktop.open"] }, async (t) => {
  const f = await fenir(t), at = `http://${f.at}/`, kept = folder(t), asked: string[] = []
  const before = async (app: ElectronApplication) => app.context().route(at, async (r) => { asked.push(r.request().url()); const a = await r.fetch(); await r.fulfill({ response: a, body: (await a.text()).replace(/<meta name="fenir-top"[^>]*>/, "") }) })
  /** How high the system's buttons lie over the page, and how many windows there are. */
  const over = async (app: ElectronApplication): Promise<unknown> => {
    const all = app.windows(), e = all[0] && await all[0].evaluate(() => { if (location.protocol === "file:" || !document.querySelector("label")) return; const e = document.body.appendChild(document.createElement("div")); e.style.height = "env(titlebar-area-height, 0px)"; const high = e.offsetHeight; e.remove(); return high }).catch(() => undefined)
    return [all.length, e === undefined ? undefined : e > 0]
  }
  const one = await start(t, kept)
  await before(one.app)
  await connect(one.page, f.at).catch(() => {}) // its window can be gone by then
  await expect.poll(() => over(one.app), { timeout: 20_000 }).toEqual([1, false])
  await expect.poll(() => windows(one.app)).toEqual([true])
  await quit(one.app)
  // By now it is updated. The window of this start still has its title bar, and the one after it none.
  const two = await start(t, kept)
  await expect.poll(() => over(two.app), { timeout: 20_000 }).toEqual([1, false])
  await quit(two.app)
  const three = await start(t, kept)
  await expect.poll(() => over(three.app), { timeout: 20_000 }).toEqual([1, true])
  assert.ok(asked.length >= 2)
})

for (const keeps of [false, true]) test(`when Fenir doesn't answer it says so, and opens by itself once it does${keeps ? ", also where the web app keeps itself" : ""}`, { tags: ["desktop.open"] }, async (t) => {
  const f = await fenir(t), kept = folder(t), one = await start(t, kept)
  await connect(one.page, f.at)
  await expect(one.page.getByLabel("Name")).toBeVisible()
  if (keeps) await until("the web app to keep itself", () => one.page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active), 15_000)
  else await forget(one.app)
  await quit(one.app)
  await f.stop()
  const { page } = await start(t, kept)
  // The web app keeps itself for when there's no connection, and then says it and goes on by itself. Otherwise the app does.
  await expect(page.getByText(keeps ? /no connection/i : /doesn’t answer/i).first()).toBeVisible()
  await f.start()
  await expect(page.getByLabel("Name")).toBeVisible({ timeout: 20_000 })
})

test("it still opens by itself after someone tried again in vain", { tags: ["desktop.open"] }, async (t) => {
  const f = await fenir(t), kept = folder(t), one = await start(t, kept)
  await connect(one.page, f.at)
  await expect(one.page.getByLabel("Name")).toBeVisible()
  await forget(one.app)
  await quit(one.app)
  await f.stop()
  const broken = http.createServer((_, res) => void res.writeHead(502).end()).listen(f.port, "127.0.0.1")
  await once(broken, "listening")
  t.after(() => { broken.close(); broken.closeAllConnections() })
  const { page } = await start(t, kept)
  await page.getByRole("button", { name: "Try again" }).click()
  await expect(page.getByText("There’s no Fenir at", { exact: false })).toBeVisible()
  broken.close()
  broken.closeAllConnections()
  await f.start()
  await expect(page.getByLabel("Name")).toBeVisible({ timeout: 20_000 })
})

test("whoever looks for another Fenir meanwhile isn't taken back when the old one answers after all", { tags: ["desktop.open"] }, async (t) => {
  const f = await fenir(t), kept = folder(t), one = await start(t, kept)
  await connect(one.page, f.at)
  await expect(one.page.getByLabel("Name")).toBeVisible()
  await forget(one.app)
  await quit(one.app)
  await f.stop()
  // In its place, something that takes its time and is a Fenir in the end.
  let asked = 0, go = () => {}
  const held = new Promise<void>((r) => { go = r }), slow = http.createServer(async (q, res) => { if (q.url !== "/v1/house") return void res.writeHead(502).end(); asked++; await held; res.setHeader("content-type", "application/json").end('{"setUp":true}') }).listen(f.port, "127.0.0.1")
  await once(slow, "listening")
  t.after(() => { slow.close(); slow.closeAllConnections() })
  const { app, page } = await start(t, kept)
  await until("the search", () => asked, 20_000)
  await app.evaluate(({ Menu }) => { const find = (all: Electron.MenuItem[]): Electron.MenuItem | undefined => { for (const i of all) { if (i.label === "Use another Fenir") return i; const x = i.submenu && find(i.submenu.items); if (x) return x } }; find(Menu.getApplicationMenu()!.items)!.click() })
  await page.getByLabel("Address").fill("fenir.elsewhere")
  go()
  await new Promise((r) => setTimeout(r, 5000))
  await expect(page.getByLabel("Address")).toHaveValue("fenir.elsewhere")
  assert.equal(asked, 1, "nobody looks for the old one anymore")
})

test("only Fenir's pages open in the app, and no page gets at the computer", { tags: ["desktop.own"] }, async (t) => {
  const f = await fenir(t), { app, page, opened } = await start(t, folder(t))
  const other = http.createServer((_, res) => res.end("<h1>Another site</h1>")).listen(0, "127.0.0.1")
  await once(other, "listening")
  t.after(() => { other.close(); other.closeAllConnections() })
  const there = `http://127.0.0.1:${(other.address() as AddressInfo).port}/`
  await connect(page, f.at)
  await expect(page.getByLabel("Name")).toBeVisible()
  assert.deepEqual(await page.evaluate(() => [typeof (globalThis as any).fenir, typeof (globalThis as any).require, typeof (globalThis as any).process]), ["undefined", "undefined", "undefined"])

  await page.evaluate((u) => { location.href = u }, there)
  await expect.poll(opened).toEqual([there])
  await page.evaluate((u) => { window.open(u); window.open("file:///etc/passwd"); location.href = "file:///etc/passwd" }, `${there}two`)
  await expect.poll(opened).toEqual([there, `${there}two`])
  assert.equal(new URL(page.url()).host, f.at)
  assert.equal((await windows(app)).length, 1)
})

test("the mouse's buttons and the keys go back and forward, in Fenir's page and in the one of a bot, and never to the app's own", { tags: ["app.back"] }, async (t) => {
  const f = await fenir(t), { app, page } = await start(t, folder(t)), at = () => new URL(page.url()).pathname
  await connect(page, f.at)
  await signIn(page)
  const mouse = await page.context().newCDPSession(page), press = async (button: "back" | "forward") => { for (const type of ["mousePressed", "mouseReleased"] as const) await mouse.send("Input.dispatchMouseEvent", { type, x: 600, y: 300, button, clickCount: 1 }) }
  const menu = (label: string) => app.evaluate(({ BrowserWindow, Menu }, label) => { BrowserWindow.getAllWindows()[0]!.webContents.focus(); for (const m of Menu.getApplicationMenu()!.items) for (const i of m.submenu?.items ?? []) if (i.label === label) i.click() }, label)
  const length = await page.evaluate(() => history.length)
  await page.getByRole("link", { name: "Files" }).first().click()
  await page.getByRole("link", { name: "Skills" }).first().click()
  await expect.poll(at).toBe("/skills")
  await press("back")
  await expect.poll(at).toBe("/files")
  await press("forward")
  await expect.poll(at).toBe("/skills")
  await menu("Back")
  await expect.poll(at).toBe("/files")
  await press("back")
  await expect.poll(at).toBe("/")
  assert.equal(length, 1, "the page where one connects is still behind Fenir's")
  await press("back")
  await new Promise((r) => setTimeout(r, 500))
  assert.equal(new URL(page.url()).host, f.at)
})

const shop = `<title>Shop</title><body style="margin:0;font:16px sans-serif"><button style="display:block;width:100%;height:120px" onclick="this.textContent = 'Pressed ' + ++n">Press</button><label>Note <input id=note></label><script>let n = 0</script>`

test("a bot's browser is a real page beside the chat: both use it, and the bot goes on by itself after the person", { tags: ["browser.app"] }, async (t) => {
  const f = await fenir(t), kept = folder(t), { app, page } = await start(t, kept), person = (f.server.db.prepare("SELECT id FROM people").get() as { id: string }).id, a = f.server.access(person, f.server.personalSpace(person)), chats = openChats(f.server)
  const bot = chats.makeBot(a, randomUUID(), { name: "Nova" }).id, chat = chats.make(a, randomUUID(), bot).id
  chats.open(a).prepare("UPDATE bots SET browser = 1 WHERE id = ?").run(bot)
  const b = openBrowser(chats, { ready: () => { throw new Refused("There is none here") }, runnerOf: () => undefined, preparing: () => undefined, platform: () => "win32", portion: () => usualPortion }, { connected: () => false, ask: async () => undefined }, f.server.secrets, () => [], () => ({ home: "closed", administer: false, fenir: { port: 0, doors: [], addresses: [] } }), f.appAsks)
  await connect(page, f.at)
  await signIn(page)
  // A site without the internet, for this bot's pages only.
  await app.evaluate(({ session }, [at, html]) => { session.fromPath(at!).protocol.handle("https", () => new Response(html, { headers: { "content-type": "text/html" } })) }, [path.join(kept, "browsers", a.space, "browser", bot, "data"), shop])
  await page.goto(`http://${f.at}/chat/${chat}`)
  await page.getByRole("button", { name: "Nova’s browser" }).click()
  const panel = page.getByRole("complementary", { name: "Nova’s browser" })
  await expect(panel.getByRole("button", { name: "New tab" })).toBeVisible()
  await panel.getByLabel("Address").fill("ftp://shop.test")
  await page.keyboard.press("Enter")
  await expect(panel.getByRole("alert")).toHaveText("That didn’t work. Look at the page and try again.")
  await panel.getByLabel("Address").fill("shop.test")
  await page.keyboard.press("Enter")
  await expect(panel.getByRole("button", { name: "Shop", exact: true })).toBeVisible()
  await expect(panel.getByText("You’re using the browser.")).toBeVisible()
  await expect(panel.getByText("That didn’t work.")).toHaveCount(0)

  // The page lies where its frame is.
  const view = () => app.evaluate(({ BrowserWindow }) => { const v = BrowserWindow.getAllWindows()[0]!.contentView.children.find((c) => "webContents" in c) as Electron.WebContentsView | undefined; return v && { url: v.webContents.getURL(), ...v.getBounds() } })
  await until("the page in the window", async () => (await view())?.url === "https://shop.test/")
  let at = await view(), box = await panel.locator(".real-page").boundingBox()
  await until("the page in its frame", async () => { at = await view(); box = await panel.locator(".real-page").boundingBox(); return at && box && (["x", "y", "width", "height"] as const).every((k) => Math.abs(at![k] - box![k]) < 2) }, 5000)
  assert.ok(at!.width > 300 && at!.height > 300, JSON.stringify(at))

  const session = (f.server.db.prepare("SELECT id FROM sessions ORDER BY rowid DESC").get() as { id: string }).id
  assert.equal(await b.into(a, bot, session), true)
  /** As the person's own hand does it. */
  const hand = (text?: string) => app.evaluate(async ({ webContents }, text) => {
    const c = webContents.getAllWebContents().find((c) => c.getURL() === "https://shop.test/")!
    c.focus()
    if (text === undefined) { for (const type of ["mouseDown", "mouseUp"] as const) c.sendInputEvent({ type, x: 60, y: 60, button: "left", clickCount: 1 }); return }
    await c.executeJavaScript("document.querySelector('#note').focus()")
    for (const k of text) for (const type of ["keyDown", "char", "keyUp"] as const) c.sendInputEvent({ type, keyCode: k })
  }, text)
  const shows = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().find((c) => c.getURL() === "https://shop.test/")!.executeJavaScript("document.querySelector('button').textContent + ' ' + document.querySelector('#note').value"))
  await panel.getByRole("button", { name: "Pause" }).click()
  await expect(panel.getByText("Nova is paused.")).toBeVisible()
  // Work that had stopped to wait for it hears of it.
  chats.open(a).prepare("UPDATE chats SET waits = 1 WHERE id = ?").run(chat)
  await panel.getByRole("button", { name: "Let Nova go on" }).click()
  await expect(panel.getByText("Nova has the browser.")).toBeVisible()
  await until("Fenir to hear of it", () => chats.open(a).prepare("SELECT waits FROM chats WHERE id = ?").get(chat)!.waits === 0)
  let d = await b.act(a, chat, { do: "read" })
  d = await b.act(a, chat, { do: "click", ref: ref(d.page!.text, /Press/), page: d.page!.number })
  assert.equal(d.done, "yes", d.why)
  assert.equal(await shows(), "Pressed 1 ")
  await expect(panel.getByText("Nova has the browser.")).toBeVisible()

  // One click takes it, and what the bot decided before isn't done afterwards.
  await hand()
  await expect(panel.getByText("You’re using the browser.")).toBeVisible()
  await until("the press", async () => await shows() === "Pressed 2 ")
  await hand("walnut42")
  await until("the words", async () => /walnut42/.test(await shows()), 5000)
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText())
  await app.evaluate(async ({ clipboard, Menu }) => { await clipboard.writeText("birch77"); Menu.getApplicationMenu()!.items.find((i) => i.label === "Edit")!.submenu!.items.find((i) => i.label === "Paste")!.click() })
  await until("what was pasted", async () => /birch77/.test(await shows()), 5000).finally(() => app.evaluate(({ clipboard }, was) => clipboard.writeText(was), copied)) // whoever's computer this is gets back what they had
  const waiting = b.act(a, chat, { do: "click", ref: ref(d.page!.text, /Press/), page: d.page!.number })
  await expect(panel.getByText("Nova is about to go on.")).toBeVisible({ timeout: 15_000 })
  if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, Buffer.from(await app.evaluate(async ({ desktopCapturer }) => (await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1600, height: 1000 } }))[0]!.thumbnail.toPNG().toString("base64")), "base64"))
  await panel.getByRole("button", { name: "Go on now" }).click()
  const after = await waiting
  assert.equal(after.done, "no")
  assert.ok(!/walnut|birch/.test(JSON.stringify(after)), "the bot never reads what they typed or pasted")
  assert.match(await shows(), /^Pressed 2/)

  // It goes on without the window.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await until("no page in the window", async () => !await view())
  d = await b.act(a, chat, { do: "click", ref: ref(after.page!.text, /Pressed/), page: after.page!.number })
  assert.equal(d.done, "yes", d.why)
  assert.match(await shows(), /^Pressed 3/)
})

test("the person goes on in the page while Fenir is gone, and if the browser went on elsewhere meanwhile, what they see is the newest", { tags: ["browser.moves"] }, async (t) => {
  const f = await fenir(t), kept = folder(t), { app, page } = await start(t, kept), person = (f.server.db.prepare("SELECT id FROM people").get() as { id: string }).id, a = f.server.access(person, f.server.personalSpace(person)), chats = openChats(f.server)
  const bot = chats.makeBot(a, randomUUID(), { name: "Nova" }).id, chat = chats.make(a, randomUUID(), bot).id
  await connect(page, f.at)
  await signIn(page)
  const html = `<title>Shop</title><p id=who></p><button onclick="localStorage.who = 'Ana'; location.reload()">Sign in</button><script>who.textContent = localStorage.who ?? "Nobody"</script>`
  await app.evaluate(({ session }, [at, html]) => { session.fromPath(at!).protocol.handle("https", () => new Response(html, { headers: { "content-type": "text/html" } })) }, [path.join(kept, "browsers", a.space, "browser", bot, "data"), html])
  await page.goto(`http://${f.at}/chat/${chat}`)
  await page.getByRole("button", { name: "Nova’s browser" }).click()
  const panel = page.getByRole("complementary", { name: "Nova’s browser" })
  await panel.getByLabel("Address").fill("shop.test")
  await page.keyboard.press("Enter")
  await expect(panel.getByRole("button", { name: "Shop", exact: true })).toBeVisible()
  /** Undefined too if the page goes away meanwhile, which then never answers. */
  const run = (js: string) => Promise.race([new Promise((r) => setTimeout(r, 2000)), app.evaluate(({ webContents }, js) => webContents.getAllWebContents().find((c) => c.getURL() === "https://shop.test/")?.executeJavaScript(js), js).catch(() => undefined)]), who = () => run("who.textContent")
  await until("the page", async () => await who() === "Nobody")
  await run("document.querySelector('button').click()")
  await until("the sign-in", async () => await who() === "Ana")
  const row = () => f.server.access(person, a.space) && chats.open(a).prepare("SELECT epoch, holder, copy FROM browsers").get() as { epoch: number; holder: string; copy: string | null } | undefined
  let copy = row()?.copy
  await until("a copy of it", () => row()?.copy && row()!.copy !== copy, 15_000)
  copy = row()!.copy

  // Only for a moment: nothing changes for them.
  await run("window.same = true")
  await f.stop()
  await new Promise((r) => setTimeout(r, 4000))
  assert.equal(await who(), "Ana")
  await f.start()
  await until("the app", () => f.appAsks.connected(row()!.holder), 30_000)
  await new Promise((r) => setTimeout(r, 1500))
  assert.equal(await run("window.same"), true)

  // Now its bot goes on with it on Fenir's own computer meanwhile.
  await f.stop()
  const got: any[] = [], b = openBrowser(chats, { ready: () => "own", runnerOf: () => undefined, preparing: () => undefined, platform: () => "linux", portion: () => usualPortion }, { connected: () => true, ask: async (_a, _r, _to, what: any) => { got.push(what.do); return what.do === "act" ? { done: "yes", page: { number: 1, text: "Page 1" } } : what.do === "kept" ? [] : null } }, f.server.secrets, () => [], () => ({ home: "closed", administer: false, fenir: { port: 0, doors: [], addresses: [] } }), { ...f.appAsks, connected: () => false, of: () => [] })
  await b.act(a, chat, { do: "read" })
  assert.deepEqual([got.includes("bring"), row()!.holder, row()!.epoch], [true, "here", 2])
  await f.start()
  await until("it is back", () => row()!.holder !== "here" && row()!.epoch === 3, 30_000)
  await until("the page, signed in", async () => await who() === "Ana" && await run("window.same") !== true, 15_000)
  await expect(panel.getByRole("button", { name: "Shop", exact: true })).toBeVisible()

  // Another app of theirs brings it over there. What is here is old then, and nothing opens it again beside the new one.
  const other = (await f.people.signIn("Ana", password, "Another computer")).secret, session = f.people.check(other)!.id
  let holds = Buffer.alloc(0), epoch = 0
  const second = openAsks({ address: `http://${f.at}`, secret: other, at: "/v1/app", can: { browser: async (_s, x, how) => {
    const what = x as any
    if (what.do === "bring") { holds = Buffer.concat([what.from ? holds : Buffer.alloc(0), Buffer.from(what.data, "base64")]); epoch = what.epoch }
    if (what.do === "epoch") return epoch
    if (what.do === "leave") { await how.part({ piece: holds.toString("base64") }); return [] }
    if (what.do === "follow") await once(how.signal, "abort").catch(() => {})
    return what.do === "kept" ? [] : null
  } } })
  t.after(() => second.close())
  await until("the other app", () => f.appAsks.connected(session), 15_000)
  assert.equal((await fetch(`http://${f.at}/v1/bots/${bot}/browser/here`, { method: "PUT", headers: { authorization: `Bearer ${other}` } })).status, 200)
  await expect(panel.getByText("This browser was opened somewhere else.")).toBeVisible()
  assert.equal(await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((c) => c.getURL() === "https://shop.test/").length), 0)
  await panel.getByRole("button", { name: "Try again" }).click()
  await until("the page again, signed in", async () => await who() === "Ana", 15_000)
  assert.equal(row()!.epoch, 5)
})

test("a browser that can't come yet comes by itself once it can, however long that takes", { tags: ["browser.moves"] }, async (t) => {
  const f = await fenir(t), { page } = await start(t, folder(t)), person = (f.server.db.prepare("SELECT id FROM people").get() as { id: string }).id, a = f.server.access(person, f.server.personalSpace(person)), chats = openChats(f.server)
  const bot = chats.makeBot(a, randomUUID(), { name: "Nova" }).id, chat = chats.make(a, randomUUID(), bot).id, web = f.web!, answers = web.listeners("request") as ((q: http.IncomingMessage, r: http.ServerResponse) => void)[]
  let refuses = true, asked = 0
  web.removeAllListeners("request")
  web.on("request", (q: http.IncomingMessage, r: http.ServerResponse) => {
    if (refuses && q.url!.endsWith("/browser/here")) { asked++; r.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: "It is still where it was." })); return }
    for (const answer of answers) answer(q, r)
  })
  await connect(page, f.at)
  await signIn(page)
  await page.goto(`http://${f.at}/chat/${chat}`)
  await page.getByRole("button", { name: "Nova’s browser" }).click()
  const panel = page.getByRole("complementary", { name: "Nova’s browser" })
  await expect(panel.getByText("It is still where it was.")).toBeVisible({ timeout: 30_000 })
  const then = asked
  await until("more tries", () => asked > then + 1, 15_000)
  refuses = false
  await expect(panel.getByLabel("Address")).toBeVisible({ timeout: 30_000 })
})

test("a browser that was given back while Fenir couldn't be reached is given back also after the app was closed", { tags: ["browser.app"] }, async (t) => {
  const f = await fenir(t), kept = folder(t), first = await start(t, kept), person = (f.server.db.prepare("SELECT id FROM people").get() as { id: string }).id, a = f.server.access(person, f.server.personalSpace(person)), chats = openChats(f.server), db = chats.open(a)
  const bot = chats.makeBot(a, randomUUID(), { name: "Nova" }).id, chat = chats.make(a, randomUUID(), bot).id
  db.prepare("UPDATE bots SET browser = 1 WHERE id = ?").run(bot)
  await connect(first.page, f.at)
  await signIn(first.page)
  await first.page.goto(`http://${f.at}/chat/${chat}`)
  await first.page.getByRole("button", { name: "Nova’s browser" }).click()
  const panel = first.page.getByRole("complementary", { name: "Nova’s browser" })
  await panel.getByRole("button", { name: "New tab" }).click()
  await panel.getByRole("button", { name: "Pause" }).click()
  // Its bot had stopped to wait for that.
  db.prepare("UPDATE chats SET waits = 1 WHERE id = ?").run(chat)
  await f.stop()
  await panel.getByRole("button", { name: "Let Nova go on" }).click()
  await expect(panel.getByRole("button", { name: "Pause" })).toBeVisible()
  await quit(first.app)
  await f.start()
  await start(t, kept)
  await until("Fenir to know", () => db.prepare("SELECT waits FROM chats WHERE id = ?").get(chat)!.waits === 0, 20_000)
})
