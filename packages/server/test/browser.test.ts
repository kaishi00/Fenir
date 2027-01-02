// From the server to a page and back: the real routes, the runner's own end, a person's process and Chromium in its box. Linux only, as the box is.
import { usualPortion } from "@fenir/protocol"
import assert from "node:assert/strict"
import { once } from "node:events"
import fs from "node:fs"
import http, { type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { ref, site } from "../../browser/test/rig.ts"
import type { Reach } from "@fenir/home"
import { openAsks } from "../../runner/src/asks.ts"
import { openBrowsing } from "../../runner/src/browsers.ts"
import { folder, until } from "../../runner/test/helpers.ts"
import { browserTool } from "../src/browser-tool.ts"
import { openReaches } from "../src/browser-reach.ts"
import { openBrowser, putTogether, type Picture } from "../src/browser.ts"
import { openChats } from "../src/chats.ts"
import { Refused } from "../src/commands.ts"
import { openPairing } from "../src/pairing.ts"
import { serve } from "../src/routes.ts"
import { openRunnerAsks, OutcomeUnknown } from "../src/runner-asks.ts"
import { NotFound, openServer } from "../src/storage.ts"
import { randomUUID } from "node:crypto"

const real = { skip: process.platform !== "linux", concurrency: 2, timeout: 120_000 }

/** Ana owns Fenir and has its computer's own runner. Ben uses the one for everyone else, if there is one. */
async function home(t: TestContext, page: (q: IncomingMessage, r: ServerResponse) => void, o: { idleMs?: number; /** With the filter that people have. */ real?: boolean } = {}) {
  const dir = folder(t), server = openServer(path.join(dir, "server")), runnerAsks = openRunnerAsks(server), web = serve(server, { runnerAsks }), out = await site(t, page)
  web.listen(0, "127.0.0.1")
  await once(web, "listening")
  // Stands in for the way to the internet: every site is the one of this test.
  let networks: () => string[] = () => []
  const set = new Map<string, Reach>()
  const wayOut = (home: () => string[]) => { networks = home; return http.createServer((q, r) => { const u = new URL(q.url!); q.pipe(http.request({ port: out.port, host: "127.0.0.1", path: u.pathname, method: q.method!, headers: q.headers }, (x) => { r.writeHead(x.statusCode!, x.headers); x.pipe(r) }).on("error", () => r.destroy())) }) }
  const pairing = openPairing(server), chats = openChats(server), address = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
  const ana = server.addPerson("Ana", "owner"), ben = server.addPerson("Ben", "member")
  const made = pairing.local(ana, "here", "linux"), runnerDir = path.join(dir, "runner"), browsing = openBrowsing({ dir: runnerDir, ...(o.real ? {} : { wayOut }), ...o })
  server.db.prepare("UPDATE runners SET seen = ?").run(Date.now()) // as its sync does
  const asks = openAsks({ address, secret: made.secret!, can: { browser: browsing.doing } })
  const commands = { ready: (a: { person: string }) => { if (a.person !== ana) throw new Refused("No browser for Ben"); return made.runner }, runnerOf: () => made.runner, preparing: () => undefined, platform: () => "linux" as const, portion: () => usualPortion }
  const browser = openBrowser(chats, commands, runnerAsks, server.secrets, () => ["198.51.100.0/24"], openReaches(server, { saved: (_, bot) => set.get(bot) ?? { home: "closed", administer: false }, port: () => (web.address() as AddressInfo).port, doors: () => ["fenir.test"] }))
  t.after(async () => {
    await asks.close(); await browsing.close()
    const closed = once(web, "close")
    web.close(); web.closeAllConnections()
    await closed
    server.close()
  })
  const of = (person: string) => {
    const a = server.access(person, server.personalSpace(person)), bot = chats.makeBot(a, randomUUID(), { name: "Nova" }).id
    const chat = chats.make(a, randomUUID(), bot).id
    // The bot's tool belongs to an answer.
    chats.open(a).prepare("INSERT INTO messages (id, chat, n, created, text, sender, state) VALUES (?, ?, 0, 1, '', 'model', 'writing')").run(randomUUID(), chat)
    return { a, bot, chat }
  }
  return { set, port: (web.address() as AddressInfo).port, networks: () => networks(), server, chats, browser, browsing, asks, out, ana: of(ana), ben: of(ben), profiles: path.join(runnerDir, "browsers", server.personalSpace(ana), "browser") }
}
const shop = (q: IncomingMessage, r: ServerResponse) => { r.end(q.url === "/" ? `<title>Shop</title><label>Name <input id=n></label><a href="/bought">Buy ☕</a>` : "<h1>Thanks</h1>") }

/** Nothing here is in a task. */
const nobody = { holds: () => {}, placeFor: async () => {} }

test("a change of how far a bot may go is only said to be done where that is known", { tags: ["browser.box"] }, async (t) => {
  const server = openServer(path.join(folder(t), "server")), ana = server.addPerson("Ana", "owner")
  t.after(() => server.close())
  const goes = (ready: () => string) => openBrowser(openChats(server), { ready, runnerOf: () => undefined, preparing: () => "It is being made ready.", platform: () => "linux" as const, portion: () => usualPortion }, { connected: () => false, ask: async () => assert.fail("asked") }, server.secrets, () => [], openReaches(server, { saved: () => ({ home: "closed", administer: false }), port: () => 1, doors: () => [] })).goes(server.access(ana, server.personalSpace(ana)), "nova")
  await goes(() => { throw new Refused("There is no such computer.") })
  await assert.rejects(goes(() => "local"), /being made ready/)
})

describe("a person's browser, asked for by the server", real, () => {
  test("a bot opens what its owner lets it at home, Fenir only if it may administer it, and nothing once that is taken back", { tags: ["browser.box"] }, async (t) => {
    const { browser: b, set, port, out, ana: { a, bot, chat } } = await home(t, (_, r) => r.end("<h1>The NAS</h1>"), { real: true })
    let page: number | undefined
    const see = async (address: string) => { const r = await b.act(a, chat, { do: "open", address, ...(page === undefined ? {} : { page }) }); page = r.page!.number; return r.page!.text }
    const nas = `http://localhost:${out.port}/`, fenir = `http://127.0.0.1:${port}/v1/house`
    assert.doesNotMatch(await see(nas), /The NAS/)
    set.set(bot, { home: "all", administer: false })
    assert.match(await see(nas), /The NAS/)
    assert.match(await see(fenir), /leads to Fenir/)
    set.set(bot, { home: "all", administer: true })
    assert.match(await see(fenir), /setUp/)
    set.set(bot, { home: "closed", administer: false })
    await b.goes(a, bot)
    for (const address of [nas, fenir]) assert.doesNotMatch(await see(address), /The NAS|setUp/)
  })
  test("a bot acts, the person watches, takes over and gives it back", { tags: ["browser.use", "browser.takeover"] }, async (t) => {
    const { browser: b, chats, networks, ana: { a, bot, chat }, out } = await home(t, shop)
    const first = await b.act(a, chat, { do: "open", address: "http://shop.test/" }), page = first.page!.number
    assert.match(first.page!.text, /Buy ☕/)
    assert.deepEqual([networks(), chats.browsed(a, bot)], [["198.51.100.0/24"], true])
    const seen: Picture[] = [], stop = new AbortController(), watching = b.watch(a, chat, (p) => { seen.push(p) }, stop.signal)
    await until("a picture", () => seen.some((p) => p.jpeg && p.width === 1280))
    assert.equal(await b.input(a, chat, { do: "text", text: "x" }), false, "it is the bot's turn")
    await b.takeOver(a, chat)
    const waiting = b.act(a, chat, { do: "click", ref: ref(first.page!.text, /Buy/), page })
    await until("whose turn it is", () => seen.at(-1)?.turn === "person")
    assert.equal(await b.input(a, chat, { do: "key", key: "Tab" }), true)
    assert.equal(await b.input(a, chat, { do: "text", text: "walnut-42-pass" }), true)
    await b.handBack(a, chat)
    const after = await waiting
    assert.equal(after.done, "no")
    assert.ok(!JSON.stringify(after).includes("walnut"))
    assert.ok(!out.seen.includes("/bought"))
    const click = { do: "click", ref: ref(after.page!.text, /Buy/), page: after.page!.number } as const
    assert.deepEqual([(await b.act(a, chat, click)).done, out.seen.includes("/bought")], ["yes", true])
    stop.abort()
    await watching
  })

  test("a large picture comes whole", { tags: ["browser.sharp"] }, async (t) => {
    const { browser: b, ana: { a, chat } } = await home(t, (_, r) => r.end("<body style='margin:0'><canvas id=x width=4000 height=3000 style='width:2000px'></canvas><script>const c=x.getContext('2d'),d=c.createImageData(4000,3000);for(let i=0;i<d.data.length;i++)d.data[i]=i%4==3?255:Math.random()*256;c.putImageData(d,0,0)</script>"))
    await b.act(a, chat, { do: "open", address: "http://shop.test/" })
    const seen: Picture[] = [], stop = new AbortController(), watching = b.watch(a, chat, (p) => { seen.push(p) }, stop.signal)
    await until("a picture", () => seen.some((p) => p.jpeg))
    await b.size(a, chat, { width: 2000, height: 1500, sharp: 2 })
    await until("all of it", () => (seen.at(-1)?.jpeg?.length ?? 0) > 5 << 20)
    const { jpeg, width } = seen.at(-1)!
    assert.deepEqual([width, jpeg!.subarray(0, 2).toString("hex"), jpeg!.subarray(-2).toString("hex")], [2000, "ffd8", "ffd9"])
    stop.abort()
    await watching
  })

  test("a picture that broke off is forgotten, and pieces can't fill the server's memory", { tags: ["browser.sharp"] }, () => {
    const whole = putTogether(), jpeg = Buffer.alloc(9 << 20, 7), rest = { width: 10, height: 10, address: "", title: "", tab: 1, tabs: 1, turn: "bot" }, piece = (n: number) => jpeg.toString("base64", n * (3 << 20), (n + 1) * (3 << 20))
    jpeg.set([0xff, 0xd8])
    assert.equal(whole({ piece: piece(0), nr: 0 }), undefined)
    assert.equal(whole({ piece: piece(0), nr: 0 }), undefined)
    assert.equal(whole({ piece: piece(1), nr: 1 }), undefined)
    assert.ok(whole({ ...rest, jpeg: piece(2), nr: 2 })?.jpeg?.equals(jpeg))
    whole({ piece: piece(0), nr: 0 })
    assert.equal(whole({ ...rest, jpeg: "/9j/" })?.jpeg?.length, 3)
    for (const bad of [{ piece: "", nr: 0 }, { piece: "AAAA", nr: 0 }, { piece: piece(0), nr: 1 }, { ...rest, jpeg: "AAAA", nr: 1 }]) assert.throws(() => putTogether()(bad))
    const many = putTogether()
    assert.throws(() => { for (let nr = 0; nr < 1000; nr++) many({ piece: piece(1), nr }) })
  })

  test("a bot's tool reads a page, fills in a field and presses a link", { tags: ["browser.use"] }, async (t) => {
    const { browser, chats, out, ana: { a, bot, chat } } = await home(t, shop), tool = browserTool(chats, browser, () => assert.fail("no file here"), () => assert.fail("no question here"), nobody)
    const use = (input: Record<string, unknown>) => tool.run(a, chat, input, new AbortController().signal, undefined, true)
    chats.changeBot(a, bot, { browser: false })
    await assert.rejects(use({ do: "read" }), Refused)
    chats.changeBot(a, bot, { browser: true })
    const first = await use({ do: "open", address: "http://shop.test/" }), number = (text: string) => /page (\d+)/i.exec(text)![1]
    const typed = await use({ do: "type", ref: ref(first.text, /Name/), text: "Ana", page: number(first.text) })
    assert.match(typed.text, /Ana/)
    const old = await use({ do: "click", ref: ref(first.text, /Buy/), page: 999 })
    assert.deepEqual([old.failed, out.seen.includes("/bought")], [true, false])
    const bought = await use({ do: "click", ref: ref(first.text, /Buy/), page: number(old.text) })
    assert.match(bought.text, /Thanks/)
    assert.equal(chats.browsed(a, bot), true)
  })

  test("a download comes whole, and a page gets a file", { tags: ["browser.files", "browser.attach"] }, async (t) => {
    const report = Buffer.from(Array.from({ length: 2_500_000 }, (_, i) => i * 7 % 251)), got: { name: string; data: Buffer }[] = []
    const { browser, chats, ana: { a, chat } } = await home(t, (q, r) => {
      if (q.url === "/report") return void r.setHeader("content-type", "application/octet-stream").setHeader("content-disposition", "attachment; filename=report.bin").end(report)
      if (q.method === "POST") { let n = 0; q.on("data", (d) => { n += d.length }).on("end", () => r.end(`<h1>Got ${n > report.length ? "all" : "little"}</h1>`)); return }
      r.end("<a href=/report>Report</a><form method=post enctype=multipart/form-data><input type=file name=f aria-label=Paper><button>Send</button></form>")
    }), asked: string[] = []
    const tool = browserTool(chats, browser, () => ({ got: async (_, __, f) => { const all: Buffer[] = []; await f.bring(async (p) => { all.push(p) }, () => {}); got.push({ name: f.name, data: Buffer.concat(all) }); return `Downloaded ${f.name}` }, forPage: () => ({ id: "f1", name: "paper.bin", type: "application/octet-stream", size: report.length, named: false, data: async () => report }) }), async (_, __, ___, q) => { asked.push(q.value); return "chat" }, nobody)
    const run = async (input: Record<string, unknown>) => (await tool.run(a, chat, input, new AbortController().signal, undefined, true)).text, page = (s: string) => Number(/Page (\d+)/.exec(s)![1])
    chats.open(a).prepare("UPDATE bots SET browser = 1").run()
    const first = await run({ do: "open", address: "http://shop.test/" })
    assert.match(await run({ do: "click", ref: ref(first, /Report/), page: page(first) }), /Downloaded report\.bin/)
    assert.deepEqual(got.map((f) => [f.name, f.data.equals(report)]), [["report.bin", true]])
    const now = await run({ do: "read" })
    await run({ do: "attach", ref: ref(now, /Paper/), text: "paper.bin", page: page(now) })
    assert.deepEqual(asked, ["http://shop.test f1 paper.bin", "http://shop.test f1 paper.bin"])
    const sent = await run({ do: "click", ref: ref(now, /Send/), page: page(now) })
    assert.match(sent, /Got all/)
    // An empty one is a file too.
    const next = await run({ do: "open", address: "http://shop.test/", new_tab: true, page: page(sent) })
    await browser.give(a, chat, { id: "f2", name: "empty.txt", type: "text/plain", data: Buffer.alloc(0) })
    assert.equal((await browser.act(a, chat, { do: "attach", ref: ref(next, /Paper/), page: page(next), file: "f2", site: "http://shop.test" })).done, "yes")
  })

  test("nobody uses it in another's chat, or where they have none", { tags: ["browser.box"] }, async (t) => {
    const { browser: b, ana, ben, out } = await home(t, shop), open = { do: "open", address: "http://shop.test/" } as const
    await assert.rejects(b.act(ben.a, ana.chat, open), NotFound)
    await assert.rejects(b.act(ana.a, ben.chat, open), NotFound)
    await assert.rejects(b.act(ben.a, ben.chat, open), Refused)
    await assert.rejects(b.watch(ben.a, ana.chat, () => {}, new AbortController().signal), NotFound)
    assert.deepEqual(out.seen, [])
  })

  test("an action whose computer goes away is unknown", { tags: ["browser.use"] }, async (t) => {
    const { browser: b, ana: { a, chat }, asks, out } = await home(t, () => {}), slow = b.act(a, chat, { do: "open", address: "http://shop.test/slow" })
    await until("the request", () => out.seen.includes("/slow"))
    await Promise.all([assert.rejects(slow, OutcomeUnknown), asks.close()])
  })

  test("a deleted chat's pages and a deleted bot's profile are gone", { tags: ["browser.use"] }, async (t) => {
    const { browser: b, chats, ana: { a, bot, chat }, profiles } = await home(t, shop)
    await b.act(a, chat, { do: "open", address: "http://shop.test/" })
    const tabs = path.join(profiles, bot, "tabs.json")
    await until("what is kept", () => fs.readFileSync(tabs, "utf8").includes(chat))
    chats.remove(a, chat)
    b.gone(a)
    await until("the chat's pages to go", () => !fs.readFileSync(tabs, "utf8").includes(chat))
    chats.removeBot(a, bot, "Nova")
    b.gone(a)
    await until("the profile to go", () => !fs.existsSync(path.join(profiles, bot)))
  })

  test("the process ends when nobody uses it, and another starts when it is needed", { tags: ["browser.use"] }, async (t) => {
    const { browser: b, browsing, ana: { a, chat } } = await home(t, shop, { idleMs: 300 })
    await b.act(a, chat, { do: "read" })
    assert.ok(browsing.busy())
    await until("the end of the process", () => !browsing.busy())
    assert.match((await b.act(a, chat, { do: "open", address: "http://shop.test/" })).page!.text, /Shop/)
  })
})
