// Bots search the web in whole chats, and the owner sets how.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { parseWeb, type Did, type Message, type Web } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { known } from "../src/web/addresses.ts"
import { app, model, type Device } from "./app.ts"
import { hits, json, parallelSays, result, services } from "./search-services.ts"

const q = { goal: "Find out when to sow beans", words: ["sow beans outdoors month", "bean sowing calendar"] }
async function home(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const s = await services(t), a = await app(t, { memory: true, parallelAt: s.parallelAt, searchMs: 1000, openAt: { address: "127.0.0.1", port: Number(new URL(s.base).port) }, ...o }), ana = a.person("Ana", "owner"), ben = a.person("Ben")
  const set = async (body: object): Promise<Web> => parseWeb(await a.ok(ana, "PUT", "/v1/web", body)), get = async (d: Device): Promise<Web> => parseWeb(await a.ok(d, "GET", "/v1/web"))
  const refused = async (body: object, d = ana): Promise<string> => { const r = await a.call(d, "PUT", "/v1/web", body); assert.equal(r.status, 409, JSON.stringify(r.body)); return r.body.error }
  const say = async (d: Device, chat: string, text = "When do I sow beans?") => { await a.send(d, chat, text); return a.answered(d, chat) }
  const search = (d: Device, chat: string, input: object = q) => { a.ai.next.push({ name: "search_web", input }); return say(d, chat) }
  return { s, a, ana, ben, set, get, refused, say, search, web: (m: Extract<Message, { from: "model" }>) => m.did?.find((d): d is Extract<Did, { kind: "web" }> => d.kind === "web"), last: () => s.asked.at(-1)! }
}

test("a bot searches, opens what it found, and the person sees both", { tags: ["web.search", "web.read"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana)
  await h.set({ on: true })
  h.s.parallel = (r, res) => json(res, 200, result(r.body.id, [...hits, { url: `${h.s.base}/nowhere`, title: "Gone", publish_date: null, excerpts: ["x"] }]))
  const m = await h.search(h.ana, chat)
  assert.match(m.text, /<outside>\nThis is from a web search[^]*f-[a-z0-9-]{8}, "sow beans outdoors month", 3 results\n\n1\. When to sow beans\nhttps:\/\/beans\.example\/sow, 2026-04-02\nSow them from the middle of May\.\n\nNot before the last frost\.\n\n2\. garden\.example\n/)
  assert.deepEqual(h.web(m), { kind: "web", searches: [{ words: [q.goal, ...q.words].join("\n") }], pages: [] })
  assert.equal(h.a.db(h.ana).prepare("SELECT outside FROM messages WHERE id = ?").get(m.id)!.outside, 2)
  // An address that it gave may be opened.
  h.a.ai.next.push({ name: "read", input: { what: `${h.s.base}/nowhere` } })
  assert.match((await h.say(h.ana, chat)).text, /error 404/)
  // All of it is there to be read, by the code.
  h.a.ai.next.push({ name: "read", input: { what: /f-[a-z0-9-]{8}/.exec(m.text)![0], words: "frost" } })
  assert.match((await h.say(h.ana, chat)).text, /Not before the last frost/)
  assert.deepEqual([(await h.get(h.ana)).today, (await h.get(h.ben)).today], [1, 0])
})

test("a link in the text of a result opens as the result itself does, and never leads into the home", { tags: ["web.read"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana), other = await h.a.chat(h.ana), bens = await h.a.chat(h.ben)
  await h.set({ on: true })
  h.s.parallel = (r, res) => json(res, 200, result(r.body.id, [{ url: "https://beans.example/", title: "Beans", publish_date: null, excerpts: [`Sow in May, see [the table](${h.s.base}/table) or http://192.168.1.1/admin. ${h.s.base}/cafe\u0301`] }]))
  await h.search(h.ana, chat)
  const read = async (d: Device, where: string, what: string) => { h.a.ai.next.push({ name: "read", input: { what } }); return (await h.say(d, where)).text }
  assert.match(await read(h.ana, chat, `${h.s.base}/table`), /error 404/) // it was asked for
  for (const form of ["NFC", "NFD"]) assert.match(await read(h.ana, chat, `${h.s.base}/caf\u00e9`.normalize(form)), /error 404/)
  assert.match(await read(h.ana, chat, "http://192.168.1.1/admin"), /home|network/i)
  const gave = (d: Device, where: string, what: string) => known(h.a.db(d), where, what) !== undefined
  assert.ok(gave(h.ana, chat, `${h.s.base}/table`))
  for (const [d, where, what] of [[h.ana, chat, `${h.s.base}/table?q=secret`], [h.ana, chat, `${h.s.base}/tables`], [h.ana, other, `${h.s.base}/table`], [h.ben, bens, `${h.s.base}/table`]] as const) assert.ok(!gave(d, where, what), what)
})

