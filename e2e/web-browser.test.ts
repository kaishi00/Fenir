// A bot's browser from the app to a page and back: the real server and app, the runner's own end, and Chromium in its box. Linux only, as the box is.
import assert from "node:assert/strict"
import fs from "node:fs"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import http, { type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { parseBots, parseMessages, parseModels } from "@fenir/protocol"
import { openAsks } from "../packages/runner/src/asks.ts"
import { openBrowsing } from "../packages/runner/src/browsers.ts"
import { openBrowsers } from "../packages/browser/src/index.ts"
import { doInBrowser } from "../packages/runner/src/browser-asks.ts"
import { runLoop } from "../packages/runner/src/loop.ts"
import { openRecords } from "../packages/runner/src/records.ts"
import { folder } from "../packages/runner/test/helpers.ts"
import { openPairing } from "../packages/server/src/pairing.ts"
import { answers, expect, house, write, type Page } from "./house.ts"
import { provider } from "./provider.ts"

const linux = { skip: process.platform !== "linux" && "The box for a browser is Linux only", timeout: 120_000 }

/** Ana's Fenir with a computer that has a browser. Every address in there is `page`, a site of this test. */
async function start(t: TestContext, page: (q: IncomingMessage, r: ServerResponse, body: string) => void, { sees }: { sees?: true } = {}) {
  const p = await provider(), h = await house(t, "--provider-at", `openai=${p.providers.openai}`), seen: string[] = []
  t.after(() => p.close())
  const site = http.createServer((q, r) => { let body = ""; q.on("data", (d) => { body += d }).on("end", () => { seen.push(`${q.method} ${q.url}`); r.setHeader("content-type", "text/html; charset=utf-8"); page(q, r, body) }) })
  site.listen(0, "127.0.0.1")
  await once(site, "listening")
  t.after(() => { site.closeAllConnections(); site.close() })
  const { port } = site.address() as AddressInfo
  // Stands in for the household's own way to the internet.
  const wayOut = () => http.createServer((q, r) => { const u = new URL(q.url!); q.pipe(http.request({ port, host: "127.0.0.1", path: u.pathname, method: q.method!, headers: q.headers }, (x) => { r.writeHead(x.statusCode!, x.headers); x.pipe(r) }).on("error", () => r.destroy())) })

  const client = await h.owner("Ana")
  let secret = ""
  h.runner = true
  await h.inside((server) => { secret = openPairing(server).handOver() }) // as for a runner with an account of its own
  const dir = folder(t), browsing = openBrowsing({ dir, wayOut }), asks = openAsks({ address: h.base, secret, can: { browser: browsing.doing } }), closing = new AbortController()
  const loop = runLoop({ address: h.base, secret, records: openRecords(path.join(dir, "records")), closing: closing.signal, local: true, log: () => {} })
  t.after(async () => { closing.abort(); await loop; await asks.close(); await browsing.close() })

  if (sees) p.models = [{ id: "gpt-5.4" }]
  await client.listen(t)
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), ...(sees ? { kind: "key", provider: "openai", key: "sk-secret-of-ana-0001" } : { kind: "address", provider: "openai", name: "Home server", address: p.address }) })
  const model = parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref, bot = parseBots(await client.ok("GET", "/v1/bots"))[0]!
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { model })
  return { client, bot, seen, p, base: h.base, wayOut, enter: async (kind: "computer" | "phone"): Promise<Page> => { const x = await h.enter("Ana", kind); await x.goto(`${h.base}/chat/${bot.chat}`); return x } }
}
const shop = (q: IncomingMessage, r: ServerResponse, body: string): void => {
  const style = "<style>body{font:20px sans-serif;margin:60px}input,button,a{display:block;font:inherit;margin:12px 0;width:400px;height:50px}</style>"
  if (q.url === "/in" && body.includes("walnut-42")) return void r.writeHead(303, { location: "/account", "set-cookie": "in=yes; Path=/" }).end()
  const inside = q.headers.cookie?.includes("in=yes")
  r.end(`<title>Shop</title>${style}${q.url === "/bought" ? "<h1>Thanks for your order</h1>" : inside ? "<h1>Hello, Ana</h1><a href=/bought>Buy coffee</a>" : "<h1>Sign in</h1><form method=post action=/in><label>Name <input name=name></label><label>Password <input type=password name=password></label><button>Sign in</button></form>"}`)
}
/** The page has the size that it is shown in, and a dot for each of the screen's, up to two for each of its pixels. */
async function fits(page: Page): Promise<void> {
  await expect.poll(async () => page.getByRole("img", { name: /page/ }).evaluate((e: HTMLImageElement) => {
    const { width, height } = e.getBoundingClientRect(), frame = e.parentElement!.getBoundingClientRect(), wide = Number(e.getAttribute("width")), dots = Math.min(2, devicePixelRatio * Math.min(1, width / wide)) * wide
    return [wide >= 500 && Math.abs(width - frame.width) < 2 && Math.abs(height - frame.height) < 2, Math.abs(e.naturalWidth - dots) < 2]
  }), { timeout: 20_000 }).toEqual([true, true])
}
/** Presses the page itself, at a place on it that is given in its own pixels. */
async function press(page: Page, at: { x: number; y: number }): Promise<void> {
  const image = page.getByRole("img", { name: /page/ }), box = (await image.boundingBox())!, width = Number(await image.getAttribute("width")), height = Number(await image.getAttribute("height"))
  const x = box.x + at.x / width * box.width, y = box.y + at.y / height * box.height
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) await page.touchscreen.tap(x, y)
  else await page.mouse.click(x, y)
}

