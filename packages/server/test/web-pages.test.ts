// A bot reads pages: from a website that the test makes, through the real server.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { test, type TestContext } from "node:test"
import type { Did, Message } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { known } from "../src/web/addresses.ts"
import { app, type Device } from "./app.ts"
import { page, pdf } from "./made.ts"

type Page = string | http.RequestListener
async function home(t: TestContext, pages: Record<string, Page> = {}, o: Parameters<typeof app>[1] = {}) {
  const asked: string[] = []
  const site = http.createServer((req, res) => {
    asked.push(req.url!)
    const page = pages[req.url!]
    if (typeof page === "function") page(req, res)
    else res.writeHead(page === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8" }).end(page ?? "")
  })
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r))
  t.after(() => { site.closeAllConnections(); site.close() })
  const { port } = site.address() as AddressInfo, base = `http://127.0.0.1:${port}`
  const a = await app(t, { memory: true, openAt: { address: "127.0.0.1", port }, ...o }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern")
  const say = async (chat: string, text: string, d: Device = ana) => { await a.send(d, chat, text); return a.answered(d, chat) }
  /** What an answer to `text` gives that reads these one after the other. */
  const read = async (chat: string, text: string, ...inputs: object[]) => { for (const input of inputs) a.ai.next.push({ name: "read", input }); return say(chat, text) }
  return { a, ana, bot, say, read, asked, base, pages, open: () => a.chat(ana, bot.id), web: (m: Extract<Message, { from: "model" }>) => m.did?.find((d): d is Extract<Did, { kind: "web" }> => d.kind === "web") }
}

test("a bot reads a page that the person links to, goes on to where it leads, and the person sees which", { tags: ["web.read"] }, async (t) => {
  const h = await home(t, { "/": "<title>Garden</title><h1>Beans</h1><p>Sow them in <a href=/may>May</a>.", "/may": "<title>May</title><p>It is warm by then." }), chat = await h.open()
  const first = await h.read(chat, `What is on ${h.base}/ ?`, { what: `${h.base}/` }, { what: `${h.base}/may#warm` })
  assert.match(first.text, /<outside>[^]*"May"[^]*It is warm by then\./)
  assert.deepEqual(h.web(first), { kind: "web", searches: [], pages: [{ title: "Garden", address: `${h.base}/` }, { title: "May", address: `${h.base}/may` }] })
  assert.equal(first.did!.length, 1)
  assert.deepEqual(h.asked, ["/", "/may"])
  assert.equal(h.a.db(h.ana).prepare("SELECT outside FROM messages WHERE id = ?").get(first.id)!.outside, 2)
  // An address that the model made up, or added something to, is never asked for. Nor is any in another chat.
  for (const what of [`${h.base}/maj`, `${h.base}/may?q=ana`, `${h.base}/june`]) assert.match((await h.read(chat, "Go on", { what })).text, /only opened if the person wrote it/)
  assert.match((await h.read(await h.open(), "Go on", { what: `${h.base}/` })).text, /only opened if the person wrote it/)
  assert.equal(h.asked.length, 2)
})