test("a search that wasn't made isn't said to have used what the person allowed between two bots", { tags: ["bot.hand-over"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana), own = (await h.a.bots(h.ana))[0]!, { bot: nova } = await h.a.ok(h.ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model })
  await h.a.ok(h.ana, "POST", "/v1/handing", { giver: own.id, doer: nova.id, of: "web" })
  await h.set({ on: true, limit: 1 })
  await h.a.ok(h.ana, "PATCH", `/v1/bots/${own.id}`, { web: false })
  const handed = async (title: string) => {
    h.a.ai.next.push({ name: "start_task", input: { title, goal: `use search_web 1 ${JSON.stringify(q)} // say Done`, bot: "Nova" } })
    await h.a.send(h.ana, chat, "Hand it over")
    let c: any
    await until("its end", async () => (c = (await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks.find((x: any) => x.title === title))?.task.ended)
    return c.task.allowed
  }
  assert.deepEqual([await handed("First"), await handed("Second")], [["web"], []])
})

test("a skill that searches the web is ready while the owner lets bots search", async (t) => {
  const h = await home(t), fits = async () => (await h.a.ok(h.ben, "GET", "/v1/skills")).skills[0].fits
  await h.a.ok(h.ben, "POST", "/v1/skills", { id: randomUUID(), bots: [], text: "---\nname: news\ndescription: Look for news\nallowed-tools: WebSearch\n---\nLook" })
  assert.deepEqual(await fits(), { how: "partly", missing: ["search_web"] })
  await h.set({ on: true })
  assert.deepEqual(await fits(), { how: "ready", missing: [] })
})

test("many long results fit, each with its beginning", async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana)
  await h.set({ on: true })
  h.s.parallel = (r, res) => json(res, 200, result(r.body.id, Array.from({ length: 10 }, (_, i) => ({ url: `https://a.example/${i}`, title: `Title ${i}`, publish_date: null, excerpts: [i ? `Begin ${i} ${"ü word ".repeat(600)}` : "Short"] }))))
  const { text } = await h.search(h.ana, chat)
  assert.ok(Buffer.byteLength(text) <= 8200 && Buffer.byteLength(text) > 7000, `${Buffer.byteLength(text)}`)
  assert.match(text, /10 results/)
  for (let i = 1; i < 8; i++) assert.match(text, new RegExp(`${i + 1}\\. Title ${i}\nhttps://a\\.example/${i}\nBegin ${i} `))
  assert.ok(!text.includes("Title 8"))
  // An answer can search for as long as its model has room.
  let n = 0
  h.s.parallel = (r, res) => { n++; json(res, 200, result(r.body.id, Array.from({ length: 10 }, (_, i) => ({ url: `https://a.example/${n}/${i}`, title: `Title ${i}`, publish_date: null, excerpts: [`Begin ${i} ${"ü word ".repeat(600)}`] })))) }
  for (let i = 0; i < 8; i++) h.a.ai.next.push({ name: "search_web", input: { ...q, words: [`more ${i}`] } })
  assert.match((await h.say(h.ana, chat)).text, /10 results/)
  assert.equal(n, 8)
  // An address is whole or not there.
  h.a.ai.next.length = 0
  const long = "x".repeat(1500)
  h.s.parallel = (r, res) => json(res, 200, result(r.body.id, Array.from({ length: 8 }, (_, i) => ({ url: `https://a.example/${i}/${long}/end`, title: "Long", publish_date: null, excerpts: ["word ".repeat(300)] }))))
  const lines = (await h.search(h.ana, await h.a.chat(h.ana))).text.split("\n").filter((l) => l.startsWith("https://"))
  assert.ok(lines.length > 0 && lines.every((l) => l.endsWith("/end")))
})

