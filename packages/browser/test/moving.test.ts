// A bot's browser that goes on somewhere else, as between Fenir's app and its server.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import type http from "node:http"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { describe, test } from "node:test"
import type { Browsers } from "../src/index.ts"
import { startChromium } from "../src/box.ts"
import { arrive, filter, folder, framesOf, inApp, leave, linux, pack, person, ref, unpack, until, type Parcel, type State } from "./rig.ts"

const at = "http://site.test/"
/** Other pages of it, which a test adds. */
const others = new Map<string, http.RequestListener>([["/bill", (q, r) => r.writeHead(200, { "content-disposition": 'attachment; filename="bill.txt"' }).end("Two cups")]])
/** It knows who someone is by a cookie that no script sees, and keeps more in every way that there is. */
const shop: http.RequestListener = (q, r) => {
  const other = others.get(q.url!)
  if (other) return other(q, r)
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

describe("a bot's browser moves", { skip: !linux && !inApp, timeout: 240_000, concurrency: 2, tags: ["browser.moves"] }, () => {
  async function two(t: Parameters<typeof person>[0]) {
    const p = await person(t, shop), dir = folder(t), f = await filter(t, dir, { "site.test": p.web.port, "other.test": p.web.port })
    const { openBrowsers } = await import("../src/index.ts"), app = (globalThis as any).fenirApp, there = (app ?? openBrowsers)({ folder: dir, wayOut: f.at, check: async () => undefined }, {}) as typeof p.browsers
    t.after(() => there.close())
    return { ...p, here: p.browsers, there, to: dir }
  }
  async function filled(b: Browsers) {
    await go(b, "nova", "c1", `${at}in`)
    for (const [q, anew] of [["?a", false], ["?b", true]] as const) {
      await go(b, "nova", "c1", `${at}${q}#fill`, anew)
      await until("what it keeps", async () => (await b.act("nova", "c1", { do: "read" })).page!.text.includes(`dark /${q}`))
    }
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
    const state = await leave(here, "nova")
    assert.deepEqual(here.running(), [])
    const asked = web.seen.length
    await arrive(there, "nova", state, 1)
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
    await arrive(here, "nova", await leave(there, "nova"), 2)
    assert.match((await here.act("nova", "c1", { do: "read" })).page!.text, /Hello Ana/)
  })

  test("a copy is sent whenever something changed, and is enough to go on when the first is suddenly gone", async (t) => {
    const { here, there } = await two(t), over = new AbortController(), copies: Buffer[] = []
    t.after(() => over.abort())
    await go(here, "nova", "c1", at)
    void here.follow("nova", async (p) => { copies.push(Buffer.concat([...p])) }, over.signal)
    await until("the first", () => copies.length)
    await go(here, "nova", "c1", `${at}in`)
    await until("the sign-in", () => unpack(copies.at(-1)!).cookies.some((c) => c.name === "who"), 15_000)
    await pause(4000)
    const n = copies.length
    await pause(4000)
    assert.equal(copies.length, n, "nothing is sent when nothing changed")
    await arrive(there, "nova", { data: copies.at(-1)!, secrets: [] }, 1)
    assert.match((await there.act("nova", "c1", { do: "read" })).page!.text, /Hello Ana/)
  })

  test("what the person typed stays hidden, and it is still theirs if they paused the bot", { tags: ["browser.secrets"] }, async (t) => {
    const { here, there } = await two(t)
    await go(here, "nova", "c1", at)
    await here.touch("nova", "c1", { text: "Hello" })
    await here.takeOver("nova", "c1")
    await arrive(there, "nova", await leave(here, "nova"), 1)
    assert.equal(there.turn("nova", "c1"), "person")
    await there.handBack("nova", "c1")
    await go(there, "nova", "c1", `${at}in`)
    assert.match((await there.act("nova", "c1", { do: "read" })).page!.text, /\[hidden\] Ana/)
  })

  test("what a page keeps in the background is in the copy too", async (t) => {
    const p = await person(t, (q, r) => r.end("<h1>Notes</h1><script>setTimeout(() => { localStorage.note = 'walnut' }, 7000)</script>")), over = new AbortController(), copies: Buffer[] = []
    t.after(() => over.abort())
    await go(p.browsers, "nova", "c1", at)
    void p.browsers.follow("nova", async (p) => { copies.push(Buffer.concat([...p])) }, over.signal)
    await until("the first", () => copies.length)
    // How often it looks follows how long a look takes, which is long on a busy computer.
    await until("the note", () => unpack(copies.at(-1)!).sites["http://site.test"]?.local.note === "walnut", 150_000)
  })

  test("a browser that nobody uses ends, however often it is copied", async (t) => {
    const p = await person(t, (q, r) => r.end("<h1>Clock</h1><script>setInterval(() => { document.cookie = 'now=' + Date.now() }, 500)</script>"), { idleMs: 15_000 }), over = new AbortController(), copies: Buffer[] = []
    t.after(() => over.abort())
    await go(p.browsers, "nova", "c1", at)
    void p.browsers.follow("nova", async (p) => { copies.push(Buffer.concat([...p])) }, over.signal)
    await until("its end", () => !p.browsers.running().length, 90_000)
    assert.ok(copies.length > 1)
  })

  const state = (sites: State["sites"]): State => ({ cookies: [], sites, chats: {} })
  const many = (n: number) => ({ name: "big", version: 1, stores: [{ name: "s", keyPath: null, auto: false, indexes: [], rows: Array.from({ length: n }, (_, i) => [i, "x".repeat(200)]) }] })
  test("a site whose data can't be put back is told, and keeps nothing else from arriving", async (t) => {
    const { there, to } = await two(t), chats = { c1: { open: [at], at: 0, turn: "bot", page: 1 } } as unknown as State["chats"]
    const wrong = { name: "wrong", version: 1, stores: [{ name: "s", keyPath: "id", auto: false, indexes: [], rows: [[1, {}]] }] }
    await arrive(there, "nova", { data: pack({ ...state({ "http://other.test": { local: { half: "1" }, dbs: [wrong, many(3)] }, "http://site.test": { local: { theme: "dark" }, dbs: [] } }), chats }), secrets: [] }, 1)
    const d = await there.act("nova", "c1", { do: "read" })
    // The page shows it only once its database is open.
    await until("what the other site keeps", async () => /dark/.test((await there.act("nova", "c1", { do: "read" })).page!.text))
    assert.match(JSON.stringify(d), /couldn't all be put back[^"]*other\.test/)
    // It stays, also once the site was open, in every copy and after a restart, until it can be put back.
    await go(there, "nova", "c1", "http://other.test/")
    const names = (s: State) => s.sites["http://other.test"]!.dbs.map((d) => `${(d as { name: string }).name} ${(d as { stores: { rows: unknown[] }[] }).stores[0]!.rows.length}`).sort(), copies: Buffer[] = [], over = new AbortController(), all = ["big 3", "shop 0", "wrong 1"]
    void there.follow("nova", async (p) => { copies.push(Buffer.concat([...p])) }, over.signal)
    await until("a copy", () => copies.length)
    over.abort()
    assert.deepEqual(names(unpack(copies.at(-1)!)), all)
    await there.rest("nova")
    const waits = fs.globSync(path.join(to, "**/waits/*.gz"))[0]!, kept = framesOf(fs.readFileSync(waits)) as [string, { name: string }][]
    assert.deepEqual(kept.filter((p) => p[0] === "db").map((p) => p[1].name), ["wrong"])
    await there.act("nova", "c1", { do: "read" })
    assert.ok(fs.existsSync(waits))
    const last = await leave(there, "nova")
    assert.deepEqual(names(unpack(last.data)), all)
  })

  test("what has arrived isn't lost if the browser ends while it is put in", { skip: inApp && "It ends with the app" }, async (t) => {
    const { there, to } = await two(t), chats = { c1: { open: [at], at: 0, turn: "bot", page: 1 } } as unknown as State["chats"]
    await arrive(there, "nova", { data: pack({ ...state({ "http://other.test": { local: {}, dbs: [many(60_000)] }, "http://site.test": { local: { theme: "dark" }, dbs: [] } }), chats }), secrets: [] }, 1)
    const first = there.act("nova", "c1", { do: "read" }).catch(() => undefined)
    await until("the database", () => fs.globSync(path.join(to, "**/IndexedDB/*other.test*")).length)
    execFileSync("pkill", ["-9", "-f", `user-data-dir=${to}`])
    await first
    await until("what it keeps", async () => /dark/.test((await there.act("nova", "c1", { do: "read" })).page?.text ?? ""))
  })

  describe("what couldn't be put back", { skip: inApp && "It is the same there, and only here a page can be made to fail", concurrency: 2 }, () => {
    const other = "http://other.test", rows = (s: State, name = "big") => (s.sites[other]?.dbs as { name: string; stores: { rows: unknown[] }[] }[] | undefined)?.find((d) => d.name === name)?.stores[0]?.rows.length
    /** `no.site`: no page for what a site keeps can be opened. */
    async function late(t: Parameters<typeof person>[0], againMs = 60_000) {
      const p = await two(t), no = { site: false, /** It is killed once a database is being filled. */ end: false }, place = { folder: p.to, wayOut: path.join(p.to, "way-out"), check: async () => undefined }, { openBrowsers } = await import("../src/index.ts"), all: Browsers[] = []
      const open = () => {
        const b = openBrowsers(place, { againMs, start: async (_bot, own, anew) => {
          const c = await startChromium(place, own, { anew }), real = c.newCDPSession.bind(c)
          c.newCDPSession = async (x) => { const s = await real(x), send = s.send.bind(s) as (...a: unknown[]) => Promise<never>; s.send = (async (...a: unknown[]) => { if (no.site && a[0] === "Network.setBypassServiceWorker") throw new Error("Not now"); return send(...a) }) as never; return s }
          const page = c.newPage.bind(c)
          c.newPage = async () => { const x = await page(), run = x.evaluate.bind(x) as (...a: unknown[]) => Promise<never>; x.evaluate = (async (...a: unknown[]) => { if (no.end && (a[0] as { name?: string }).name === "filled") { no.end = false; execFileSync("pkill", ["-9", "-f", `user-data-dir=${p.to}`]) } return run(...a) }) as never; return x }
          return c
        } })
        all.push(b)
        return b
      }
      t.after(async () => { for (const b of all) await b.close() })
      return { ...p, no, open, waits: () => fs.globSync(path.join(p.to, "**/waits/*.gz"))[0] }
    }
    const held = (sites: State["sites"]) => pack({ ...state(sites), chats: { c1: { open: [at], at: 0, turn: "bot", page: 1 } } as unknown as State["chats"] }), big = (n: number) => held({ [other]: { local: { theme: "dark" }, dbs: [many(n)] } })

    test("is in every copy, also after a restart while the site can't be read either", async (t) => {
      const { open, no } = await late(t), first = open()
      no.site = true
      await arrive(first, "nova", { data: big(3), secrets: [] }, 1)
      await first.act("nova", "c1", { do: "read" })
      await first.close()
      const now = open()
      await now.act("nova", "c1", { do: "read" })
      const s = unpack((await leave(now, "nova")).data)
      assert.equal(rows(s), 3)
      assert.equal(s.sites[other]!.local.theme, "dark")
    })

    test("is put back while the browser stays open", async (t) => {
      const { open, no, waits } = await late(t, 300), b = open()
      no.site = true
      await arrive(b, "nova", { data: big(3), secrets: [] }, 1)
      await b.act("nova", "c1", { do: "read" })
      assert.ok(waits())
      no.site = false
      await until("it there", () => !waits())
      assert.equal(rows(unpack((await leave(b, "nova")).data)), 3)
    })

    test("is there whole or not at all if the browser ends in the middle of a later try", async (t) => {
      const { open, no, waits } = await late(t, 1000), first = open()
      no.site = true
      await arrive(first, "nova", { data: big(60_000), secrets: [] }, 1)
      await first.act("nova", "c1", { do: "read" })
      await first.close()
      no.site = false
      no.end = true
      const b = open()
      await b.act("nova", "c1", { do: "read" }).catch(() => {})
      assert.equal(no.end, false)
      assert.match((await b.act("nova", "c1", { do: "read" })).page!.text, /Nobody/)
      await until("it there", () => !waits()) // at once, or a busy computer needs another try
      assert.equal(rows(unpack((await leave(b, "nova")).data)), 60_000)
    })

    test("never takes the place of what the site made itself since, in whatever version", async (t) => {
      const { open, no, waits } = await late(t), first = open(), old = (version: number, name: string) => ({ ...many(3), name, version, stores: [{ ...many(3).stores[0]!, name: "cart" }] })
      no.site = true
      await arrive(first, "nova", { data: held({ [other]: { local: {}, dbs: [old(1, "shop"), old(1, "more")] } }), secrets: [] }, 1)
      await go(first, "nova", "c1", `${other}/#fill`)
      await go(first, "nova", "c1", at)
      await go(first, "nova", "c1", `${other}/`)
      await until("what the site made", async () => /86400000/.test((await first.act("nova", "c1", { do: "read" })).page!.text))
      await first.close()
      no.site = false
      const b = open()
      await b.act("nova", "c1", { do: "read" })
      assert.equal(waits(), undefined)
      const s = unpack((await leave(b, "nova")).data)
      assert.deepEqual([rows(s, "shop"), rows(s, "more")], [1, 3])
    })
  })

  test("a site's databases go along whatever their size, and however much else it keeps", { timeout: 120_000 }, async (t) => {
    const { here, there } = await two(t), size = 6 << 20, mb = 42
    const page = (q: http.IncomingMessage, r: http.ServerResponse) => r.end(`<p id=is></p><script>
      const q = indexedDB.open("films", 1)
      q.onupgradeneeded = () => q.result.createObjectStore("f", { keyPath: "id" })
      q.onsuccess = async () => {
        const db = q.result, f = () => db.transaction("f", "readwrite").objectStore("f"), end = (r) => new Promise((ok) => { r.onsuccess = () => ok(r.result) })
        if (location.hash === "#fill") for (let id = 0; id < ${mb / 6}; id++) { const b = new Uint8Array(${size}); for (let i = 0; i < b.length; i += 65536) crypto.getRandomValues(b.subarray(i, i + 65536)); b[0] = id; await end(f().put({ id, b })) }
        if (location.hash === "#fill") for (let id = 100; id < 400; id++) await end(f().put({ id, b: new Uint8Array([id % 200]) }))
        const all = await end(f().getAll())
        is.textContent = all.length + " films, " + all.reduce((n, x) => n + x.b.length, 0) + " bytes, last " + all.at(-1).b[0]
      }
    </script>`)
    others.set("/films", page)
    await go(here, "nova", "c1", "http://site.test/films#fill")
    const is = async (b: Browsers) => (await b.act("nova", "c1", { do: "read" })).page!.text, all = new RegExp(`307 films, ${mb * (1 << 20) + 300} bytes, last ${399 % 200}`)
    await until("the films", async () => all.test(await is(here)))
    const parcel = await leave(here, "nova")
    assert.ok(parcel.data.length > mb * (1 << 20))
    // However many there are to read, a busy computer has only one of the large ones to do at a time.
    const large = (framesOf(parcel.data) as unknown[][]).filter((p) => p[0] === "rows").map((p) => (p[2] as unknown[]).filter((r) => JSON.stringify(r).length > size).length)
    assert.equal(Math.max(...large), 1)
    await arrive(there, "nova", parcel, 1)
    await go(there, "nova", "c1", "http://site.test/films")
    await until("the films there", async () => all.test(await is(there)))
  })

  test("a database is read as it is at one moment, also while its site goes on writing in it", async (t) => {
    const { here } = await two(t), rows = 1500
    others.set("/pairs", (q, r) => r.end(`<p id=is></p><script>
      const q = indexedDB.open("pairs", 1), b = () => crypto.getRandomValues(new Uint8Array(4000))
      q.onupgradeneeded = () => { q.result.createObjectStore("a"); q.result.createObjectStore("b") }
      q.onsuccess = () => {
        const t = q.result.transaction(["a", "b"], "readwrite")
        for (let n = 0; n < ${rows}; n++) t.objectStore("a").put(b(), n)
        // Each time one before all others, one after them, and one in the other store.
        const more = (n) => { const t = q.result.transaction(["a", "b"], "readwrite"), a = t.objectStore("a"); a.put(1, -n); a.put(1, ${rows} + n); t.objectStore("b").put(1, n); t.oncomplete = () => { is.textContent = "Wrote"; setTimeout(more, 1, n + 1) } }
        t.oncomplete = () => more(1)
      }
    </script>`))
    await go(here, "nova", "c1", "http://site.test/pairs")
    await until("the first", async () => /Wrote/.test((await here.act("nova", "c1", { do: "read" })).page!.text))
    const [a, b] = (unpack((await leave(here, "nova")).data).sites["http://site.test"]!.dbs as { name: string; stores: { rows: [number, unknown][] }[] }[]).find((d) => d.name === "pairs")!.stores.map((s) => s.rows.map(([k]) => k))
    const before = a!.filter((k) => k < 0).length
    assert.ok(before > 0)
    assert.deepEqual([a!.length, a!.filter((k) => k >= rows + 1).length, b!.length], [rows + 2 * before, before, before])
  })

  test("whatever kind of thing a site keeps arrives as it was, and what can't is told and changes nothing else", async (t) => {
    const { here, there } = await two(t)
    others.set("/kinds", (q, r) => r.end(`<p id=is></p><script>
      const q = indexedDB.open("kinds", 1)
      q.onupgradeneeded = () => q.result.createObjectStore("k", { keyPath: "id" })
      q.onsuccess = async () => {
        const db = q.result, all = () => new Promise((ok) => { const g = db.transaction("k").objectStore("k").getAll(); g.onsuccess = () => ok(g.result) })
        if (!(await all()).length) {
          const own = await createImageBitmap(new ImageData(1, 1)), holes = [1, , undefined, 4], ring = { list: [] }, one = { n: 1 }, mem = new Uint8Array([1, 2, 3, 4]), named = [1], both = [1, ,], grow = new ArrayBuffer(4, { maxByteLength: 8 }), odd = new ArrayBuffer(3, { maxByteLength: 4 }), none = new ArrayBuffer(0, { maxByteLength: 4 }), tight = new ArrayBuffer(4, { maxByteLength: 4 }), coded = Object.assign(new TypeError("x"), { code: "E" })
          both.extra = "x"
          ring.ring = ring
          ring.list.push(ring.list, new Map([[ring, new Set([ring])]]))
          named.also = "x"
          const t = db.transaction("k", "readwrite"), s = t.objectStore("k")
          for (const [id, v] of Object.entries({ pattern: /ab+c/gi, wrong: new TypeError("Not so", { cause: "why" }), gone: new DOMException("It is gone", "AbortError"), late: new Date(NaN), boxed: [new String("s"), new Number(5), new Boolean(false)], holes, named, zero: -0, dollar: { $: "date", v: 1 }, none: undefined, ring, twice: [one, one, { ...one }], views: [mem.subarray(1, 3), new DataView(mem.buffer)], image: new ImageData(new Uint8ClampedArray([1, 2, 3, 4]), 1, 1), deep: new ImageData(new Float16Array([0.5, 2, 0, 1]), 1, 1, { pixelFormat: "rgba-float16" }), shape: new DOMRect(1, 2, 3, 4), both, grow: [new Uint8Array(grow), new Uint8Array(grow, 0, 4)], odd: [new Uint16Array(odd), new Uint16Array(odd, 0, 1), new Uint8Array(none), new Uint8Array(none, 0, 0), new DataView(none)], tight: [new Uint8Array(tight, 1), new Uint8Array(tight, 1, 3), new DataView(tight), new DataView(tight, 0, 4)], coded, proto: JSON.parse('{"__proto__":{"a":1}}'), file: new File(["abc"], "a.txt", { type: "text/plain", lastModified: 5 }) })) s.put({ id, v })
          s.put({ id: "own", v: { deep: own } })
          await new Promise((ok) => { t.oncomplete = ok })
        }
        const k = Object.fromEntries((await all()).map((x) => [x.id, x.v]))
        const tries = { pattern: () => String(k.pattern), wrong: () => k.wrong instanceof TypeError && k.wrong.message + k.wrong.cause === "Not sowhy", gone: () => k.gone instanceof DOMException && k.gone.name + k.gone.message === "AbortErrorIt is gone", late: () => String(k.late) === "Invalid Date", boxed: () => k.boxed.map((b) => typeof b + b).join() === "objects,object5,objectfalse", holes: () => k.holes.length === 4 && !(1 in k.holes) && 2 in k.holes && k.holes[3] === 4, named: () => k.named.also === "x" && k.named.length === 1, zero: () => Object.is(k.zero, -0), dollar: () => JSON.stringify(k.dollar) === '{"$":"date","v":1}', none: () => "none" in k && k.none === undefined, ring: () => { const { ring, list } = k.ring, [[a, b]] = [...list[1]]; return ring === k.ring && list[0] === list && a === ring && b.has(ring) }, twice: () => k.twice[0] === k.twice[1] && k.twice[0] !== k.twice[2] && k.twice[2].n === 1, views: () => k.views[0].join() === "2,3" && k.views[0].buffer === k.views[1].buffer && k.views[1].byteLength === 4, image: () => k.image.width === 1 && k.image.data.join() === "1,2,3,4", deep: () => k.deep.pixelFormat === "rgba-float16" && k.deep.data instanceof Float16Array && k.deep.data.join() === "0.5,2,0,1", shape: () => k.shape instanceof DOMRect && k.shape.height === 4, both: () => !(1 in k.both) && k.both.length === 2 && k.both.extra === "x", grow: () => { k.grow[0].buffer.resize(8); return k.grow.map((v) => v.length).join() === "8,4" }, odd: () => { k.odd[0].buffer.resize(4); k.odd[2].buffer.resize(4); return k.odd.map((v) => v.byteLength).join() === "4,2,4,0,4" }, tight: () => { const all = k.tight.map((v) => v.byteLength).join(); k.tight[0].buffer.resize(3); return all === "3,3,4,4" && k.tight[0].length === 2 && k.tight[1].length === 0 && k.tight[2].byteLength === 3 && (() => { try { return !k.tight[3].byteLength } catch { return true } })() }, coded: () => k.coded.message === "x" && !("code" in k.coded), proto: () => Object.keys(k.proto).join() === "__proto__", file: () => k.file.name + k.file.size + k.file.type + k.file.lastModified === "a.txt3text/plain5" }
        is.textContent = "Has " + Object.keys(k).join(" ") + ". Right: " + Object.entries(tries).map(([n, run]) => { try { return n + "=" + run() } catch (e) { return n + "=" + e } }).join(" ")
      }
    </script>`))
    const said = async (b: Browsers) => { let text = ""; await until("the kinds", async () => (text = (await b.act("nova", "c1", { do: "read" })).page!.text).includes("Right:")); return text }
    const names = "both boxed coded deep dollar file gone grow holes image late named none odd own pattern proto ring shape tight twice views wrong zero", right = (text: string) => { const all = text.split("Right: ")[1]!.split("\n")[0]!; assert.doesNotMatch(all, /=(?!true|\/ab\+c\/gi)/); assert.match(all, /pattern=\/ab\+c\/gi/) }
    await go(here, "nova", "c1", "http://site.test/kinds")
    const before = await said(here)
    assert.ok(before.includes(`Has ${names}.`), before)
    right(before)
    await arrive(there, "nova", await leave(here, "nova"), 1)
    const notes = (await there.act("nova", "c1", { do: "read" })).page!.text, after = await said(there)
    assert.ok(after.includes(`Has ${names.replace(" own", "")}.`), after) // a bitmap is only for the browser that made it
    right(after)
    assert.match(notes, /Not all that these sites kept in it could come along[^"]*site\.test/)
  })

  test("a site goes on counting where it was, also if the last one that it counted is gone", async (t) => {
    const { here, there } = await two(t)
    others.set("/count", (q, r) => r.end(`<p id=is></p><script>
      const q = indexedDB.open("count", 1), stores = [["out", {}], ["in", { keyPath: "id" }], ["deep", { keyPath: "a.id" }], ["none", {}]]
      q.onupgradeneeded = () => { for (const [n, o] of stores) q.result.createObjectStore(n, { ...o, autoIncrement: true }) }
      q.onsuccess = () => {
        const t = q.result.transaction(stores.map(([n]) => n), "readwrite"), all = []
        for (const [n] of stores) { const s = t.objectStore(n), c = s.count(); c.onsuccess = () => { if (n !== "none") for (let i = 0; i < (location.hash ? 3 : 1); i++) { const a = s.add({ v: 1 }); a.onsuccess = () => { if (location.hash && i === 2) s.delete(a.result); all.push(n + a.result + "of" + c.result) } } else if (!location.hash) s.add({ v: 1 }).onsuccess = (e) => all.push(n + e.target.result + "of" + c.result) } }
        t.oncomplete = () => { is.textContent = "Counted " + all.sort().join(" ") }
      }
    </script>`))
    const said = async (b: Browsers) => { let text = ""; await until("the numbers", async () => (text = (await b.act("nova", "c1", { do: "read" })).page!.text).includes("Counted")); return /Counted .*/.exec(text)![0] }
    await go(here, "nova", "c1", "http://site.test/count#fill")
    assert.equal(await said(here), "Counted deep1of0 deep2of0 deep3of0 in1of0 in2of0 in3of0 out1of0 out2of0 out3of0")
    await go(here, "nova", "c1", at) // or its tab adds more when it opens again
    await arrive(there, "nova", await leave(here, "nova"), 1)
    await go(there, "nova", "c1", "http://site.test/count")
    assert.equal(await said(there), "Counted deep4of2 in4of2 none1of0 out4of2")
  })

  test("no number is given twice, also if the site counted on while it was read, or has none left", { skip: inApp && "It is the same there, and only here a page can be made to wait" }, async (t) => {
    const p = await two(t), { there } = p, dir = folder(t), f = await filter(t, dir, { "site.test": p.web.port }), { openBrowsers } = await import("../src/index.ts")
    let adds = 0
    const here = openBrowsers({ folder: dir, wayOut: f.at, check: async () => undefined }, { start: async (_bot, own, anew) => {
      const c = await startChromium({ folder: dir, wayOut: f.at, check: async () => undefined }, own, { anew }), page = c.newPage.bind(c)
      c.newPage = async () => {
        const x = await page(), run = x.evaluate.bind(x) as (...a: unknown[]) => Promise<never>
        // The site adds one and deletes it, once its database is open to be read. Its turn to write comes after that, and it has asked for it once this is back.
        x.evaluate = (async (...a: unknown[]) => { if ((a[0] as { name?: string }).name === "readRows" && !adds++) await c.pages().find((p) => p.url().endsWith("/on"))!.evaluate("add()"); return run(...a) }) as never
        return x
      }
      return c
    } })
    t.after(() => here.close())
    others.set("/on", (q, r) => r.end(`<p id=is></p><script>
      const q = indexedDB.open("on", 1), at = (n) => q.result.transaction(n, "readwrite").objectStore(n)
      q.onupgradeneeded = () => { for (const n of ["some", "full"]) q.result.createObjectStore(n, { autoIncrement: true }).createIndex("itself", "", { unique: true }) }
      const add = () => { const s = at("some"), a = s.add(1); a.onsuccess = () => s.delete(a.result) }
      q.onsuccess = () => {
        if (!localStorage.was) { localStorage.was = 1; at("some").add(0); const s = at("full"); s.put(1, 2 ** 53); s.delete(2 ** 53); s.transaction.oncomplete = () => { is.textContent = "Was" }; return }
        const a = at("some").add(5)
        a.onsuccess = () => { const b = at("full").add(1); b.onsuccess = () => { is.textContent = "Gave " + a.result + " and " + b.result }; b.onerror = () => { is.textContent = "Gave " + a.result + " and none" } }
      }
    </script>`))
    const says = (b: Browsers, what: RegExp) => until(String(what), async () => what.test((await b.act("nova", "c1", { do: "read" })).page!.text))
    await go(here, "nova", "c1", "http://site.test/on")
    await says(here, /Was/)
    const copies: Parcel[] = [], over = new AbortController()
    void here.follow("nova", async (p, secrets) => { copies.push({ data: Buffer.concat([...p]), secrets }) }, over.signal)
    await until("a copy", () => copies.length)
    over.abort()
    assert.ok(adds)
    await arrive(there, "nova", copies[0]!, 1)
    await says(there, /Gave 3 and none/)
  })

  /** Fills a database that takes a while to read, and then writes in another all the time. */
  const writing: http.RequestListener = (q, r) => r.end(`<p id=is></p><script>
    const q = indexedDB.open("z-long", 1), b = indexedDB.open("a-first", 1)
    b.onupgradeneeded = () => b.result.createObjectStore("s", { autoIncrement: true })
    q.onupgradeneeded = () => q.result.createObjectStore("s", { autoIncrement: true })
    q.onsuccess = () => { const c = q.result.transaction("s").objectStore("s").count(); c.onsuccess = () => {
      if (location.hash !== "#fill") return
      const t = q.result.transaction("s", "readwrite"); for (let n = 0; n < 40; n++) t.objectStore("s").add(new Uint8Array(1 << 20)); t.oncomplete = () => more()
    } }
    const more = () => { const t = b.result.transaction("s", "readwrite"), a = t.objectStore("s").add("x"); t.oncomplete = () => { is.textContent = "Wrote"; new Image().src = "/wrote" + a.result; setTimeout(more, 20) } }
  </script>`)
  /** Nothing that it said was written is missing. */
  function whole({ data }: Parcel, seen: string[]): void {
    const last = Math.max(...seen.filter((u) => u.startsWith("/wrote")).map((u) => Number(u.slice(6))))
    const has = (unpack(data).sites["http://site.test"]!.dbs as { name: string; stores: { rows: unknown[] }[] }[]).find((d) => d.name === "a-first")!.stores[0]!.rows.length
    assert.ok(has >= last, `${has} of ${last}`)
  }

  test("all that a site has written by the time the browser leaves is there, however long it takes to read the rest", async (t) => {
    const { here, web } = await two(t)
    others.set("/long", writing)
    await go(here, "nova", "c1", "http://site.test/long#fill")
    await until("the first", () => web.seen.includes("/wrote1"))
    whole(await leave(here, "nova"), web.seen)
  })

  test("a page that hangs doesn't keep its browser from moving", async (t) => {
    const { here, there, web } = await two(t)
    await go(here, "nova", "c1", `${at}in`)
    others.set("/hangs", (q, r) => r.end("<script>onload = () => setTimeout(() => { const x = new XMLHttpRequest(); x.open('GET', '/hung', false); x.send(); for (;;); }, 3000)</script>"))
    await go(here, "nova", "c1", `${at}hangs`)
    await until("it to hang", () => web.seen.includes("/hung"))
    const parcel = await leave(here, "nova")
    others.delete("/hangs")
    await arrive(there, "nova", parcel, 1)
    await go(there, "nova", "c1", at)
    assert.match((await there.act("nova", "c1", { do: "read" })).page!.text, /Hello Ana/)
  })

  test("a page that another opens while they are closed is closed too before the last copy", { skip: inApp && "Only here a page can be made to open at that moment" }, async (t) => {
    const p = await person(t, shop), dir = folder(t), f = await filter(t, dir, { "site.test": p.web.port }), { openBrowsers } = await import("../src/index.ts")
    let stays = false, opens = false
    const here = openBrowsers({ folder: dir, wayOut: f.at, check: async () => undefined }, { start: async (_bot, own, anew) => {
      const c = await startChromium({ folder: dir, wayOut: f.at, check: async () => undefined }, own, { anew })
      c.on("page", (x) => {
        const close = x.close.bind(x)
        x.close = async () => {
          // The one it opened stays for a while.
          if (x.url().includes("/long")) { stays = true; await pause(1000) }
          if (x.url().endsWith("/opens")) { if (opens) return; opens = true; const late = c.waitForEvent("page"); await x.evaluate("void open('/long#fill')"); await late; await until("the first", () => p.web.seen.includes("/wrote1")) }
          return close()
        }
      })
      return c
    } })
    t.after(() => here.close())
    others.set("/long", writing)
    await go(here, "nova", "c1", "http://site.test/opens")
    whole(await leave(here, "nova"), p.web.seen)
    assert.ok(stays) // on a slow computer its whole browser can end for that, which misses nothing either
  })

  test("where a page can't be closed, its whole browser ends before the last copy, and nothing is missing", { skip: inApp && "Only here a page can be made to stay open" }, async (t) => {
    const p = await two(t), { there } = p, dir = folder(t), f = await filter(t, dir, { "site.test": p.web.port }), { openBrowsers } = await import("../src/index.ts")
    let starts = 0, stuck = false
    const here = openBrowsers({ folder: dir, wayOut: f.at, check: async () => undefined }, { start: async (_bot, own, anew) => {
      const c = await startChromium({ folder: dir, wayOut: f.at, check: async () => undefined }, own, { anew })
      starts++
      c.on("page", (x) => x.on("framenavigated", () => { if (x.url().includes("/long")) x.close = () => new Promise(() => {}) }))
      // As on a Mac, where it also holds up every new page.
      const page = c.newPage.bind(c)
      c.newPage = () => (stuck && starts === 1 ? new Promise(() => {}) : page())
      return c
    } })
    t.after(() => here.close())
    others.set("/long", writing)
    await go(here, "nova", "c1", `${at}in`)
    await go(here, "nova", "c1", at, true)
    await go(here, "nova", "c1", "http://site.test/long#fill", true)
    await until("the first", () => p.web.seen.includes("/wrote1"))
    await go(here, "nova", "c1", `${at}bill`)
    let file: string | undefined
    await until("a file", async () => (file = (await here.act("nova", "c1", { do: "read" })).files?.[0]?.id))
    stuck = true
    // It isn't taken at first, and what a page offered is still there.
    await assert.rejects(here.leave("nova", async () => { throw new Error("The disk is almost full") }))
    assert.equal(starts, 2)
    const has: Buffer[] = []
    await here.take("nova", "c1", file!, async (p) => { has.push(p) })
    assert.equal(Buffer.concat(has).toString(), "Two cups")
    const parcel = await leave(here, "nova")
    assert.deepEqual(fs.globSync(path.join(dir, "**/offered/*")), [])
    whole(parcel, p.web.seen)
    assert.deepEqual(here.running(), [])
    await arrive(there, "nova", parcel, 1)
    await go(there, "nova", "c1", at)
    assert.match((await there.act("nova", "c1", { do: "read" })).page!.text, /Hello Ana/)
  })
  test("small things and then large ones are read a part at a time", async (t) => {
    const { here } = await two(t)
    others.set("/mixed", (q, r) => r.end(`<p id=is></p><script>
      const q = indexedDB.open("mixed", 1)
      q.onupgradeneeded = () => q.result.createObjectStore("m")
      q.onsuccess = () => { const t = q.result.transaction("m", "readwrite"), s = t.objectStore("m"); for (let n = 0; n < 2000; n++) s.put(n, n); for (let n = 2000; n < 2030; n++) s.put(new Uint8Array(2 << 20), n); t.oncomplete = () => { is.textContent = "Done" } }
    </script>`))
    await go(here, "nova", "c1", "http://site.test/mixed")
    await until("all of it", async () => /Done/.test((await here.act("nova", "c1", { do: "read" })).page!.text))
    const all = (framesOf((await leave(here, "nova")).data) as [string, number, [number, unknown][]][]).filter((p) => p[0] === "rows"), at = all.flatMap((p) => p[2]).map(([k]) => k).filter((k) => typeof k === "number")
    assert.ok(at.length >= 2030)
    assert.equal(Math.max(...all.map((p) => p[2].filter(([k]) => k >= 2000).length)), 1)
  })

  test("one that isn't taken in the end goes on where it is, with what a browser forgets when it closes", async (t) => {
    const { here } = await two(t), d = await filled(here)
    assert.match(d.page!.text, /Hello Ana/)
    await go(here, "nova", "c1", `${at}bill`)
    let file: string | undefined
    await until("a file", async () => (file = (await here.act("nova", "c1", { do: "read" })).files?.[0]?.id))
    await assert.rejects(here.leave("nova", async () => { throw new Error("The disk is almost full") }))
    let text = "", bill = ""
    await here.take("nova", "c1", file!, async (p) => { bill += String(p) })
    assert.equal(bill, "Two cups")
    await until("what it keeps", async () => (text = (await here.act("nova", "c1", { do: "read" })).page!.text).includes("86400000"))
    assert.match(text, /Hello Ana/)
    assert.match(text, /dark \/\?a 86400000\/2\/3/)
  })

  test("one doesn't close before what it would forget is written down", async (t) => {
    const { here, dir } = await two(t), d = await filled(here)
    assert.match(d.page!.text, /Hello Ana/)
    const real = fs.writeFileSync, full = t.mock.method(fs, "writeFileSync", ((at: string, ...x: [never]) => { if (String(at).startsWith(dir) && /session/.test(String(at))) throw new Error("The disk is full"); return real(at, ...x) }) as never)
    await assert.rejects(leave(here, "nova"), /disk is full/)
    full.mock.restore()
    assert.deepEqual(here.running(), ["nova"])
    assert.match((await here.act("nova", "c1", { do: "read" })).page!.text, /Hello Ana/)
    // Nor does its end write over that.
    let tabs = ""
    await here.leave("nova", async () => { tabs ||= fs.readFileSync(fs.globSync(path.join(dir, "**/tabs.json"))[0]!, "utf8") })
    assert.match(tabs, /"step":"\/\?a"/)
  })

  test("a copy that broke off takes no room from the next", async (t) => {
    const { there, to } = await two(t), data = pack({ cookies: [], chats: {}, sites: {} }), piece = (from: number, to: number) => there.bring("nova", 1, { size: data.length, from, data: data.subarray(from, to), secrets: [] })
    await piece(0, 9)
    const real = fs.statfsSync, half = () => fs.globSync(path.join(to, "**/coming.gz")).length > 0
    t.mock.method(fs, "statfsSync", ((at: string) => { const s = real(at); return at.startsWith(to) ? { ...s, bsize: 4096, bavail: half() ? 1000 : 1 << 30 } : s }) as never)
    await assert.rejects(piece(9, data.length), /no room/)
    await piece(0, data.length)
    assert.equal(there.epoch("nova"), 1)
  })

  test("one that found the disk full while it was written down takes no room from the next", async (t) => {
    const { there, to } = await two(t), site = { local: { a: "1" }, dbs: [] }, parcel = { data: pack({ cookies: [], chats: {}, sites: { "http://site.test": site, "http://other.test": site } }), secrets: [] }
    const real = fs.statfsSync, its = () => fs.globSync(path.join(to, "**/read/*")), came = () => fs.globSync(path.join(to, "**/coming.gz")).length > 0
    let first = true
    t.mock.method(fs, "statfsSync", ((at: string) => { const s = real(at); return at.startsWith(to) ? { ...s, bsize: 4096, bavail: its().some((f) => f.endsWith(".gz")) && (first || !came()) ? 1000 : 1 << 30 } : s }) as never)
    await assert.rejects(arrive(there, "nova", parcel, 1), /no room/)
    assert.deepEqual([its(), came()], [[], false])
    // It can also have ended before it gave the room back.
    first = false
    const read = path.join(to, "browser", "nova", "read")
    fs.mkdirSync(read, { recursive: true })
    fs.writeFileSync(path.join(read, "left.gz"), "")
    await arrive(there, "nova", parcel, 1)
    assert.equal(there.epoch("nova"), 1)
  })

  test("a browser that can't be read goes on as it is", { skip: inApp && "The file is only there on the server" }, async (t) => {
    const { here, dir } = await two(t)
    await go(here, "nova", "c1", at)
    await go(here, "nova", "c1", `${at}bill`)
    let file: string | undefined
    await until("a file", async () => (file = (await here.act("nova", "c1", { do: "read" })).files?.[0]?.id))
    const own = path.dirname(fs.globSync(path.join(dir, "**/sites.json"))[0]!)
    fs.mkdirSync(path.join(own, "like.json"))
    await assert.rejects(leave(here, "nova"))
    assert.deepEqual(here.running(), ["nova"])
    // Its pages were closed to read it, and are opened again.
    fs.rmdirSync(path.join(own, "like.json"))
    assert.match((await here.act("nova", "c1", { do: "read" })).page!.text, /Nobody/)
    // What a page offered before is still there.
    const has: Buffer[] = []
    await here.take("nova", "c1", file!, async (p) => { has.push(p) })
    assert.equal(Buffer.concat(has).toString(), "Two cups")
    assert.ok((await leave(here, "nova")).data.length)
  })

  test("another bot's is never touched", async (t) => {
    const { here, there } = await two(t)
    await go(here, "nova", "c1", `${at}in`)
    await go(there, "milo", "c2", at)
    await arrive(there, "nova", await leave(here, "nova"), 1)
    await there.act("nova", "c1", { do: "read" })
    await go(there, "milo", "c2", at)
    assert.match((await there.act("milo", "c2", { do: "read" })).page!.text, /Nobody/)
  })
})