test("the person sees which site is being read while it is, and no longer once it was, also if that failed", { tags: ["web.read"] }, async (t) => {
  const go: (() => void)[] = [], waits: Page = (_, r) => { go.push(() => r.writeHead(200, { "content-type": "text/html" }).end("<title>Garden</title><p>Beans.")) }
  const h = await home(t, { "/": waits, "/gone": (_, r) => { go.push(() => r.writeHead(404).end()) } }), chat = await h.open(), site = new URL(h.base).host
  h.a.ai.next.push({ name: "read", input: { what: `${h.base}/` } }, { name: "read", input: { what: `${h.base}/gone` } })
  const f = h.a.follow(h.ana, { state: await h.a.fresh(h.ana) }), now = () => { const m = f.state.messages[chat]?.at(-1); return m?.from === "model" ? h.web(m) : undefined }
  await f.has("start")
  await h.a.send(h.ana, chat, `Read ${h.base}/ and ${h.base}/gone`)
  await until("the first one", () => now()?.now !== undefined && go.length === 1)
  assert.deepEqual(now(), { kind: "web", searches: [], pages: [], now: { site } })
  go[0]!()
  await until("the second one", () => now()?.pages.length === 1 && now()?.now !== undefined && go.length === 2)
  go[1]!()
  const m = await h.a.answered(h.ana, chat), read = { kind: "web" as const, searches: [], pages: [{ title: "Garden", address: `${h.base}/` }] }
  assert.deepEqual(h.web(m), read)
  await until("the end", () => f.state.messages[chat]!.at(-1)!.text !== "")
  assert.ok(f.got.some((u) => u.kind === "message" && u.message.from === "model" && u.message.state === "writing" && u.message.did?.length === 1 && !("now" in u.message.did[0]!)), "nothing is waited for once the last one failed")
  assert.deepEqual(now(), read)
})

test("the same of one page again and again ends, since it comes from what was read", { tags: ["web.read"] }, async (t) => {
  const h = await home(t, { "/": "<p>Beans." }), chat = await h.open(), what = `${h.base}/`
  const m = await h.read(chat, `Read ${what}`, ...Array.from({ length: 6 }, () => ({ what })))
  assert.equal(m.state, "done")
  const ran = h.a.db(h.ana).prepare("SELECT count(*) AS n FROM step_counts WHERE message = ? AND failed = 0").get(m.id)!.n as number
  assert.equal(ran, 3)
  assert.equal(h.asked.length, 1)
})

test("a page is opened once in an answer, anew in a later one, and not at all by its code", { tags: ["web.read"] }, async (t) => {
  let n = 0
  const h = await home(t, { "/news": (_, r) => { r.setHeader("content-type", "text/html").end(`<h1>News ${++n}</h1><p>${"Something happened. ".repeat(800)}<p>A zebra came.`) } }), chat = await h.open(), what = `${h.base}/news`
  const first = await h.read(chat, `Read ${what}`, { what }, { what, words: "zebra" }, { what, piece: 2 })
  assert.equal(n, 1)
  assert.equal(h.web(first)!.pages.length, 1)
  const code = /f-[a-z0-9-]{8}/.exec(first.text)![0]
  assert.match((await h.read(chat, "And now?", { what: code })).text, /News 1/)
  assert.equal(n, 1)
  assert.match((await h.read(chat, "And now?", { what })).text, /News 2/)
  assert.equal(n, 2)
  h.pages["/news"] = (_, r) => { r.writeHead(500).end() }
  assert.match((await h.read(chat, "And now?", { what })).text, /^The site answered with the error 500\. What was there before is f-[a-z0-9-]{8}\.$/)
  assert.match((await h.read(chat, "And now?", { what: code })).text, /News 1/)
})

test("text, data and pages without a type are read, and anything else is refused with the reason", { tags: ["web.read"] }, async (t) => {
  const as = (type: string | undefined, body: string | Buffer): http.RequestListener => (_, r) => { if (type) r.setHeader("content-type", type); r.end(body) }
  const h = await home(t, {
    "/a.txt": as("text/plain; charset=iso-8859-1", Buffer.from("caf\xe9", "latin1")), "/b.json": as("application/json", '{"beans": 3}'), "/feed": as("application/rss+xml", "<rss>Beans</rss>"), "/none": as(undefined, " <p>Bare <b>page"), "/words": as(undefined, "1 < 2"),
    "/x.zip": as("application/zip", "PK"), "/broken.pdf": as("application/pdf", "%PDF-1.4"), "/zeros": as("text/plain", "a\0b"), "/empty": "<script>show()</script>",
  }), chat = await h.open(), all = Object.keys(h.pages).map((x) => h.base + x)
  await h.say(chat, all.join(" "))
  const got: Record<string, string> = {}
  for (const what of all) got[what.slice(h.base.length)] = (await h.read(chat, "Go on", { what })).text.replace(/^<outside>\n[^]*?\n\n|\n<\/outside>$/g, "")
  assert.deepEqual(got, {
    "/a.txt": "café", "/b.json": '{"beans": 3}', "/feed": "<rss>Beans</rss>", "/none": "Bare page", "/words": "1 < 2", "/x.zip": "What is at this address can't be read. It is of the type application/zip.", "/broken.pdf": "This PDF is damaged and can't be read.",
    "/zeros": "What is at this address isn't text.", "/empty": "There is no text on this page. Some pages show theirs only in a browser.",
  })
})