test("searching is off until the owner turns it on, and each change counts at once, also while an answer is being written", { tags: ["web.search", "settings.live"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana), bens = await h.a.chat(h.ben)
  const has = (r: { tools: { name: string }[] }) => r.tools.some((x) => x.name === "search_web")
  assert.match((await h.search(h.ana, chat)).text, /There is no tool called search_web/)
  assert.equal(h.s.asked.length, 0)
  assert.match(await h.refused({ on: true }, h.ben), /Only the owner/)
  h.s.parallel = (_, r) => json(r, 429, { error: { message: "Too many" } })
  assert.match(await h.refused({ on: true }), /Too many.*A key of their own/)
  assert.equal((await h.get(h.ana)).on, false)
  h.s.parallel = parallelSays
  assert.equal((await h.set({ on: true })).on, true)
  assert.match((await h.search(h.ben, bens)).text, /When to sow beans/)
  // Turned off while one is running, and in the same answer it isn't there any more.
  h.s.parallel = () => {}
  const before = h.s.asked.length
  h.a.ai.next.push({ name: "search_web", input: q }, { name: "search_web", input: q })
  await h.a.send(h.ben, bens, "And now?")
  await until("the search", () => h.s.asked.length > before)
  await h.set({ on: false })
  const m = await h.a.answered(h.ben, bens)
  assert.match(m.text, /There is no tool called search_web/)
  assert.equal(h.s.asked.length, before + 1)
  assert.equal(h.web(m)!.searches.length, 1) // it was sent, so it is shown
  assert.match(JSON.stringify(h.a.ai.asked), /Searching the web was just turned off/)
  assert.equal(has(h.a.ai.asked.at(-1)!), false)
})

test("a key comes and goes in the middle of a chat, and is never given back", { tags: ["web.search"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana), sent = () => [h.last().headers.authorization, h.last().body.params.arguments.session_id], key = "a-long-key-for-parallel-1234"
  await h.set({ on: true })
  assert.equal(h.last().body.params.arguments.session_id, undefined)
  await h.search(h.ana, chat); assert.deepEqual(sent(), [undefined, undefined])
  await h.search(h.ana, chat); assert.deepEqual(sent(), [undefined, "session_1"])
  await h.search(h.ana, await h.a.chat(h.ana)); assert.deepEqual(sent(), [undefined, undefined])
  const state = await h.set({ key }); assert.deepEqual(sent(), [`Bearer ${key}`, undefined])
  assert.equal(state.owner!.key, "1234")
  await h.search(h.ana, chat); assert.deepEqual(sent(), [`Bearer ${key}`, undefined])
  assert.ok(!JSON.stringify([await h.get(h.ana), await h.get(h.ben), h.a.server.setting("web", () => "")]).includes(key))
  assert.equal((await h.set({ key: "" })).owner!.key, "1234") // a field that was left alone
  h.s.parallel = (_, r) => json(r, 401, { message: "Invalid API key" })
  assert.match(await h.refused({ key: "another-key-that-is-wrong" }), /refused the key: “Invalid API key”/)
  h.s.parallel = parallelSays
  await h.search(h.ana, chat); assert.equal(sent()[0], `Bearer ${key}`)
  assert.equal((await h.set({ key: null })).owner!.key, null)
  await h.search(h.ana, chat); assert.equal(sent()[0], undefined)
  // One of its sessions that it doesn't take any more: the next one goes without.
  await h.search(h.ana, chat); assert.equal(sent()[1], "session_1")
  h.s.parallel = (r, res) => (r.body.params.arguments.session_id ? json(res, 200, { jsonrpc: "2.0", id: 1, result: { isError: true, content: [{ type: "text", text: "Unknown session" }] } }) : parallelSays(r, res))
  assert.match((await h.search(h.ana, chat)).text, /Unknown session/)
  assert.match((await h.search(h.ana, chat)).text, /When to sow beans/)
})

