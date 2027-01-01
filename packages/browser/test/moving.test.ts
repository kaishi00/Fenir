// A bot's browser that goes on somewhere else, as between Fenir's app and its server.
import assert from "node:assert/strict"
import type http from "node:http"
import { setTimeout as pause } from "node:timers/promises"
import { describe, test } from "node:test"
import type { Browsers } from "../src/index.ts"
import { unpack } from "../src/state.ts"
import { filter, folder, inApp, linux, person, ref, until } from "./rig.ts"

const at = "http://site.test/"
/** It knows who someone is by a cookie that no script sees, and keeps more in every way that there is. */
const shop: http.RequestListener = (q, r) => {
  if (q.url === "/in") r.setHeader("set-cookie", ["who=ana; HttpOnly; SameSite=Lax; Max-Age=9999", "now=1; Path=/"]).writeHead(302, { location: "/" })
  r.end(`<title>Shop</title><p id=who>${/who=ana/.test(q.headers.cookie ?? "") && /now=1/.test(q.headers.cookie ?? "") ? "Hello Ana" : "Nobody"}</p><p id=kept></p><input aria-label=Note><a href=/in>In</a><button onclick="fetch('/clicked')">Buy</button><script>
    const q = indexedDB.open("shop", 3)
    q.onupgradeneeded = () => q.result.createObjectStore("cart", { autoIncrement: true })
    q.onsuccess = () => { const s = q.result.transaction("cart", "readwrite").objectStore("cart"), g = s.getAll(); g.onsuccess = () => {
      if (location.hash === "#fill") { s.add({ when: new Date(86400000), what: new Map([["tea", 2n]]), file: new Uint8Array([1, 2, 3]) }); localStorage.theme = "dark"; sessionStorage.step = location.pathname + location.search }
      const c = g.result[0]
      kept.textContent = [localStorage.theme, sessionStorage.step, c && c.when.getTime() + "/" + c.what.get("tea") + "/" + c.file[2]].join(" ")
    } }
  </script>`)
}

/** As a bot does: it looks first, and says which page it means. */
async function go(b: Browsers, bot: string, chat: string, address: string, anew = false) {
  const { page } = await b.act(bot, chat, { do: "read" }), d = await b.act(bot, chat, { do: "open", address, ...(page ? { page: page.number } : {}), ...(anew ? { tab: "new" } : {}) })
  assert.equal(d.done, "yes", d.why)
  return d
}
async function tab(b: Browsers, n: number) { const { page } = await b.act("nova", "c1", { do: "read" }), d = await b.act("nova", "c1", { do: "tab", tab: n, page: page!.number }); assert.equal(d.done, "yes", d.why) }

describe("a bot's browser moves", { skip: !linux && !inApp, timeout: 90_000, concurrency: 2, tags: ["browser.moves"] }, () => {
  async function two(t: Parameters<typeof person>[0]) {
    const p = await person(t, shop), dir = folder(t), f = await filter(t, dir, { "site.test": p.web.port })
    const { openBrowsers } = await import("../src/index.ts"), app = (globalThis as any).fenirApp, there = (app ?? openBrowsers)({ folder: dir, wayOut: f.at, check: async () => undefined }, {}) as typeof p.browsers
    t.after(() => there.close())
    return { ...p, here: p.browsers, there }
  }
  async function filled(b: Browsers) {
    await go(b, "nova", "c1", `${at}in`)
    await go(b, "nova", "c1", `${at}?a#fill`)
    await go(b, "nova", "c1", `${at}?b#fill`, true)
    // Both go to the same address, and each tab still has its own.
    await go(b, "nova", "c1", at)
    await tab(b, 1)
    await go(b, "nova", "c1", at)
    return b.act("nova", "c1", { do: "read" })
  }

  test("sign-ins, what sites keep and tabs arrive, and nothing decided before counts", async (t) => {
    const { here, there, web } = await two(t), d = await filled(here)
    assert.match(d.page!.text, /Hello Ana/)
    await go(there, "nova", "c1", at) // what was there goes
    const state = await here.leave("nova")
    assert.deepEqual(here.running(), [])
    const asked = web.seen.length
    await there.arrive("nova", state, 1)
    assert.equal(there.epoch("nova"), 1)
    const r = await there.act("nova", "c1", { do: "click", ref: ref(d.page!.text, /Buy/), page: d.page!.number })
    assert.equal(r.done, "no", "a reference from before is void")
    assert.ok(!web.seen.includes("/clicked"))
    let text = ""
    await until("what it keeps", async () => (text = (await there.act("nova", "c1", { do: "read" })).page!.text).includes("86400000"))
    assert.match(text, /Hello Ana/)
    assert.match(text, /dark \/\?a 86400000\/2\/3/)
    await tab(there, 2)
    assert.match((await there.act("nova", "c1", { do: "read" })).page!.text, /dark \/\?b 86400000\/2\/3/)
    assert.ok(web.seen.slice(asked).every((u) => u === "/" || u === "/favicon.ico"), web.seen.slice(asked).join())
    // And back again.
    await here.arrive("nova", await there.leave("nova"), 2)
    assert.match((await here.act("nova", "c1", { do: "read" })).page!.text, /Hello Ana/)
  })

  test("a copy is sent whenever something changed, and is enough to go on when the first is suddenly gone", async (t) => {
    const { here, there } = await two(t), over = new AbortController(), copies: Buffer[] = []
    t.after(() => over.abort())
    await go(here, "nova", "c1", at)
    void here.follow("nova", async ({ data }) => { copies.push(data) }, over.signal)
    await until("the first", () => copies.length)
    await go(here, "nova", "c1", `${at}in`)
    await until("the sign-in", () => unpack(copies.at(-1)!).cookies.some((c) => c.name === "who"), 15_000)
    await pause(4000)
    const n = copies.length
    await pause(4000)
    assert.equal(copies.length, n, "nothing is sent when nothing changed")
    await there.arrive("nova", { data: copies.at(-1)!, secrets: [] }, 1)
    assert.match((await there.act("nova", "c1", { do: "read" })).page!.text, /Hello Ana/)
  })

  test("what the person typed stays hidden, and it is still theirs if they paused the bot", { tags: ["browser.secrets"] }, async (t) => {
    const { here, there } = await two(t)
    await go(here, "nova", "c1", at)
    await here.touch("nova", "c1", { text: "Hello" })
    await here.takeOver("nova", "c1")
    await there.arrive("nova", await here.leave("nova"), 1)
    assert.equal(there.turn("nova", "c1"), "person")
    await there.handBack("nova", "c1")
    await go(there, "nova", "c1", `${at}in`)
    assert.match((await there.act("nova", "c1", { do: "read" })).page!.text, /\[hidden\] Ana/)
  })

  test("another bot's is never touched", async (t) => {
    const { here, there } = await two(t)
    await go(here, "nova", "c1", `${at}in`)
    await go(there, "milo", "c2", at)
    await there.arrive("nova", await here.leave("nova"), 1)
    await there.act("nova", "c1", { do: "read" })
    await go(there, "milo", "c2", at)
    assert.match((await there.act("milo", "c2", { do: "read" })).page!.text, /Nobody/)
  })
})