for (const kind of ["computer", "phone"] as const) test(`on a ${kind}, Ana watches a bot's browser, signs in there herself and gives it back`, { ...linux, tags: ["browser.use", "browser.box", "browser.takeover", "browser.sharp", "browser.secrets"] }, async (t) => {
  const { client, bot, seen, p, enter } = await start(t, shop), ana = await enter(kind), its = `${bot.name}’s browser`
  const use = async (input: object) => { await write(ana, `use browser ${JSON.stringify(input)}`) }

  // It has one, unless it is turned off in its profile.
  await ana.getByRole("button", { name: "Profile" }).click()
  const own = ana.getByRole("switch", { name: "Its own browser" })
  await expect(own).toBeChecked()
  await own.click()
  await expect(own).not.toBeChecked()
  await own.click()
  await expect(own).toBeChecked()
  await ana.getByRole("button", { name: "Close the profile" }).click()

  await use({ do: "open", address: "http://shop.test/" })
  await expect(answers(ana)).toHaveCount(1)
  await ana.getByRole("button", { name: "See the page" }).click()
  const panel = ana.getByRole("complementary", { name: its })
  await expect(panel.getByRole("img", { name: `${bot.name}’s page: Shop` })).toBeVisible()
  await fits(ana)

  await panel.getByRole("button", { name: "Take over" }).click()
  await expect(panel.getByRole("button", { name: "Give it back" })).toBeVisible()
  await press(ana, { x: 200, y: 180 })
  await ana.keyboard.type("Ana")
  await ana.keyboard.press("Tab")
  await ana.keyboard.type("walnut-42")
  await ana.keyboard.press("Enter")
  await expect.poll(() => seen).toContain("GET /account")

  // Closed, it says that the bot still waits.
  await panel.getByRole("button", { name: `Close ${its}` }).click()
  await expect(ana.getByText(`You still have ${its}.`)).toBeVisible()
  await ana.getByRole("main").getByRole("button", { name: "Give it back" }).click()
  await expect(ana.getByText(`You still have ${its}.`)).toHaveCount(0)

  // It goes on there as Ana, without asking.
  await use({ do: "read" })
  await expect(answers(ana)).toHaveCount(2)
  let read = ""
  await expect.poll(async () => read = parseMessages(await client.ok("GET", `/v1/chats/${bot.chat}/messages`)).at(-1)!.text).toMatch(/Buy coffee/)
  const page = Number(/page (\d+)/i.exec(read)![1]), link = /Buy coffee" \[(\w+)\]/.exec(read)!
  await use({ do: "click", ref: link[1], page })
  await expect.poll(() => seen).toContain("GET /bought")
  assert.ok(!JSON.stringify(p.asked).includes("walnut"), "no model ever heard the password")
})