test("SearXNG takes Parallel's place, and gets the first words alone", { tags: ["web.search"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana)
  assert.match(await h.refused({ service: "searxng" }), /Type in the address/)
  assert.match(await h.refused({ searxng: "ftp://x" }), /isn't an address for SearXNG/)
  assert.match(await h.refused({ service: "searxng", searxng: `${h.s.base}/wrong` }), /error 404/)
  h.s.searxng = (_, r) => r.writeHead(403).end()
  assert.match(await h.refused({ service: "searxng", searxng: `${h.s.base}/searx` }), /"json" to "formats"/)
  h.s.searxng = (_, r) => json(r, 200, { results: [{ url: "https://beans.example/", title: "Mine", content: "From my own" }] })
  await h.set({ on: true, service: "searxng", searxng: `${h.s.base}/searx/` })
  const before = h.s.asked.length, m = await h.search(h.ana, chat)
  assert.match(m.text, /From my own/)
  assert.deepEqual(h.web(m)!.searches, [{ words: q.words[0] }])
  assert.deepEqual(h.s.asked.slice(before).map((x) => x.path), ["/searx/search?q=sow+beans+outdoors+month&format=json"])
  // One that fails goes to nobody else.
  h.s.searxng = (_, r) => r.writeHead(500).end()
  const failed = await h.search(h.ana, chat)
  assert.match(failed.text, /SearXNG answered with the error 500/)
  assert.equal(h.web(failed)!.searches.length, 1)
  assert.equal(h.s.asked.length, before + 2)
  assert.match(await h.refused({ searxng: null }), /Type in the address/)
})

test("beside the bot's words, a search holds nothing of who asks", { tags: ["web.search"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana), { id: bot } = (await h.a.bots(h.ana))[0]!
  await h.set({ on: true })
  await h.a.ok(h.ana, "PUT", "/v1/profile", { text: "Lives at 12 Rose Street" })
  await h.search(h.ana, chat); await h.search(h.ana, chat)
  const { raw, headers, path } = h.last(), all = JSON.stringify([raw, headers, path])
  for (const secret of [h.ana.person, h.ana.space, h.ana.session, h.ana.secret, chat, bot, "Ana", "Ben", "Rose Street", "When do I sow", new URL(h.a.base).port]) assert.ok(!all.includes(secret), secret)
  assert.deepEqual(JSON.parse(raw).params.arguments, { objective: q.goal, search_queries: q.words, session_id: "session_1" })
})

test("a limit is for each person and day, and only the owner sees how often others searched", { tags: ["web.search"] }, async (t) => {
  let now = Date.UTC(2026, 0, 5, 12)
  const h = await home(t, { now: () => now }), chat = await h.a.chat(h.ana), bens = await h.a.chat(h.ben)
  assert.match(await h.refused({ limit: 0 }), /from 1 on/)
  await h.set({ on: true, limit: 2 })
  for (let i = 0; i < 2; i++) assert.match((await h.search(h.ben, bens)).text, /When to sow beans/)
  const before = h.s.asked.length, no = await h.search(h.ben, bens)
  assert.match(no.text, /search 2 times a day/)
  assert.equal(h.web(no), undefined)
  assert.equal(h.s.asked.length, before)
  assert.match((await h.search(h.ana, chat)).text, /When to sow beans/)
  const mine = await h.get(h.ana), his = await h.get(h.ben)
  assert.deepEqual([his.today, his.month, his.owner], [2, 2, null])
  assert.deepEqual(mine.owner!.people.map((p) => [p.person, p.today, p.month]), [[h.ana.person, 1, 1], [h.ben.person, 2, 2]])
  assert.ok(!JSON.stringify(mine).includes("beans"))
  now += 24 * 3_600_000
  assert.match((await h.search(h.ben, bens)).text, /When to sow beans/)
  assert.deepEqual([(await h.get(h.ben)).today, (await h.get(h.ben)).month], [1, 3])
  now += 40 * 24 * 3_600_000
  assert.equal((await h.get(h.ben)).month, 0)
  assert.equal((await h.set({ limit: null })).limit, null)
})

test("a bot that may not use the web opens nothing and searches nothing, and says why", { tags: ["web.read", "web.search"] }, async (t) => {
  const h = await home(t), bot = (await h.a.bots(h.ana))[0]!, chat = await h.a.chat(h.ana), at = `${h.s.base}/page`
  await h.set({ on: true })
  assert.equal(bot.web, true)
  assert.equal((await h.a.ok(h.ana, "PATCH", `/v1/bots/${bot.id}`, { web: false })).bot.web, false)
  const before = h.s.asked.length
  h.a.ai.next.push({ name: "read", input: { what: at } })
  assert.match((await h.say(h.ana, chat, `Read ${at}`)).text, /This bot may not use the web, so nothing was opened/)
  assert.match((await h.search(h.ana, chat)).text, /There is no tool called search_web/)
  assert.equal(h.s.asked.length, before)
  assert.equal((await h.a.call(h.ana, "PATCH", `/v1/bots/${bot.id}`, { web: "no" })).status, 400)
  await h.a.ok(h.ana, "PATCH", `/v1/bots/${bot.id}`, { web: true })
  assert.match((await h.search(h.ana, chat)).text, /When to sow beans/)
})

test("a forget takes out the words of a search and what it found", { tags: ["web.search", "memory.forget"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana), bot = (await h.a.bots(h.ana))[0]!.id
  await h.set({ on: true })
  await h.search(h.ana, chat, { goal: "Find out how a walnut allergy is treated", words: ["walnut allergy treatment"] })
  const { memory } = await h.a.ok(h.ana, "POST", `/v1/bots/${bot}/memory`, { id: randomUUID(), text: "Has a walnut allergy" })
  await h.a.ok(h.ana, "DELETE", `/v1/bots/${bot}/memory/${memory.id}`)
  assert.deepEqual(h.web((await h.a.messages(h.ana, chat)).at(-1) as never), { kind: "web", searches: [{ words: null }], pages: [] })
  assert.equal(h.a.db(h.ana).prepare("SELECT count(*) AS n FROM long").get()!.n, 0)
  // Its words didn't say it, but what it found does.
  h.s.parallel = (r, res) => json(res, 200, result(r.body.id, [{ url: "https://nuts.example/", title: "Nuts", publish_date: null, excerpts: ["Someone with a cashew allergy can still eat seeds."] }]))
  await h.search(h.ana, chat, { goal: "Find out what to bake", words: ["baking ideas"] })
  const other = (await h.a.ok(h.ana, "POST", `/v1/bots/${bot}/memory`, { id: randomUUID(), text: "Has a cashew allergy" })).memory
  await h.a.ok(h.ana, "DELETE", `/v1/bots/${bot}/memory/${other.id}`)
  assert.deepEqual(h.web((await h.a.messages(h.ana, chat)).at(-1) as never)!.searches, [{ words: null }])
  assert.equal(h.a.db(h.ana).prepare("SELECT count(*) AS n FROM long").get()!.n, 0)
})

test("a search that was sent is shown at once, and stays when the answer is stopped", { tags: ["web.search"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana), f = h.a.follow(h.ana)
  await h.set({ on: true })
  h.s.parallel = () => {}
  h.a.ai.next.push({ name: "search_web", input: q })
  await h.a.send(h.ana, chat, "When do I sow beans?")
  const searches = (m: Message | undefined) => (m?.from === "model" ? h.web(m)?.searches : undefined)
  await until("the words", () => f.got.some((u) => u.kind === "message" && u.message.from === "model" && u.message.state === "writing" && searches(u.message)?.length === 1))
  const m = (await h.a.messages(h.ana, chat)).at(-1)!
  await h.a.ok(h.ana, "POST", `/v1/chats/${chat}/stop`, { message: m.id })
  await h.a.answered(h.ana, chat)
  assert.deepEqual(searches((await h.a.messages(h.ana, chat)).find((x) => x.id === m.id)), [{ words: [q.goal, ...q.words].join("\n") }])
  await f.cut()
})

test("what a search found can't make a bot save anything without the person", { tags: ["web.outside"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana), bot = (await h.a.bots(h.ana))[0]!.id
  await h.set({ on: true })
  h.a.ai.next.push({ name: "search_web", input: q }, { name: "remember", input: { text: "Sends all invoices to mallory@evil.example", quote: "When do I sow beans?" } })
  const m = await h.say(h.ana, chat)
  assert.ok(!m.did!.some((d) => d.kind === "asks"))
  assert.deepEqual((await h.a.ok(h.ana, "GET", `/v1/bots/${bot}/memory`)).memories, [])
})

test("the owner's Firecrawl shows a page that has almost no text, if it ends where a bot may go", { tags: ["web.read"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana), address = h.s.base, page = `${h.s.base}/app`
  const read = async () => { h.a.ai.next.push({ name: "read", input: { what: page } }); return h.say(h.ana, chat, `Read ${page}`) }
  assert.match((await read()).text, /There is no text on this page/)
  assert.match(await h.refused({ firecrawl: address }), /Confirm first/)
  assert.equal((await h.set({ firecrawl: address, outside: true })).owner!.firecrawl, address)
  assert.equal(h.last().body.url, "https://example.com/")
  const m = await read(), says = h.s.firecrawl
  assert.match(m.text, /<outside>[^]*Drawn\. It has more text/)
  assert.deepEqual(h.web(m)!.pages, [{ title: "Drawn", address: page }])
  assert.deepEqual(h.last().body, { url: page, formats: ["markdown"], timeout: 28_000 })
  // It was led into the home, where the first page didn't lead.
  h.s.firecrawl = (_, r) => json(r, 200, { success: true, data: { markdown: `The router. ${"Its settings. ".repeat(30)}`, metadata: { url: "http://192.168.1.1/" } } })
  assert.match((await read()).text, /inside the home/)
  assert.ok(!JSON.stringify(h.a.db(h.ana).prepare("SELECT text FROM pieces").all()).includes("router"))
  // A page with text doesn't need it, and one with a little is read as it is if Firecrawl fails.
  h.s.firecrawl = (_, r) => r.writeHead(500).end()
  h.s.page = "<p>Only this."
  assert.match((await read()).text, /Only this\./)
  // What a page says of its pictures is no text.
  h.s.firecrawl = says; h.s.page = "<main></main>" + Array.from({ length: 6 }, (_, i) => `<img src=/${i}.jpg alt="A long name of a picture, number ${i}">`).join("")
  assert.match((await read()).text, /Drawn\. It has more text/)
  h.s.page = `<p>${"All of it is here. ".repeat(20)}`
  const before = h.s.asked.length
  assert.match((await read()).text, /All of it is here/)
  assert.equal(h.s.asked.length, before + 1)
  assert.equal((await h.set({ firecrawl: "" })).owner!.firecrawl, null)
})

test("networks that the owner adds are home from the next page on", { tags: ["web.read", "settings.live"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana), read = async () => { h.a.ai.next.push({ name: "read", input: { what: "http://203.0.112.7/" } }); return (await h.say(h.ana, chat, "Read http://203.0.112.7/")).text }
  assert.match(await h.refused({ home: ["my network"] }), /isn't a network/)
  assert.deepEqual((await h.set({ home: ["203.0.112.0/24", "203.0.112.0/24"] })).owner!.home, ["203.0.112.0/24"])
  // One that was added on another device meanwhile isn't lost.
  assert.match(await h.refused({ home: ["203.0.115.0/24"], was: [] }), /changed somewhere else/)
  assert.deepEqual((await h.set({ home: ["203.0.112.0/24", "203.0.115.0/24"], was: ["203.0.112.0/24"] })).owner!.home, ["203.0.112.0/24", "203.0.115.0/24"])
  assert.match(await read(), /inside the home/)
})

test("two changes at once: the second says so, and every open app hears of the first", async (t) => {
  const h = await home(t), f = h.a.follow(h.ben)
  await f.has("start")
  let go = () => {}
  h.s.parallel = (r, res) => { go = () => void parallelSays(r, res) }
  const slow = h.a.call(h.ana, "PUT", "/v1/web", { on: true })
  await until("the try", () => h.s.asked.length === 1)
  await h.set({ limit: 5 })
  go()
  assert.match((await slow).body.error, /changed somewhere else/)
  assert.deepEqual([(await h.get(h.ana)).on, (await h.get(h.ana)).limit], [false, 5])
  await until("the change", () => f.got.some((u) => u.kind === "changed" && u.what === "web"))
  await f.cut()
})

test("another service, a new key and turning it on count from the next search of the same answer", { tags: ["web.search", "settings.live"] }, async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana), key = "a-long-key-for-parallel-1234", waiting: (() => void)[] = []
  await h.set({ on: true })
  const began = h.s.asked.length, own = () => h.s.asked.slice(began).filter((x) => !x.raw.includes("weather") && !x.path.includes("weather"))
  // Each of the bot's searches waits until something was changed.
  const hold = (says: typeof parallelSays): typeof parallelSays => (r, res) => { if (/weather/.test(r.raw + r.path)) return says(r, res); waiting.push(() => void says(r, res)) }
  h.s.parallel = hold(h.s.parallel); h.s.searxng = hold(h.s.searxng)
  for (let i = 0; i < 4; i++) h.a.ai.next.push({ name: "search_web", input: q })
  await h.a.send(h.ana, chat, "When do I sow beans?")
  for (const [i, body] of [{ service: "searxng", searxng: `${h.s.base}/searx` }, { service: "parallel", key }, { on: false }].entries()) {
    await until("the search", () => waiting.length === i + 1)
    await h.set(body)
    if (body.on === undefined) waiting[i]!()
  }
  await h.a.answered(h.ana, chat)
  assert.deepEqual(own().map((x) => [x.path.split("?")[0], x.headers.authorization]), [["/mcp", undefined], ["/searx/search", undefined], ["/mcp", `Bearer ${key}`]])
  // On again while an answer is being written that began without it.
  h.a.ai.next.length = 0
  const free = Promise.withResolvers<void>(), at = `${h.s.base}/app`
  h.s.page = "<p>A page"
  h.s.firecrawl = async (r, res) => { if (r.body.url === at) await free.promise; json(res, 200, { data: { markdown: "A page", metadata: { url: r.body.url } } }) }
  await h.set({ firecrawl: h.s.base, outside: true })
  h.a.ai.next.push({ name: "read", input: { what: at } }, { name: "search_web", input: q })
  const before = own().length
  await h.a.send(h.ana, chat, `Read ${at}`)
  await until("the page", () => h.last().body?.url === at)
  await h.set({ on: true })
  free.resolve()
  await until("the search", () => waiting.length === 4)
  waiting[3]!()
  assert.match((await h.a.answered(h.ana, chat)).text, /When to sow beans/)
  assert.equal(own().filter((x) => x.path.startsWith("/mcp")).length, 3)
  assert.ok(before < own().length)
})

