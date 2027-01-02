// One browser that a person and a bot both use, as in Fenir's app: what the person does in a page takes it over.
import assert from "node:assert/strict"
import { setTimeout as pause } from "node:timers/promises"
import { describe, test } from "node:test"
import { startChromium, type Page } from "../src/box.ts"
import type { Done } from "../src/index.ts"
import type { Stand } from "../src/pages.ts"
import { inApp, linux, person, ref, until } from "./rig.ts"

const one = { "/": `<title>Shop</title><h1>Shop</h1><p>For walnut42</p><button onclick="fetch('/clicked')">Buy</button>`, "/two": "<title>Two</title><h1>Two</h1>", "/in": `<title>Sign in</title><form action=/code><input id=p type=password autofocus><button>Next</button></form>`, "/code": "<title>Code</title><p>Look at your phone</p>" , "/asks": `<body style="margin:0"><button style="width:200px;height:200px" onclick="this.textContent = confirm('Sure?') ? 'Yes' : 'No'">Ask</button>` }
const at = "http://site.test/"

// The time is for all of them together.
describe("one browser for both", { skip: !linux && !inApp, timeout: 180_000, concurrency: 2, tags: ["browser.shared"] }, () => {
  async function both(t: Parameters<typeof person>[0], quietMs: number) {
    const p = await person(t, one, { quietMs }), b = p.browsers, told: Stand[] = [], over = new AbortController()
    t.after(() => over.abort())
    const d = await b.act("nova", "c1", { do: "open", address: at })
    await b.stand("nova", "c1", (s) => void told.push(s), over.signal)
    await until("what stands around it", () => told.at(-1)?.title === "Shop")
    const buy = () => b.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Buy/), page: d.page!.number })
    return { ...p, b, d, told, buy, clicked: () => p.web.seen.filter((u) => u === "/clicked").length }
  }

  test("a touch takes it at once, and the bot goes on by itself from a new look, which was said before", async (t) => {
    const { b, d, told, buy, clicked } = await both(t, 4000)
    assert.deepEqual([told.at(-1)!.turn, told.at(-1)!.waits, told.at(-1)!.paused], ["bot", false, false])
    await b.touch("nova", "c1", { press: true })
    await until("the person's turn", () => told.at(-1)!.turn === "person")
    assert.equal(told.at(-1)!.goesOn, undefined, "nobody waits yet")
    const begun = Date.now(), waiting = buy()
    await until("the notice", () => told.at(-1)!.goesOn !== undefined)
    assert.ok(told.at(-1)!.goesOn! <= 4000 && !told.at(-1)!.paused)
    // Whatever they do starts the time anew. A busy computer can be seconds late with it.
    await pause(900)
    await b.touch("nova", "c1", { key: "ArrowDown" })
    const last = Date.now(), r = await waiting
    assert.ok(Date.now() - last >= 3900 && Date.now() - begun >= 4800, `went on after ${Date.now() - last} ms`)
    assert.equal(r.done, "no", "what it wanted before is void")
    assert.ok(r.page!.number > d.page!.number)
    assert.equal(clicked(), 0)
    assert.equal((await buy()).done, "no", "the old reference too")
    await until("the bot's turn", () => told.at(-1)!.turn === "bot" && !told.at(-1)!.waits)
    assert.equal((await b.act("nova", "c1", { do: "click", ref: ref(r.page!.text, /Buy/), page: r.page!.number })).done, "yes")
    assert.equal(clicked(), 1)
  })

  test("once they say Pause it waits until they say so, also if they touched the page before or after", async (t) => {
    const { b, told, buy } = await both(t, 300)
    await b.touch("nova", "c1", { press: true })
    await b.takeOver("nova", "c1")
    await until("the pause", () => told.at(-1)!.paused)
    await b.touch("nova", "c1", { press: true })
    let back = false
    const waiting = buy().then((r) => { back = true; return r })
    await until("that it waits", () => told.at(-1)!.waits)
    await pause(1200)
    assert.deepEqual([back, told.at(-1)!.paused, told.at(-1)!.goesOn], [false, true, undefined])
    await b.handBack("nova", "c1")
    assert.equal((await waiting).done, "no")
    // And a touch after that is only a touch again.
    await b.touch("nova", "c1", { press: true })
    assert.match((await b.act("nova", "c1", { do: "read" })).page!.text, /Shop/)
  })

  test("while they sign in it never goes on by itself, also on the pages after that", { tags: ["browser.waits"] }, async (t) => {
    const { b, told } = await both(t, 300)
    await b.touch("nova", "c1", { press: true })
    await b.input("nova", "c1", { do: "go", address: `${at}in` })
    await until("the page", () => told.at(-1)!.title === "Sign in")
    let back = false
    const waiting = b.act("nova", "c1", { do: "read" }).then((r) => { back = true; return r })
    await until("the pause", () => told.at(-1)!.paused)
    await b.input("nova", "c1", { do: "go", address: `${at}code` })
    await until("the next page", () => told.at(-1)!.title === "Code")
    await b.touch("nova", "c1", { press: true })
    await pause(1200)
    assert.deepEqual([back, told.at(-1)!.paused, told.at(-1)!.goesOn], [false, true, undefined])
    await b.handBack("nova", "c1")
    assert.match((await waiting).page!.text, /your phone/)
  })

  test("what a page asks them waits for their answer, also when the bot would go on by now", async (t) => {
    const { b, d, told, buy } = await both(t, 300)
    await b.act("nova", "c1", { do: "open", address: `${at}asks`, page: d.page!.number })
    await b.touch("nova", "c1", { press: true })
    await b.input("nova", "c1", { do: "down", x: 20, y: 20 })
    await b.input("nova", "c1", { do: "up", x: 20, y: 20 })
    await until("the question", () => told.at(-1)!.asks === "Sure?")
    const waiting = buy()
    await pause(1200)
    const { asks, turn, paused, goesOn } = told.at(-1)!
    assert.deepEqual([asks, turn, paused, goesOn], ["Sure?", "person", false, undefined])
    const answered = Date.now()
    assert.equal(await b.input("nova", "c1", { do: "answer", yes: true }), true)
    // Nobody pressed Pause, so it goes on by itself, after the same quiet time as ever.
    assert.match((await waiting).page!.text, /Yes/)
    assert.ok(Date.now() - answered >= 290, `went on after ${Date.now() - answered} ms`)
  })

  test("a question that they leave open in another tab keeps the bot waiting no longer", async (t) => {
    const { b, d, told, buy } = await both(t, 300)
    await b.act("nova", "c1", { do: "open", address: `${at}asks`, tab: "new", page: d.page!.number })
    await b.touch("nova", "c1", { press: true })
    for (const way of ["down", "up"] as const) await b.input("nova", "c1", { do: way, x: 20, y: 20 })
    await until("the question", () => told.at(-1)!.asks === "Sure?")
    const waiting = buy()
    await pause(600)
    await b.touch("nova", "c1", { press: true })
    assert.equal(await b.input("nova", "c1", { do: "tab", tab: 1 }), true)
    assert.match((await Promise.race([waiting, pause(5000)]))?.page!.text ?? "It still waits", /For walnut42/)
  })

  test("whoever does something in the last moment keeps it", async (t) => {
    const { b, told, buy } = await both(t, 400)
    await b.touch("nova", "c1", { press: true })
    const waiting = buy()
    for (let i = 0; i < 12; i++) { await pause(i % 2 ? 399 : 380); await b.touch("nova", "c1", { press: true }); assert.equal(b.turn("nova", "c1"), "person"); await pause(30); assert.equal(b.turn("nova", "c1"), "person", `after touch ${i}`); await until("the app's word of it", () => told.at(-1)!.turn === b.turn("nova", "c1")) } // it hears it once the titles are read
    await waiting
  })

  test("the bot never reads what they typed or pasted", { tags: ["browser.secrets"] }, async (t) => {
    const { b, d } = await both(t, 300)
    assert.match(d.page!.text, /walnut42/)
    for (const k of ["w", "a", "l", "x"]) await b.touch("nova", "c1", { text: k })
    await b.touch("nova", "c1", { key: "Backspace" })
    await b.touch("nova", "c1", { text: "lnut42".slice(1) })
    const r = await b.act("nova", "c1", { do: "read" })
    assert.ok(!JSON.stringify(r).includes("walnut42"), r.page!.text)
    assert.match(r.page!.text, /\[hidden\]/)
  })

  test("the buttons around the page: new, other and closed tabs, back, forward and again", async (t) => {
    const { b, told, web } = await both(t, 60_000), now = () => told.at(-1)!, press = (i: Parameters<typeof b.input>[2]) => Promise.race([b.input("nova", "c1", i), pause(15_000, undefined, { ref: false }).then(() => { throw new Error(`Never ended: ${JSON.stringify(i)}`) })])
    assert.equal(await press({ do: "new" }), false, "not while the bot has it")
    await b.touch("nova", "c1", { press: true })
    assert.equal(await press({ do: "new" }), true)
    await until("the new tab", () => now().tabs === 2 && now().tab === 2)
    await press({ do: "go", address: `${at}two` })
    await until("its page", () => now().title === "Two")
    assert.deepEqual(now().all.map((x) => x.title), ["Shop", "Two"])
    await press({ do: "tab", tab: 1 })
    await until("the first", () => now().tab === 1 && now().title === "Shop")
    await press({ do: "close", tab: 2 })
    await until("one tab", () => now().tabs === 1)
    await press({ do: "go", address: `${at}two` })
    await until("the page", () => now().title === "Two")
    await press({ do: "back" })
    await until("the page before", () => now().title === "Shop")
    await press({ do: "forward" })
    await until("the page after", () => now().title === "Two")
    const seen = web.seen.filter((u) => u === "/two").length
    await press({ do: "reload" })
    await until("it again", () => web.seen.filter((u) => u === "/two").length === seen + 1)
    await press({ do: "close", tab: 1 })
    await until("no tab", () => now().tabs === 0)
    await press({ do: "new" })
    await until("a new one", () => now().tabs === 1)
  })

  test("a tab is closed at once, also when Chromium never says so, and what its page still does comes to nobody", { skip: inApp }, async (t) => {
    const pages: Page[] = [], p = await person(t, one, { quietMs: 60_000, start: async (_, own) => {
      const context = await startChromium({ ...p.place, wayOut: p.filter.at }, own)
      context.on("page", (page) => { pages.push(page); page.close = () => new Promise(() => {}) })
      return context
    } }), b = p.browsers, soon = <T>(what: Promise<T>) => Promise.race([what, pause(3000, "never")]), still = () => p.web.seen.filter((u) => u === "/still").length
    const first = await b.act("nova", "c1", { do: "open", address: at }), { page } = await b.act("nova", "c1", { do: "open", address: at, tab: "new", page: first.page!.number }), told: Stand[] = [], over = new AbortController()
    t.after(() => over.abort())
    await b.stand("nova", "c1", (s) => void told.push(s), over.signal)
    await pages[1]!.mouse.click(5, 5) // from here on it may ask whether to leave
    await pages[1]!.evaluate("onbeforeunload = (e) => e.preventDefault(); setTimeout(() => open('/two'), 1000); setInterval(() => fetch('/still'), 200); 0")
    assert.equal((await soon(b.act("nova", "c1", { do: "close", tab: 2, page: page!.number })) as Done).done, "yes")
    await until("its pop-up", () => pages.length === 3)
    await pause(300)
    assert.equal(told.at(-1)!.tabs, 1)
    await b.touch("nova", "c1", { press: true })
    assert.equal(await soon(b.input("nova", "c1", { do: "close", tab: 1 })), true)
    assert.equal(await soon(b.input("nova", "c1", { do: "new" })), true, "and what comes after it goes on")
    await until("its page to be empty", () => pages[1]!.url() === "about:blank")
    const was = still()
    await pause(600)
    assert.equal(still(), was)
  })
})
