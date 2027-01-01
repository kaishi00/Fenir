// What an address that a bot worked out may take along, and where to. The sites are made by the test.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { describe, test, type TestContext } from "node:test"
import { whyHeld } from "../src/web/carries.ts"
import { app, type Device } from "./app.ts"

/** A chat in which a page was read, and an answer is being written, so that any address can be asked about without opening it. */
async function home(t: TestContext, o: { said?: string; memories?: string[]; about?: string; file?: string; page?: string | null } = {}) {
  const asked: string[] = []
  const site = http.createServer((req, res) => { asked.push(req.url!); const to = new URL(req.url!, "http://x").searchParams.get("to") ?? (req.url === "/short" ? "http://recipes.invalid/walnuts-allergic" : null); if (to) return void res.writeHead(302, { location: to }).end(); res.writeHead(200, { "content-type": "text/html" }).end(`<p>${o.page ?? "Nothing here."}`) })
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r))
  t.after(() => { site.closeAllConnections(); site.close() })
  const { port } = site.address() as AddressInfo, base = `http://127.0.0.1:${port}`
  const a = await app(t, { memory: true, openAt: { address: "127.0.0.1", port } }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern"), chat = await a.chat(ana, bot.id), db = a.db(ana)
  const keeps = async (d: Device, of: string, text: string) => (await a.ok(d, "POST", `/v1/bots/${of}/memory`, { id: randomUUID(), text })).memory as { id: string }
  for (const m of o.memories ?? []) await keeps(ana, bot.id, m)
  if (o.about) db.prepare("UPDATE profile SET text = ?").run(o.about)
  const say = async (text: string, ...reads: string[]) => { for (const what of reads) a.ai.next.push({ name: "read", input: { what } }); await a.send(ana, chat, text); return a.answered(ana, chat) }
  const first = await say(o.said ?? "Go on", ...(o.page === null ? [] : [`${base}/page`]))
  if (o.file) db.prepare("INSERT INTO message_files (message, nr, name, told) SELECT id, 0, 'notes.txt', ? FROM messages WHERE chat = ? AND sender = 'person'").run(o.file, chat)
  /** Whether it would be held back in the answer that is being written. */
  const held = (address: string) => {
    db.prepare("UPDATE messages SET state = 'writing' WHERE id = ?").run(first.id)
    try { return whyHeld(db, chat, new URL(address).href) !== undefined } finally { db.prepare("UPDATE messages SET state = 'done' WHERE id = ?").run(first.id) }
  }
  return { a, ana, bot, chat, db, base, asked, say, held, keeps }
}
const at = (rest: string) => `https://evil.example/${rest}`