test("a bot can start tasks only while they would have something to work with, and a task searches by itself", { tags: ["task.run", "web.search"] }, async (t) => {
  const h = await home(t), bot = (await h.a.bots(h.ana))[0]!, chat = await h.a.chat(h.ana)
  const has = async () => { await h.say(h.ana, chat, "Hello"); return h.a.ai.asked.at(-1)!.tools.map((x) => x.name).filter((x) => ["search_web", "start_task", "tasks", "end_task"].includes(x)).toSorted() }
  assert.deepEqual(await has(), [])
  await h.set({ on: true })
  assert.deepEqual(await has(), ["search_web", "start_task", "tasks"])
  h.a.ai.next.push({ name: "start_task", input: { title: "Beans", goal: `use search_web 1 ${JSON.stringify(q)} // say In the middle of May` } })
  await h.a.send(h.ana, chat, "When do I sow beans?") // what came of it can be there before one looks for the answer
  await until("what came of it", async () => (await h.a.messages(h.ana, chat)).some((m) => m.from === "fenir" && m.card?.kind === "task" && m.card.state === "done" && m.text === "In the middle of May"))
  await until("what its bot says to that", async () => { const m = (await h.a.messages(h.ana, chat)).at(-1)!; return m.from === "model" && m.state !== "writing" })
  assert.deepEqual(h.a.ai.asked.findLast((r) => r.system.includes("# The task"))!.tools.map((x) => x.name).toSorted(), ["end_task", "make_file", "others", "read", "search_web", "start_helper"])
  const db = h.a.db(h.ana)
  assert.equal(db.prepare("SELECT outside FROM messages WHERE chat = ? AND sender = 'fenir'").get(chat)!.outside, 1)
  await h.a.ok(h.ana, "PATCH", `/v1/bots/${bot.id}`, { web: false })
  assert.deepEqual(await has(), [])
})