test("a PDF is read with its pages, also a large one and one that nobody says is a PDF", { tags: ["web.read", "file.read"] }, async (t) => {
  const pages = Array.from({ length: 40 }, (_, i) => page(`Chapter ${i + 1}`, "The lantern stood near the river.", ...(i === 29 ? ["The key is under the blue tile."] : []), ...Array<string>(6).fill("A window, a copper pot and a basket.")))
  const h = await home(t, { "/book.pdf": (_, r) => r.setHeader("content-type", "application/pdf").end(pdf(pages, { fill: 6 * 2 ** 20 })), "/book": (_, r) => r.end(pdf(pages, { fill: 6 * 2 ** 20 })), "/bits": (_, r) => { const all = pdf(pages, { fill: 6 * 2 ** 20 }); r.write(all.subarray(0, 2)); setTimeout(() => r.end(all.subarray(2)), 50) } }), chat = await h.open()
  for (const what of ["/book.pdf", "/book", "/bits"].map((x) => h.base + x)) {
    const said = await h.read(chat, `Where is the key in ${what} ?`, { what, words: "blue tile" })
    assert.match(said.text, /page 30\]\nChapter 30\n[^]*under the blue tile/)
    assert.deepEqual(h.web(said)!.pages.map((p) => p.address), [what])
  }
})

test("an answer opens as many addresses as it needs, also if some fail", { tags: ["web.read"] }, async (t) => {
  const h = await home(t), chat = await h.open(), all = Array.from({ length: 12 }, (_, i) => ({ what: `${h.base}/${i}` }))
  await h.say(chat, all.map((x) => x.what).join(" "))
  for (let i = 0; i < 12; i++) if (i !== 1 && i !== 4) h.pages[`/${i}`] = `<p>Page ${i} is here.`
  h.a.ai.next.push(...all.map((input) => ({ name: "read", input })))
  const said = await h.say(chat, "Go on")
  assert.deepEqual([h.asked.length, h.web(said)!.pages.length, said.state], [12, 10, "done"])
})

