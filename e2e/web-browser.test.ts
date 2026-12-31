// A bot's browser from the app to a page and back: the real server and app, the runner's own end, and Chromium in its box. Linux only, as the box is.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import http, { type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { parseBots, parseMessages, parseModels } from "@fenir/protocol"
import { openAsks } from "../packages/runner/src/asks.ts"
import { openBrowsing } from "../packages/runner/src/browsers.ts"
import { runLoop } from "../packages/runner/src/loop.ts"
import { openRecords } from "../packages/runner/src/records.ts"
import { folder } from "../packages/runner/test/helpers.ts"
import { openPairing } from "../packages/server/src/pairing.ts"
import { answers, expect, house, write, type Page } from "./house.ts"
import { provider } from "./provider.ts"

const linux = { skip: process.platform !== "linux" && "The box for a browser is Linux only", timeout: 120_000 }

/** Ana's Fenir with a computer that has a browser. Every address in there is `page`, a site of this test. */
async function start(t: TestContext, page: (q: IncomingMessage, r: ServerResponse, body: string) => void, waitMs?: number) {
  const p = await provider(), h = await house(t), seen: string[] = []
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
  const dir = folder(t), browsing = openBrowsing({ dir, wayOut, ...(waitMs ? { waitMs } : {}) }), asks = openAsks({ address: h.base, secret, can: { browser: browsing.doing } }), closing = new AbortController()
  const loop = runLoop({ address: h.base, secret, records: openRecords(path.join(dir, "records")), closing: closing.signal, local: true, log: () => {} })
  t.after(async () => { closing.abort(); await loop; await asks.close(); await browsing.close() })

  await client.listen(t)
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const model = parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref, bot = parseBots(await client.ok("GET", "/v1/bots"))[0]!
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { model })
  return { client, bot, seen, p, enter: async (kind: "computer" | "phone"): Promise<Page> => { const x = await h.enter("Ana", kind); await x.goto(`${h.base}/chat/${bot.chat}`); return x } }
}
const shop = (q: IncomingMessage, r: ServerResponse, body: string): void => {
  const style = "<style>body{font:20px sans-serif;margin:60px}input,button,a{display:block;font:inherit;margin:12px 0;width:400px;height:50px}</style>"
  if (q.url === "/in" && body.includes("walnut-42")) return void r.writeHead(303, { location: "/account", "set-cookie": "in=yes; Path=/" }).end()
  const inside = q.headers.cookie?.includes("in=yes")
  r.end(`<title>Shop</title>${style}${q.url === "/bought" ? "<h1>Thanks for your order</h1>" : inside ? "<h1>Hello, Ana</h1><a href=/bought>Buy coffee</a>" : "<h1>Sign in</h1><form method=post action=/in><label>Name <input name=name></label><label>Password <input type=password name=password></label><button>Sign in</button></form>"}`)
}
/** Presses the page itself, at a place on it that is given in its own pixels. */
async function press(page: Page, at: { x: number; y: number }): Promise<void> {
  const image = page.getByRole("img", { name: /page/ }), box = (await image.boundingBox())!, width = Number(await image.getAttribute("width")), height = Number(await image.getAttribute("height"))
  const x = box.x + at.x / width * box.width, y = box.y + at.y / height * box.height
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) await page.touchscreen.tap(x, y)
  else await page.mouse.click(x, y)
}

for (const kind of ["computer", "phone"] as const) test(`on a ${kind}, Ana watches a bot's browser, signs in there herself and gives it back`, { ...linux, tags: ["browser.use", "browser.box", "browser.takeover", "browser.secrets"] }, async (t) => {
  const { client, bot, seen, p, enter } = await start(t, shop), ana = await enter(kind), its = `${bot.name}’s browser`
  const use = async (input: object) => { await write(ana, `use browser ${JSON.stringify(input)}`) }

  // It has none until it is turned on in its profile.
  await expect(ana.getByRole("button", { name: its })).toHaveCount(0)
  await ana.getByRole("button", { name: "Profile" }).click()
  await ana.getByRole("switch", { name: "Its own browser" }).click()
  await expect(ana.getByRole("switch", { name: "Its own browser" })).toBeChecked()
  await ana.getByRole("button", { name: "Close the profile" }).click()

  await use({ do: "open", address: "http://shop.test/" })
  await expect(answers(ana)).toHaveCount(1)
  await ana.getByRole("button", { name: "See the page" }).click()
  const panel = ana.getByRole("complementary", { name: its })
  await expect(panel.getByRole("img", { name: `${bot.name}’s page: Shop` })).toBeVisible()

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

test("a bot that stopped waiting goes on by itself once Ana gives its browser back, from what the page shows then", { ...linux, tags: ["browser.takeover"] }, async (t) => {
  const { client, bot, seen, p, enter } = await start(t, shop, 1000), ana = await enter("computer"), its = `${bot.name}’s browser`
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { browser: true })
  await write(ana, `use browser ${JSON.stringify({ do: "open", address: "http://shop.test/" })}`)
  await expect(answers(ana)).toHaveCount(1)
  await ana.getByRole("button", { name: "See the page" }).click()
  const panel = ana.getByRole("complementary", { name: its })
  await panel.getByRole("button", { name: "Take over" }).click()
  await expect(panel.getByRole("button", { name: "Give it back" })).toBeVisible()

  // It would press the form's button, and gives up waiting.
  const page = Number(/page (\d+)/i.exec(parseMessages(await client.ok("GET", `/v1/chats/${bot.chat}/messages`)).at(-1)!.text)![1])
  await write(ana, `use browser ${JSON.stringify({ do: "click", ref: "e1", page })}`)
  await expect(answers(ana).last()).toContainText("go on by yourself")

  await press(ana, { x: 200, y: 180 })
  await ana.keyboard.type("Ana")
  await ana.keyboard.press("Tab")
  await ana.keyboard.type("walnut-42")
  await ana.keyboard.press("Enter")
  await expect.poll(() => seen).toContain("GET /account")
  p.means[""] = `use browser ${JSON.stringify({ do: "read" })}`
  await panel.getByRole("button", { name: "Give it back" }).click()
  await expect(ana.getByText("You gave the browser back")).toBeVisible()
  await expect(answers(ana).last()).toContainText("Buy coffee")
  assert.deepEqual(seen.filter((x) => /^\w+ \/(in|account|bought)?$/.test(x)) /* and nothing that Chromium asks by itself */, ["GET /", "POST /in", "GET /account"], "what it had waited to do was never done")
  assert.ok(!JSON.stringify(p.asked).includes("walnut"))
})