test("a bot waits while Ana has its browser, and goes on from what the page shows once she gives it back", { ...linux, tags: ["browser.takeover", "browser.waits"] }, async (t) => {
  const { client, bot, seen, p, enter } = await start(t, shop), ana = await enter("computer"), its = `${bot.name}’s browser`
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { browser: true })
  await write(ana, `use browser ${JSON.stringify({ do: "open", address: "http://shop.test/" })}`)
  await expect(answers(ana)).toHaveCount(1)
  await ana.getByRole("button", { name: "See the page" }).click()
  const panel = ana.getByRole("complementary", { name: its })
  await panel.getByRole("button", { name: "Take over" }).click()
  await expect(panel.getByRole("button", { name: "Give it back" })).toBeVisible()

  // It would press something on the old page, and waits, for as long as it takes.
  const page = Number(/page (\d+)/i.exec(parseMessages(await client.ok("GET", `/v1/chats/${bot.chat}/messages`)).at(-1)!.text)![1])
  await write(ana, `use browser ${JSON.stringify({ do: "click", ref: "e1", page })}`)
  await expect(ana.getByText(`You have ${its}.`)).toBeVisible()

  await press(ana, { x: 200, y: 180 })
  await ana.keyboard.type("Ana")
  await ana.keyboard.press("Tab")
  await ana.keyboard.type("walnut-42")
  await ana.keyboard.press("Enter")
  await expect.poll(() => seen).toContain("GET /account")
  await panel.getByRole("button", { name: "Give it back" }).click()
  await expect(answers(ana).last()).toContainText("Buy coffee")
  assert.deepEqual(seen.filter((x) => /^\w+ \/(in|account|bought)?$/.test(x)) /* and nothing that Chromium asks by itself */, ["GET /", "POST /in", "GET /account"], "what it had waited to do was never done")
  assert.ok(!JSON.stringify(p.asked).includes("walnut"))
})

test("what Ana signed in to on Fenir's computer goes on in her app, and back again when that is suddenly gone", { ...linux, tags: ["browser.moves", "browser.secrets"] }, async (t) => {
  const { client, bot, seen, p, base, wayOut } = await start(t, shop), at = `/v1/chats/${bot.chat}/browser`
  const does = async (...inputs: object[]) => assert.deepEqual(await client.ok("POST", `${at}/input`, { inputs }), { done: true })
  await client.ok("PUT", `${at}/turn`, { turn: "person" })
  await does({ do: "go", address: "http://shop.test/" }, { do: "down", x: 200, y: 180 }, { do: "up", x: 200, y: 180 }, { do: "text", text: "Ana" }, { do: "key", key: "Tab" }, { do: "text", text: "walnut-42" }, { do: "key", key: "Enter" })
  await expect.poll(() => seen).toContain("GET /account")
  await client.ok("PUT", `${at}/turn`, { turn: "bot" })

  // Stands in for the app, with a browser of its own on another computer. The app's own pages are tried in packages/desktop.
  const own = folder(t), filter = wayOut().listen(path.join(own, "way-out"))
  await once(filter, "listening")
  const there = openBrowsers({ folder: own, wayOut: path.join(own, "way-out"), check: async () => undefined })
  let acts = 0
  const app = openAsks({ address: base, secret: client.secret, at: "/v1/app", can: { browser: (_space, what, how) => { if ((what as { do: string }).do === "act") acts++; return doInBrowser(there, what as Record<string, unknown>, how) } } })
  t.after(async () => { await app.close(); await there.close(); filter.closeAllConnections(); filter.close() })
  await expect.poll(async () => (await client.call("PUT", `/v1/bots/${bot.id}/browser/here`)).body?.here, { timeout: 20_000 }).toBe(true)

  let n = 0
  const use = async (input: object): Promise<string> => {
    await client.ok("POST", `/v1/chats/${bot.chat}/messages`, { id: randomUUID(), text: `use browser ${JSON.stringify(input)}` })
    n++
    await expect.poll(async () => { const all = parseMessages(await client.ok("GET", `/v1/chats/${bot.chat}/messages`)).filter((m) => m.from === "model"); return all.length === n && all.at(-1)!.state }, { timeout: 30_000 }).toBe("done")
    return parseMessages(await client.ok("GET", `/v1/chats/${bot.chat}/messages`)).at(-1)!.text
  }
  const read = await use({ do: "read" })
  assert.match(read, /Hello, [^]*Buy coffee/)
  assert.equal(acts, 1, "in the app")
  await expect.poll(() => there.epoch(bot.id)).toBe(1)
  await new Promise((r) => setTimeout(r, 5000)) // for as long as a copy takes

  // The computer with the app is gone. What was read there doesn't count on the other.
  await app.close()
  const page = Number(/page (\d+)/i.exec(read)![1]), ref = /Buy coffee" \[(\w+)\]/.exec(read)![1]
  await use({ do: "click", ref, page })
  assert.ok(!seen.includes("GET /bought"))
  assert.match(await use({ do: "read" }), /Hello, [^]*Buy coffee/)
  assert.equal(acts, 1)
  assert.equal(seen.filter((x) => x === "POST /in").length, 1, "she signed in once")
  assert.ok(!JSON.stringify(p.asked).includes("walnut"), "no model ever heard the password")
})