test("nothing at home is opened, and Fenir's own names aren't either", { tags: ["web.read"] }, async (t) => {
  const h = await home(t, {}, { openAt: undefined as never }), chat = await h.open(), { port } = new URL(h.a.base)
  await fetch(`${h.a.base}/v1/bots`, { headers: { authorization: `Bearer ${h.ana.secret}` } })
  const get = (host: string, d: Device) => new Promise((r) => http.get({ port, path: "/v1/bots", headers: { host, authorization: `Bearer ${d.secret}` } }, (res) => { res.resume(); res.on("end", r) }))
  await get("fenir.example.com", h.ana)
  await get("wikipedia.org", h.a.person("Ben"))
  assert.equal(h.a.server.setting("own-names", () => "none"), '["fenir.example.com"]')
  const say = async (what: string) => (await h.read(chat, `Read ${what}`, { what })).text
  assert.match(await say(`${h.base}/`), /inside the home/)
  assert.match(await say("http://127.0.0.1/"), /inside the home/)
  assert.match(await say("http://localhost/"), /inside the home/)
  assert.match(await say("https://fenir.example.com/v1/bots"), /Fenir's own address/)
  await h.a.stop()
  await h.a.start()
  assert.match(await say("https://fenir.example.com/v1/bots"), /Fenir's own address/)
  assert.equal(h.asked.length, 0)
})

test("Stop ends an opening, and it isn't opened again after a restart", { tags: ["web.read", "chat.reply"] }, async (t) => {
  const began = Promise.withResolvers<void>(), closed = Promise.withResolvers<void>()
  const h = await home(t, { "/slow": (_, r) => { r.on("close", () => closed.resolve()); began.resolve() } }), chat = await h.open()
  h.a.ai.next.push({ name: "read", input: { what: `${h.base}/slow` } })
  await h.a.send(h.ana, chat, `Read ${h.base}/slow`)
  await began.promise
  await h.a.ok(h.ana, "POST", `/v1/chats/${chat}/stop`, { message: (await h.a.messages(h.ana, chat)).at(-1)!.id })
  await closed.promise
  await h.a.stop()
  await h.a.start()
  assert.equal((await h.a.answered(h.ana, chat)).state, "stopped")
  assert.equal(h.asked.length, 1)
})

test("a forget takes the pages about it from what the person sees, and from everything kept", { tags: ["web.read"] }, async (t) => {
  const h = await home(t, { "/walnut-allergy": "<title>Walnut allergy</title><p>A walnut allergy can be dangerous.", "/beans": "<title>Beans</title><p>Sow them in May." }), chat = await h.open()
  const m = await h.read(chat, `Read ${h.base}/walnut-allergy and ${h.base}/beans`, { what: `${h.base}/walnut-allergy` }, { what: `${h.base}/beans` })
  assert.equal(h.web(m)!.pages.length, 2)
  const { memory } = await h.a.ok(h.ana, "POST", `/v1/bots/${h.bot.id}/memory`, { id: crypto.randomUUID(), text: "Has a walnut allergy" })
  await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.bot.id}/memory/${memory.id}`)
  const now = (await h.a.messages(h.ana, chat)).at(-1) as typeof m
  assert.deepEqual(h.web(now)?.pages, [{ title: "Beans", address: `${h.base}/beans` }])
  assert.ok(now.n > m.n)
  assert.match((await h.read(chat, "Go on", { what: `${h.base}/walnut-allergy` })).text, /only opened if the person wrote it/)
  assert.equal(h.asked.length, 2)
})

test("a task reads what the person linked to in the chat it came from, as much as it needs, and nothing that nobody gave it", { tags: ["web.read", "task.run"] }, async (t) => {
  const h = await home(t, Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`/${i + 1}`, `<p>Page ${i + 1} is here.`]))), chat = await h.open(), elsewhere = await h.open()
  const start = async (from: string, goal: string) => {
    const { id } = (await h.a.ok(h.ana, "POST", "/v1/tasks", { id: randomUUID(), from, goal })).chat as { id: string }
    await until("its end", async () => (await h.a.ok(h.ana, "GET", `/v1/chats/${id}`)).chat.task.ended !== null)
    return { id, answers: (await h.a.messages(h.ana, id)).filter((m) => m.from === "model") }
  }
  /** For the stand-in, whose own signs are slashes. */
  const what = (path: string) => `{"what":"${(h.base + path).replaceAll("/", "\\u002f")}"}`
  await h.say(chat, Array.from({ length: 12 }, (_, i) => `${h.base}/${i + 1}`).join(" "))
  const all = await start(chat, `use read 12 ${what("/%n")} // say Read them`)
  assert.deepEqual(h.asked, Array.from({ length: 12 }, (_, i) => `/${i + 1}`))
  assert.deepEqual(all.answers.flatMap((m) => h.web(m)?.pages.length ?? []), [12])
  assert.match((await start(elsewhere, `use read 1 ${what("/1")}`)).answers.at(-1)!.text, /only opened if the person wrote it/)
  assert.equal(h.asked.length, 12)
  // What the person gives it to do is as much their word as what they write in a chat.
  const own = await start(elsewhere, `say I know ${h.base}/2`)
  assert.equal(known(h.a.db(h.ana), own.id, `${h.base}/2`), `${h.base}/2`)
  assert.equal(known(h.a.db(h.ana), elsewhere, `${h.base}/2`), undefined)
})

test("a task that begins after another opens what that one found, and one that has nothing from it can't", { tags: ["web.read", "task.together"] }, async (t) => {
  const h = await home(t, { "/first": '<p>It goes on <a href="/deep">here</a>.', "/deep": "<p>The well is dry." }, { tools: [{ name: "dig", description: "Digs.", input: { type: "object" }, work: true, run: async () => ({ text: "" }) }] }), chat = await h.open()
  const reads = (path: string) => `use read 1 {"what":"${(h.base + path).replaceAll("/", "\\u002f")}"}`
  h.a.ai.next.push(
    { name: "start_task", input: { title: "Find it", goal: `${reads("/first")} // say Found it`, then: "Say it" } },
    { name: "start_task", input: { title: "Pass it on", goal: "say It is on the next page", then: "Say it", after: ["Find it"] } },
    { name: "start_task", input: { title: "Read on", goal: reads("/deep"), then: "Say it", after: ["Pass it on"] } },
  )
  await h.a.send(h.ana, chat, `Read ${h.base}/first`)
  const ended = async (title: string) => (await h.a.messages(h.ana, chat)).find((m) => m.from === "fenir" && m.card?.kind === "task" && m.card.title === title)?.text
  await until("the bot, which was told of all", async () => (await h.a.messages(h.ana, chat)).slice(-2).map((m) => (m.from === "fenir" ? m.card?.kind : m.from === "model" && m.state)).join() === "then,done")
  assert.match((await ended("Read on"))!, /The well is dry/)
  h.a.ai.next.push({ name: "start_task", input: { title: "Alone", goal: reads("/deep") } })
  await h.a.send(h.ana, chat, "And now by itself")
  await until("the one alone", async () => (await ended("Alone")) !== undefined)
  assert.match((await ended("Alone"))!, /only opened if the person wrote it/)
  assert.deepEqual(h.asked, ["/first", "/deep"])
})

test("a task opens what another one told it of", { tags: ["web.read", "task.tell"] }, async (t) => {
  let go!: () => void
  const wait = new Promise<void>((r) => { go = r }), h = await home(t, { "/first": '<p>It goes on <a href="/deep">here</a>.', "/deep": "<p>The well is dry." }, { tools: [{ name: "dig", description: "Digs.", input: { type: "object" }, work: true, run: async () => { await wait; return { text: "Dug" } } }] }), chat = await h.open()
  h.a.ai.plans.set("One", [{ name: "read", input: { what: `${h.base}/first` } }, { name: "others", input: { to: ["all"], say: "The rest is on the next page", shows: `${h.base}/deep` } }, "say Told"])
  h.a.ai.plans.set("Two", [{ name: "dig", input: {} }, { name: "read", input: { what: `${h.base}/deep` } }, "say Read"])
  const all = Promise.withResolvers<void>()
  h.a.ai.held.until = all.promise // so that each finds the other there
  for (const title of ["One", "Two"]) h.a.ai.next.push({ name: "start_task", input: { title, goal: `follow ${title}`, then: "Say it" } })
  await h.a.send(h.ana, chat, `Read ${h.base}/first`)
  const ended = async (title: string) => (await h.a.messages(h.ana, chat)).some((m) => m.from === "fenir" && m.card?.kind === "task" && m.card.title === title && m.card.state === "done")
  await until("both", async () => (await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks.length === 2)
  all.resolve()
  await until("the first", () => ended("One"))
  go()
  await until("the second", () => ended("Two"))
  assert.deepEqual(h.asked, ["/first", "/deep"])
})

test("a task reads by its code what another one names, and nobody can name what they can't read", { tags: ["web.read", "task.tell"] }, async (t) => {
  const gates = new Map<string, () => void>(), dig = (text: string) => ({ name: "dig", input: { text } }), go = async (text: string) => { await until(text, () => gates.has(text)); gates.get(text)!() }
  const h = await home(t, { "/first": "<p>The well is dry.", "/other": "<p>Something else." }, { tools: [{ name: "dig", description: "Digs.", input: { type: "object" }, work: true, run: async (_, __, { text }) => { await new Promise<void>((r) => gates.set(String(text), r)); return { text: "Dug" } } }] }), chat = await h.open(), db = h.a.db(h.ana)
  const codeOf = (path: string) => `f-${(db.prepare("SELECT id FROM long WHERE address = ?").get(h.base + path)!.id as string).slice(0, 8)}`
  // A file of another bot, and one of another person.
  const file = (d: Device, bot: string) => { const id = randomUUID(); h.a.db(d).prepare("INSERT INTO files (id, disk, name, type, size, has, last, created, state) VALUES (?1, ?1, 'a.txt', 'text/plain', 1, 1, 1, 1, 'ready')").run({ 1: id }); h.a.db(d).prepare("INSERT INTO long (id, kind, bot, file, name, created, whole) VALUES (?1, 'file', ?2, ?1, 'a.txt', 1, 1)").run({ 1: id, 2: bot }); return `f-${id.slice(0, 8)}` }
  const ben = h.a.person("Ben", "member"), theirs = [file(h.ana, h.a.bot(h.ana, "Moss").id), file(ben, h.a.bot(ben, "Reed").id)]
  await h.read(await h.open(), `Read ${h.base}/other`, { what: `${h.base}/other` })
  const tell = (code: string) => ({ name: "others", input: { to: ["all"], say: "The well is dry", shows: `${code}, piece 1` } }), none = [...theirs, codeOf("/other"), "f-00000000"]
  const one: Parameters<typeof h.a.ai.plans.set>[1] = [{ name: "read", input: { what: `${h.base}/first` } }, dig("one"), ...none.map(tell)], two: typeof one = [dig("two")]
  h.a.ai.plans.set("One", one)
  h.a.ai.plans.set("Two", two)
  const all = Promise.withResolvers<void>()
  h.a.ai.held.until = all.promise
  for (const title of ["One", "Two"]) h.a.ai.next.push({ name: "start_task", input: { title, goal: `follow ${title}`, then: "Say it" } })
  await h.a.send(h.ana, chat, `Read ${h.base}/first`)
  await until("both", async () => (await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks.length === 2)
  all.resolve()
  await until("the page", () => gates.has("one"))
  one.push(tell(codeOf("/first")), "say Told")
  two.push({ name: "read", input: { what: codeOf("/first") } }, { name: "read", input: { what: codeOf("/other") } }, "say Read")
  await go("one")
  const results = (title: string, name: string) => db.prepare("SELECT p.result, p.failed FROM parts p JOIN messages m ON m.id = p.message JOIN chats c ON c.id = m.chat WHERE c.title = ? AND p.name = ? AND p.result IS NOT NULL ORDER BY m.created, p.nr").all(title, name) as { result: string; failed: number }[]
  await until("what it told", () => results("One", "others").length === 5)
  assert.deepEqual(results("One", "others").map((r) => r.result.split("\n")[0]), [...none.map((code) => `There is nothing here with the code ${code}.`), 'Told "Two".'])
  await go("two")
  await until("what it read", () => results("Two", "read").length === 2)
  const [page, other] = results("Two", "read")
  assert.match(page!.result, /The well is dry/)
  assert.deepEqual([other!.failed, /There is nothing here/.test(other!.result)], [1, true])
  assert.equal(db.prepare("SELECT count(*) AS n FROM messages WHERE card ->> 'kind' = 'finding'").get()!.n, 1)
  assert.deepEqual(h.asked, ["/other", "/first"])
})