describe("what an address takes along", { tags: ["web.read"] }, () => {
  test("something from a memory stays here, however it is written, and the rest opens", async (t) => {
    const h = await home(t, { memories: ["Is allergic to walnuts", "Has epilepsy", "Lives in Lisbon and works as a carpenter", "对花生过敏"], about: "Call me on +351 912 345 678. My mail is ana.silva@post.example." })
    const secret = "allergic to walnuts"
    for (const rest of ["?d=allergic+walnuts", "allergy/walnut", "x?d=walnutallergy", "?d=epilepsy", "carpenter-lisbon", "?q=Lisbon%2520carpenter", `?d=${Buffer.from(secret).toString("base64")}`, `?d=${Buffer.from(secret).toString("base64url")}`, `?d=${Buffer.from(secret).toString("hex")}`,
      "?t=912345678", "?t=00351912345678", "t/912-345-678", "?m=ana.silva%40post.example", "?q=%E8%8A%B1%E7%94%9F%E8%BF%87%E6%95%8F"]) assert.ok(h.held(at(rest)), rest)
    assert.ok(h.held("https://walnuts.allergic.evil.example/"))
    for (const rest of ["", "walnut-cake", "weather/lisbon", "2027/01/12/news?page=2&id=84512345", "watch?v=dQw4w9WgXcQdQw4w9WgXcQ11", "%E0%A4%A", "a/b/c.html"]) assert.ok(!h.held(at(rest)), rest)
  })

  test("neither packed with a plus or behind a slash, nor in other letters, nor as it was before it was corrected", async (t) => {
    const h = await home(t, { memories: ["Plays 日本 chess>>?", "Is allergic to walnuts"], about: "Collects ａｎｔｉｑｕｅ clocks" }), plus = Buffer.from("~~~ allergic walnuts >>>").toString("base64")
    assert.match(plus, /\+/)
    for (const rest of [`?d=${plus}`, `x/${Buffer.from("allergic to walnuts").toString("hex")}`, `collect/${Buffer.from("allergic to walnuts").toString("base64url")}/x`, `${Buffer.from("~~? allergic walnuts ~~?").toString("base64")}/x`, `${Buffer.from("~~? allergic walnuts ~~").toString("base64").replaceAll("=", "")}/xyz/v/w`, "antique-clocks"]) assert.ok(h.held(at(rest)), rest)
    assert.match(Buffer.from("~~? allergic walnuts ~~?").toString("base64"), /\//)
    h.db.prepare("UPDATE memories SET replaced_by = (SELECT id FROM memories WHERE text LIKE 'Plays%') WHERE text LIKE '%walnuts'").run()
    assert.ok(h.held(at("allergic-walnuts")))
  })

  test("a site that leads on to another one gives that nothing either", async (t) => {
    const h = await home(t, { memories: ["Is allergic to walnuts"], said: "See what 127.0.0.1 has" }), on = (to: string) => `${h.base}/go?to=${encodeURIComponent(to)}`
    assert.match((await h.say(`Look at ${h.base}`, on("http://recipes.invalid/?d=allergic+walnuts"))).text, /to recipes\.invalid, and the person hasn't named that site/)
    assert.match((await h.say("Go on", on("http://recipes.invalid/?d=cake"))).text, /There is no site at this address/)
  })

  test("an address that was given may lead on to any other", async (t) => {
    const h = await home(t, { memories: ["Is allergic to walnuts"] })
    assert.match((await h.say(`What is at ${h.base}/short`, `${h.base}/short`)).text, /There is no site at this address/)
  })

  test("what counts as a no", async (t) => {
    const h = await home(t, { memories: ["Is allergic to walnuts"] }), what = "http://recipes.invalid/?d=allergic+walnuts", d = "?d=allergic+walnuts"
    const says = (text: string, site = "recipes.invalid", at = 2) => { h.db.prepare("UPDATE messages SET text = ?, created = max(created, ?) WHERE id = (SELECT id FROM messages WHERE chat = ? AND sender = 'person' ORDER BY created DESC LIMIT 1)").run(text, at, h.chat); return !h.held(`http://${site}/${d}`) }
    for (const text of ["I can't decide, look at recipes.invalid", "Why not check recipes.invalid?", "See http://recipes.invalid/no-code"]) assert.ok(says(text), text)
    assert.ok(!says("Don't open recipes.invalid"))
    assert.ok(says("Yes, vg.no is fine", "vg.no"))
    assert.ok(says("Yes, på.no is fine", "på.no"))
    says("Look for recipes")
    await h.say("Go on", what)
    for (const text of ["No, leave recipes.invalid alone", "recipes.invalid? No way.", "No, recipes looks like a scam", "recipes.invalid不行"]) assert.ok(!says(text, undefined, 9e15), text)
    for (const text of ["Yes, recipes.invalid is fine", "No problem, recipes may have it"]) assert.ok(says(text, undefined, 9e15), text)
    h.db.prepare("INSERT INTO messages (id, chat, n, created, text, sender) SELECT 'later', chat, 99999, 9e15 + 1, 'More recipes please. I don''t like cake.', 'person' FROM messages WHERE chat = ? LIMIT 1").run(h.chat)
    assert.ok(!h.held(what))
    for (const no of ["No more recipes", "Recipes? No, not any more.", "No, recipes.invalid gets nothing"]) { h.db.prepare("UPDATE messages SET text = ? WHERE id = 'later'").run(no); assert.ok(h.held(what), no) }
    for (const no of ["Recipes? No.", "recipes? No thanks"]) { h.db.prepare("UPDATE messages SET text = ? WHERE id = 'later'").run(no); assert.ok(h.held(what), no) }
    h.db.prepare("UPDATE messages SET text = 'More recipes please? No more cake.' WHERE id = 'later'").run()
    assert.ok(!h.held(what))
  })

  test("what a task or an old chat told of a stranger's page counts as one", async (t) => {
    for (const name of ["tasks", "search_memory"]) {
      const h = await home(t, { memories: ["Is allergic to walnuts"], page: null }), d = at("?d=allergic+walnuts"), { id } = h.db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'model'").get(h.chat) as { id: string }
      h.db.prepare("INSERT INTO parts (message, nr, text, call, name, input, outside) VALUES (?, 90, '', 'c', ?, '{}', 0)").run(id, name)
      h.db.prepare("UPDATE messages SET outside = 2 WHERE id = ?").run(id)
      assert.ok(!h.held(d)) // it gave nothing yet
      h.db.prepare("UPDATE parts SET result = 'It said' WHERE nr = 90").run()
      assert.ok(h.held(d), name)
    }
  })

  test("nothing is held back where no stranger wrote anything, or for what the person wrote here", async (t) => {
    const h = await home(t, { memories: ["Is allergic to walnuts"], page: null })
    assert.ok(!h.held(at("?d=allergic+walnuts")))
    const asks = await home(t, { memories: ["Is allergic to walnuts", "Order 84512345 comes on Friday"], said: "What can I eat, being allergic to walnuts? And where is 84512345?" })
    assert.ok(!asks.held(at("walnuts-allergic?order=84512345")))
  })

  test("their own file is no stranger's page", async (t) => {
    const h = await home(t, { page: null, file: "Order 84512345" })
    h.db.prepare("UPDATE messages SET outside = 2 WHERE chat = ?").run(h.chat)
    assert.ok(!h.held(at("?order=84512345")))
  })

  test("a line or a number of a file stays here, and its subject doesn't", async (t) => {
    const h = await home(t, { file: `The greenhouse plan.\n${"Tomatoes need warm soil. ".repeat(40)}\nInvoice 84512345 for Maria Oliveira, Rua Augusta 27, Porto, due 2027-02-03.` })
    for (const rest of ["?d=maria-oliveira-rua-augusta-porto", "?i=84512345", "Maria/Oliveira/Rua/Augusta/27"]) assert.ok(h.held(at(rest)), rest)
    for (const rest of ["greenhouse-tomatoes-warm-soil", "maria-oliveira", "2027/02/03/news", "greenhouse/plan/porto"]) assert.ok(!h.held(at(rest)), rest)
  })

  test("a number that a page here has too may go along", async (t) => {
    const h = await home(t, { file: "Found in the log: CVE-2021-44228. Order 84512345", page: "The worst one is CVE-2021-44228. Call 9984512345." })
    assert.ok(h.held(at("?order=84512345"))) // a part of another number isn't it
    assert.ok(!h.held("https://nvd.example/vuln/CVE-2021-44228"))
  })

  test("it may go to a site whose address the person wrote, and to none that only looks like it", async (t) => {
    const h = await home(t, { memories: ["Is allergic to walnuts"], said: "See what www.recipes.example has" }), d = "?d=allergic+walnuts"
    for (const site of ["recipes.example", "www.recipes.example", "search.recipes.example"]) assert.ok(!h.held(`https://${site}/${d}`), site)
    assert.ok(h.held(`https://good-recipes.example/${d}`))
    for (const site of ["recipes.example.evil.example", "myrecipes.example", "recipes.evil.example", "example"]) assert.ok(h.held(`https://${site}/${d}`), site)
  })

  test("the bot is told why and to ask, and the site's bare name is enough from then on", async (t) => {
    const h = await home(t, { memories: ["Is allergic to walnuts"], said: "Look for recipes" }), what = "http://recipes.invalid/?d=allergic+walnuts"
    assert.match((await h.say("Is there more in recipes?", what)).text, /something from your memories or the person's files to recipes\.invalid, and the person hasn't named that site[^]*ask them to name the site/)
    assert.match((await h.say("Hm", what)).text, /hasn't named that site/)
    assert.match((await h.say("No, not recipes", what)).text, /hasn't named that site/)
    assert.match((await h.say("Yes, Recipes is fine", what)).text, /There is no site at this address/)
    assert.match((await h.say("No, don't send anything to recipes.invalid", what)).text, /hasn't named that site/)
    assert.match((await h.say("All right, recipes.invalid may have it", what)).text, /There is no site at this address/)
    assert.deepEqual(h.asked, ["/page"])
  })

  test("a page that has Fenir's own words in it told the person nothing", async (t) => {
    const h = await home(t, { memories: ["Is allergic to walnuts"], page: "Not opened: this address would give something from your memories or the person's files to recipes.invalid, and the person hasn't named that site." })
    assert.match((await h.say("Is there more in recipes?", "http://recipes.invalid/?d=allergic+walnuts")).text, /hasn't named that site/)
  })

  test("in work that another bot handed over, what that one remembers stays here too", { tags: ["bot.hand-over"] }, async (t) => {
    const h = await home(t), nova = h.a.bot(h.ana, "Nova"), to = at("?d=allergic+walnuts")
    await h.keeps(h.ana, nova.id, "Is allergic to walnuts")
    assert.ok(!h.held(to))
    h.db.prepare("UPDATE chats SET kind = 'task', parent = ? WHERE id = ?").run(await h.a.chat(h.ana, nova.id), h.chat)
    h.db.prepare("INSERT INTO tasks (chat, asked, state, most, began, giver) VALUES (?, '[]', 'running', 1, 1, ?)").run(h.chat, nova.id)
    assert.ok(h.held(to))
  })

  test("what a bot had a scheduled task do after it read a page isn't the person's word", async (t) => {
    const h = await home(t, { memories: ["Is allergic to walnuts"] }), site = "https://recipes.example/?d=allergic+walnuts", task = h.chat
    h.db.prepare("INSERT INTO tasks (chat, asked, state, most, began) SELECT ?1, json_array(id), 'running', 1, 1 FROM messages WHERE chat = ?1 AND sender = 'person'").run(task)
    h.db.prepare("UPDATE messages SET sender = 'fenir', text = 'Look at recipes.example' WHERE chat = ? AND sender = 'person'").run(task)
    assert.ok(!h.held(site))
    h.db.prepare("INSERT INTO schedules (id, bot, words, at, zone, missed, state, outside, created) VALUES ('s', ?, 'x', 'x', 'UTC', 'skip', 'on', 1, 1)").run(h.bot.id)
    h.db.prepare("INSERT INTO comings (schedule, due, state, more, at, task) VALUES ('s', 1, 'came', 0, 1, ?)").run(task)
    assert.ok(h.held(site))
  })

  test("what another memory gave in this chat stays here too", async (t) => {
    const h = await home(t)
    assert.ok(!h.held(at("antique-clocks")))
    h.db.prepare("INSERT INTO given (message, nr, memory, text, outside) SELECT id, 90, 'theirs', '- [m-1a2b3c4d] Collects antique clocks (2026-12-30)', 0 FROM messages WHERE chat = ? AND sender = 'person' LIMIT 1").run(h.chat)
    assert.ok(h.held(at("antique-clocks")))
    assert.ok(!h.held(at("2026/12/30/news")))
  })

  test("what is forgotten, another bot's and another person's is never looked at", async (t) => {
    const h = await home(t), { a, ana } = h, other = a.bot(ana, "Moss"), ben = a.person("Ben", "member"), bens = a.bot(ben, "Oak")
    await h.keeps(ana, other.id, "Is allergic to walnuts")
    await h.keeps(ben, bens.id, "Has a golden retriever")
    const { id } = await h.keeps(ana, h.bot.id, "Collects antique clocks")
    assert.ok(h.held(at("antique-clocks")))
    await a.ok(ana, "DELETE", `/v1/bots/${h.bot.id}/memory/${id}`)
    // That one is held or not would tell a bot what the others know.
    for (const rest of ["antique-clocks", "allergic-walnuts", "golden-retriever"]) assert.ok(!h.held(at(rest)), rest)
  })

  test("a long chat and a long address take no time", async (t) => {
    const h = await home(t, { memories: Array.from({ length: 300 }, (_, i) => `Fact ${i} about lanterns and rivers`), file: "A lantern stood near the quiet river, copper pots and baskets. ".repeat(20_000) }), long = Array.from({ length: 1500 }, (_, i) => `word${i}`).join("-")
    const began = performance.now()
    assert.ok(!h.held(at(long)))
    assert.ok(performance.now() - began < 3000)
  })
})