test("what a shop offers is a file below the answer, which Ana saves and her bot gives back when she names it", { ...linux, tags: ["browser.files", "browser.attach"] }, async (t) => {
  const bill = `Bill for Ana ☕\n${"One coffee. ".repeat(120_000)}`
  let sent = ""
  const { client, bot, enter } = await start(t, (q, r, body) => {
    if (q.url === "/bill") return void r.setHeader("content-type", "text/plain; charset=utf-8").setHeader("content-disposition", "attachment; filename*=UTF-8''Rechnung%20M%C3%A4rz.txt").end(bill)
    if (q.method === "POST") sent = body
    r.end(q.method === "POST" ? "<h1>Thank you</h1>" : "<title>Shop</title><a href=/bill>Bill</a><form method=post enctype=multipart/form-data><input type=file name=f aria-label=Paper><button>Send it</button></form>")
  }), ana = await enter("computer")
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { browser: true })
  let n = 0
  const use = async (input: object): Promise<string> => {
    await write(ana, `use browser ${JSON.stringify(input)}`)
    await expect(answers(ana)).toHaveCount(++n)
    await expect(answers(ana).last().getByText(/tokens$/)).toBeVisible()
    return parseMessages(await client.ok("GET", `/v1/chats/${bot.chat}/messages`)).at(-1)!.text
  }
  const at = (text: string, what: RegExp) => ({ ref: /\[(e\d+)\]/.exec(text.split("\n").find((l) => what.test(l))!)![1], page: Number(/Page (\d+)/.exec(text)![1]) })
  await use({ do: "click", ...at(await use({ do: "open", address: "http://shop.test/" }), /Bill/) })
  const file = answers(ana).last().getByRole("list", { name: "The file it downloaded" })
  await expect(file).toContainText("Rechnung März.txt")
  await expect(file).toContainText("from a page")
  await expect(file.getByRole("button", { name: /^Open/ })).toHaveCount(0)
  const saved = ana.waitForEvent("download")
  await file.getByRole("link", { name: "Download Rechnung März.txt" }).click()
  assert.equal(fs.readFileSync(await (await saved).path(), "utf8"), bill)

  const now = await use({ do: "read" })
  await use({ do: "attach", ...at(now, /Paper/), text: "Rechnung März.txt" })
  assert.match(await use({ do: "click", ...at(now, /Send it/) }), /Thank you/)
  assert.ok(sent.includes(bill))
})

test("a bot whose model can see looks at a map, and the picture is gone after the answer", { ...linux, tags: ["browser.look"] }, async (t) => {
  const { client, bot, p, enter } = await start(t, (q, r) => r.end("<title>Map</title><canvas id=c width=300 height=200></canvas><script>c.getContext('2d').fillRect(0,0,99,99)</script>"), { sees: true }), ana = await enter("computer")
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { browser: true })
  for (const [i, input] of [{ do: "open", address: "http://shop.test/" }, { do: "look" }].entries()) {
    await write(ana, `use browser ${JSON.stringify(input)}`)
    await expect(answers(ana)).toHaveCount(i + 1)
    await expect(answers(ana).last().getByText(/tokens$/)).toBeVisible()
  }
  // The request after the call has it with what the tool gave, and not as something that Ana sent.
  const last = p.asked.at(-1)!.body.input.at(-1), picture = last.output.find((c: any) => c.type === "input_image").image_url
  assert.equal(last.type, "function_call_output")
  assert.match(picture, /^data:image\/jpeg;base64,\/9j\//)
  await write(ana, "say Thanks")
  await expect(answers(ana)).toHaveCount(3)
  await expect(answers(ana).last().getByText(/tokens$/)).toBeVisible()
  assert.ok(!JSON.stringify(p.asked.at(-1)!.body).includes(picture))
})
