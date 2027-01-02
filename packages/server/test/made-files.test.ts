// Files that a bot makes: that they open and hold what it wrote, that nothing
// in them runs, their versions, and that they go where the person deletes them.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { saidIn } from "@fenir/engine"
import { parseFile, parseFiles, parseMadeText, type Did, type KeptFile, type Message } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { build } from "../src/made/build.ts"
import { showsTable } from "../src/made/excel.ts"
import { markdown } from "../src/made/markdown.ts"
import { a4, letter } from "../src/made/office.ts"
import { buildAside } from "../src/made/run.ts"
import { entriesIn } from "../src/zip.ts"
import { app, type Device } from "./app.ts"

type Made = Extract<Did, { kind: "made" }>
type Input = { name: string; content: string; replaces?: string }
async function home(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const a = await app(t, { memory: true, ...o }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern")
  /** What the tool said, with what the person sees of it. */
  async function make(chat: string, input: Input, d: Device = ana): Promise<{ text: string; made: Made[]; message: string }> {
    a.ai.next.push({ name: "make_file", input: input as never })
    await a.send(d, chat, "Make it")
    const m = await a.answered(d, chat) as Extract<Message, { from: "model" }>
    return { text: m.text, made: (m.did ?? []).filter((x) => x.kind === "made"), message: m.id }
  }
  const bytes = async (id: string, d: Device = ana) => { const r = await fetch(`${a.base}/v1/files/${id}/content`, { headers: { authorization: `Bearer ${d.secret}` } }); assert.equal(r.status, 200); return Buffer.from(await r.arrayBuffer()) }
  const get = async (id: string, d: Device = ana): Promise<KeptFile> => parseFile((await a.ok(d, "GET", `/v1/files/${id}`)).file)
  const list = async (d: Device = ana) => parseFiles(await a.ok(d, "GET", "/v1/files"))
  /** Adds a file as a person does, and gives what a bot reads of it. */
  async function readBack(name: string, data: Buffer): Promise<string> {
    const id = randomUUID()
    await a.ok(ana, "POST", "/v1/files", { id, name, size: data.length })
    const r = await fetch(`${a.base}/v1/files/${id}/bytes?at=0`, { method: "PUT", headers: { connection: "close", authorization: `Bearer ${ana.secret}` }, body: new Uint8Array(data) })
    assert.equal(r.status, 200)
    await until("the file", async () => ["ready", "failed"].includes((await get(id)).state))
    const f = await get(id)
    assert.equal(f.state, "ready", f.problem)
    return fs.readFileSync(path.join(a.dir, "spaces", ana.space, "files", `${a.db(ana).prepare("SELECT disk FROM files WHERE id = ?").get(id)!.disk}.text`), "utf8").split("\n").slice(1).filter(Boolean).map((l) => JSON.parse(l).text).join("")
  }
  return { a, ana, bot, make, bytes, get, list, readBack, chat: (d: Device = ana, b = bot.id) => a.chat(d, b), onDisk: (d: Device = ana) => { try { return fs.readdirSync(path.join(a.dir, "spaces", d.space, "files")) } catch { return [] } } }
}
const text = `# Haushalt für İstanbul

Größe, Öl, ığüşöç und **東京に行きます**.

- Äpfel
- [x] fertig

| Stadt | Preis |
|---|---:|
| Köln | 5 € |
| 京都 | 700 円 |

See [the site](https://example.com/a?b=1&c=2).`
const parts = (zip: Buffer) => Object.fromEntries(entriesIn(zip, 100).map((e) => [e.path, e.read().toString()]))
const made = async (name: string, content: string) => build({ name, content, paper: a4 })

describe("what a bot makes", { tags: ["file.make"] }, () => {
  test("a Word file, an Excel file and a PDF hold what it wrote, in several languages", async (t) => {
    const h = await home(t), chat = await h.chat()
    for (const name of ["Plan.docx", "Plan.pdf"]) {
      const m = await h.make(chat, { name, content: text })
      assert.match(m.text, new RegExp(`^Made: f-[0-9a-f]{8}, "${name}"\\. The person sees it`))
      const [{ file, name: called, size }] = m.made as [Made], data = await h.bytes(file), back = await h.readBack(name, data)
      assert.deepEqual([called, size], [name, data.length])
      for (const words of ["Haushalt für İstanbul", "Größe, Öl, ığüşöç und", "東京に行きます", "Äpfel", "fertig", "Köln", "京都", "700 円", "the site"]) assert.ok(back.includes(words), `${name}: ${words}\n${back}`)
      // The bot reads its own words of it, not what came out of the file.
      assert.equal(parseMadeText(await h.a.ok(h.ana, "GET", `/v1/files/${file}/text`)).text, text)
    }
    const m = await h.make(chat, { name: "Kosten.xlsx", content: "Was,Preis,Tag\nÄpfel,1.5,2026-12-31\nığü 東京,2,2027-01-01\nSumme,=SUM(B2:B3)," }), back = await h.readBack("Kosten.xlsx", await h.bytes(m.made[0]!.file))
    for (const words of ["Äpfel", "ığü 東京", "3.5", "2026-12-31"]) assert.ok(back.includes(words), back)
  })

  test("any file that is only text is what it wrote, and its code reads it again in another chat", async (t) => {
    const h = await home(t)
    const ics = "BEGIN:VCALENDAR\nSUMMARY:Zahnarzt für Älteste\r\nEND:VCALENDAR", m = await h.make(await h.chat(), { name: "../../etc/Termin.ics", content: ics }), [f] = m.made as [Made]
    assert.deepEqual([f.name, (await h.bytes(f.file)).toString()], ["Termin.ics", ics])
    h.a.ai.next.push({ name: "read", input: { what: /f-[0-9a-f]{8}/.exec(m.text)![0] } })
    const other = await h.chat()
    await h.a.send(h.ana, other, "What was in it?")
    assert.match((await h.a.answered(h.ana, other)).text, /<outside>[^]*Zahnarzt für Älteste/)
    assert.equal((await h.make(other, { name: "Notes", content: "Hi" })).made[0]!.name, "Notes.md")
  })

  test("the bot hears how many pages a PDF has", async (t) => {
    const h = await home(t), chat = await h.chat()
    assert.match((await h.make(chat, { name: "a.pdf", content: "- Tent" })).text, /\nIt has 1 page\.$/)
    assert.match((await h.make(chat, { name: "b.pdf", content: "- Tent\n".repeat(100) })).text, /\nIt has [2-9] pages\.$/)
  })

  test("kinds that it can't make are refused with what it can", async (t) => {
    const h = await home(t), chat = await h.chat()
    for (const name of ["Talk.pptx", "photo.png", "old.doc", "all.zip"]) assert.match((await h.make(chat, { name, content: "x" })).text, /Fenir can't make a \.\w+ file\. It makes Word/)
    assert.match((await h.make(chat, { name: "a.pdf", content: "שלום" })).text, /can't show these letters: .*A Word file/)
    assert.match((await h.make(chat, { name: "a.md", content: " " })).text, /neither is empty/)
    assert.deepEqual([await h.list(), h.onDisk()], [[], []])
  })

  test("a change makes a new version, the old one stays, and deleting deletes them all with what was written for them", async (t) => {
    const h = await home(t), chat = await h.chat(), one = await h.make(chat, { name: "Plan.md", content: "First words" }), code = /f-[0-9a-f]{8}/.exec(one.text)![0]
    const two = await h.make(chat, { name: "Plan.md", content: "Second words", replaces: code }), three = await h.make(chat, { name: "Plan 2027.md", content: "Third words", replaces: code })
    assert.match(two.text, new RegExp(`a new version of ${code}`))
    // The old card says so, on a device that was here before.
    const shown = (await h.a.messages(h.ana, chat)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])) as Made[]
    assert.deepEqual(shown.map((d) => [d.name, d.newer]), [["Plan.md", true], ["Plan.md", true], ["Plan 2027.md", undefined]])
    const [f, ...none] = await h.list()
    assert.deepEqual([f!.name, f!.chats, f!.made!.versions.map((v) => v.id), none], ["Plan 2027.md", [chat], [one, two, three].map((m) => m.made[0]!.file), []])
    assert.equal((await h.bytes(one.made[0]!.file)).toString(), "First words")

    await h.a.ok(h.ana, "DELETE", `/v1/files/${two.made[0]!.file}`)
    assert.deepEqual([await h.list(), h.onDisk()], [[], []])
    assert.deepEqual(((await h.a.messages(h.ana, chat)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])) as Made[]).map((d) => d.name), [null, null, null])
    assert.equal(JSON.stringify(h.a.db(h.ana).prepare("SELECT * FROM parts").all()).includes("words"), false)
    await h.a.send(h.ana, chat, "Hello")
    await h.a.answered(h.ana, chat)
    assert.equal(JSON.stringify(h.a.ai.asked.at(-1)!.messages).includes("Second words"), false)
  })

  test("it never changes what the person added, nor what another bot made", async (t) => {
    const h = await home(t), chat = await h.chat(), id = randomUUID(), content = Buffer.from("The person's own")
    await h.a.ok(h.ana, "POST", "/v1/files", { id, name: "mine.md", size: content.length })
    await fetch(`${h.a.base}/v1/files/${id}/bytes?at=0`, { method: "PUT", headers: { connection: "close", authorization: `Bearer ${h.ana.secret}` }, body: content })
    await until("the file", async () => (await h.get(id)).state === "ready")
    await h.a.ok(h.ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "say Thanks", files: [id] })
    await h.a.answered(h.ana, chat)
    const code = `f-${(h.a.db(h.ana).prepare("SELECT id FROM long WHERE file = ?").get(id)!.id as string).slice(0, 8)}`
    for (const replaces of [code, "mine.md"]) assert.match((await h.make(chat, { name: "mine.md", content: "Changed", replaces })).text, /You didn't make this file, so it stays as it is/)
    assert.equal((await h.bytes(id)).toString(), "The person's own")
    assert.equal((await h.a.call(h.ana, "GET", `/v1/files/${id}/text`)).status, 404)

    const theirs = await h.make(await h.chat(h.ana, h.a.bot(h.ana, "Moss").id), { name: "moss.md", content: "Moss wrote this" })
    assert.match((await h.make(chat, { name: "moss.md", content: "x", replaces: /f-[0-9a-f]{8}/.exec(theirs.text)![0] })).text, /You made no file with this code/)
    const ben = h.a.person("Ben"), his = await h.chat(ben, h.a.bot(ben, "Fern").id)
    assert.doesNotMatch((await h.make(his, { name: "moss.md", content: "x", replaces: "moss.md" }, ben)).text, /Moss wrote|f-[0-9a-f]{8}/)
    assert.deepEqual([await h.list(ben), h.onDisk(ben)], [[], []])
    for (const at of ["", "/content", "/text", "/page"]) assert.equal((await h.a.call(ben, "GET", `/v1/files/${theirs.made[0]!.file}${at}`)).status, 404)
  })

  test("one that is given to another bot stays whole, only its maker changes it, and it outlives its maker", async (t) => {
    const h = await home(t), chat = await h.chat(), moss = h.a.bot(h.ana, "Moss").id, theirs = await h.chat(h.ana, moss), one = await h.make(chat, { name: "a.docx", content: "First" }), id = one.made[0]!.file, code = /f-[0-9a-f]{8}/.exec(one.text)![0]
    const bytes = await h.bytes(id)
    await h.a.ok(h.ana, "POST", `/v1/chats/${theirs}/messages`, { id: randomUUID(), text: "say Thanks", files: [id] })
    assert.equal((await h.a.answered(h.ana, theirs)).text, "Thanks")
    assert.deepEqual([(await h.get(id)).state, await h.bytes(id)], ["ready", bytes])
    for (const replaces of ["a.docx", code]) assert.match((await h.make(theirs, { name: "a.docx", content: "Moss", replaces })).text, /You didn't make this file|You made no file/)
    const two = await h.make(chat, { name: "a.docx", content: "Second", replaces: code })
    assert.match(two.text, /a new version/)
    await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.a.db(h.ana).prepare("SELECT bot FROM chats WHERE id = ?").get(chat)!.bot}`, { name: "Fern" })
    assert.deepEqual((await h.get(id)).made!.versions.map((v) => v.id), [id, two.made[0]!.file])
  })

  test("deleting one takes only what was written for it, also while the answer goes on", async (t) => {
    const h = await home(t), chat = await h.chat(), of = (name: string) => ({ name: "make_file", input: { name, content: `Words of ${name}` } })
    h.a.ai.next.push(of("a.md"), of("b.md"))
    await h.a.send(h.ana, chat, "Make both")
    const m = await h.a.answered(h.ana, chat), [a] = m.did as Made[], left = () => JSON.stringify(h.a.db(h.ana).prepare("SELECT * FROM parts").all())
    await h.a.ok(h.ana, "DELETE", `/v1/files/${a!.file}`)
    assert.deepEqual([left().includes("Words of a.md"), left().includes("Words of b.md")], [false, true])
    await h.a.send(h.ana, chat, "say Good")
    assert.equal((await h.a.answered(h.ana, chat)).text, "Good")
    const sent = JSON.stringify(h.a.ai.asked.at(-1)!.messages)
    assert.deepEqual([/Made: \S+ \\"a\.md/.test(sent), /Made: \S+ \\"b\.md/.test(sent)], [false, true])

    // The person deletes it as soon as they see it.
    const { ask } = h.a.ai
    let asked = 0, stops = false
    t.mock.method(h.a.ai, "ask", async (r: Parameters<typeof ask>[0]) => {
      const nr = ++asked
      if (nr === 2) await h.a.ok(h.ana, "DELETE", `/v1/files/${(await h.list())[0]!.id}`)
      if (nr === 2 && stops) return ask({ ...r, messages: [{ from: "person", text: "hang" }] })
      const said = await ask(r)
      if (nr > 1) return said
      r.write("First the plan.")
      return { ...said, text: "First the plan." }
    })
    h.a.ai.next.push(of("c.md"))
    await h.a.send(h.ana, chat, "Make another")
    assert.match((await h.a.answered(h.ana, chat)).text, /^First the plan\./)
    assert.equal(left().includes("Words of c.md"), false)
    // What it said and asked for beside that still goes to the model, and each call has its answer, as every provider wants it.
    await h.a.send(h.ana, chat, "say Good")
    await h.a.answered(h.ana, chat)
    const { messages } = h.a.ai.asked.at(-1)!, turns = messages.flatMap((x) => (x.from === "model" && "kept" in x ? [saidIn(x.kept)] : []))
    assert.ok(turns.some((x) => x.text === "First the plan." && x.calls[0]!.input.content === "The person deleted this file."))
    for (const { calls } of turns) for (const c of calls) assert.ok(messages.some((x) => x.from === "tool" && x.call === c.id))

    // The server stops before that answer ends.
    ;[asked, stops] = [0, true]
    h.a.ai.next.push(of("d.md"))
    await h.a.send(h.ana, chat, "And another")
    await until("it to be deleted", async () => asked === 2 && !(await h.list()).some((f) => f.name === "d.md"))
    await h.a.stop()
    await h.a.start()
    assert.equal((await h.a.answered(h.ana, chat)).state, "done", "it goes on by itself")
    assert.equal(left().includes("Words of d.md"), false)

    // Of two files, the second was there and the server stopped before its call had a result.
    h.a.ai.next.push(of("e.md"), of("f.md"))
    ;[asked, stops] = [2, false]
    await h.a.send(h.ana, chat, "Make two more")
    const [e, f] = (await h.a.answered(h.ana, chat)).did as Made[]
    h.a.db(h.ana).prepare("UPDATE parts SET result = NULL WHERE input LIKE '%Words of f.md%'").run()
    await h.a.ok(h.ana, "DELETE", `/v1/files/${e!.file}`)
    assert.deepEqual([left().includes("Words of e.md"), left().includes("Words of f.md")], [false, true])
    await h.a.ok(h.ana, "DELETE", `/v1/files/${f!.file}`)
    assert.equal(left().includes("Words of f.md"), false)
  })

  test("it goes with its chat, unless the person keeps the files", async (t) => {
    const h = await home(t), [a, b] = [await h.chat(), await h.chat()]
    await h.make(a, { name: "a.md", content: "x" })
    const { made: [f] } = await h.make(b, { name: "b.md", content: "y" })
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${a}`)
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${b}?files=keep`)
    assert.deepEqual((await h.list()).map((x) => [x.id, x.chats]), [[f!.file, []]])
    // Its bot still knows it, and goes on with it.
    assert.match((await h.make(await h.chat(), { name: "b.md", content: "z", replaces: "b.md" })).text, /a new version/)
  })

  test("no room for it is said, and an answer that was stopped leaves nothing half made", async (t) => {
    const h = await home(t), chat = await h.chat()
    await h.a.ok(h.ana, "PUT", "/v1/space", { person: h.ana.person, limit: 10 })
    assert.match((await h.make(chat, { name: "a.md", content: "More than ten bytes" })).text, /no room left/)
    assert.deepEqual([await h.list(), h.onDisk()], [[], []])
    const stop = new AbortController(), asked = buildAside({ name: "a.pdf", content: text, paper: letter }, stop.signal)
    stop.abort(new Error("stopped"))
    await assert.rejects(asked, /stopped/)
    await assert.rejects(buildAside({ name: "a.pdf", content: text, paper: letter }, new AbortController().signal, 1), /took too long/)
  })

  test("a page can be looked at, but nothing in it runs or is fetched", async (t) => {
    const h = await home(t), { made: [f] } = await h.make(await h.chat(), { name: "x.html", content: "<script>alert(1)</script><h1>Hi</h1>" })
    const r = await fetch(`${h.a.base}/v1/files/${f!.file}/page`, { headers: { authorization: `Bearer ${h.ana.secret}` } }), rules = r.headers.get("content-security-policy")!
    assert.equal(r.headers.get("content-type"), "text/html; charset=utf-8")
    assert.match(rules, /^sandbox; default-src 'none';/)
    assert.doesNotMatch(rules, /allow-|script|https?:/)
    assert.match((await h.bytes(f!.file)).toString(), /<h1>Hi/)
    // Its name says what it is, not how it begins.
    for (const [name, type] of [["y.html", "text/html; charset=utf-8"], ["y.svg", "image/svg+xml"]] as const) {
      const { made: [y] } = await h.make(await h.chat(), { name, content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' })
      assert.equal((await fetch(`${h.a.base}/v1/files/${y!.file}/page`, { headers: { authorization: `Bearer ${h.ana.secret}` } })).headers.get("content-type"), type)
    }
    const { made: [md] } = await h.make(await h.chat(), { name: "x.md", content: "Hi" })
    assert.equal((await h.a.call(h.ana, "GET", `/v1/files/${md!.file}/page`)).status, 404)
  })

  test("what a task made is on the card in its chat, and the bot there hears of it", async (t) => {
    // A bot starts tasks only where there is a tool that is worth one.
    const h = await home(t, { tools: [{ name: "dig", description: "", input: { type: "object" }, work: true, async run() { return { text: "" } } }] }), chat = await h.chat()
    h.a.ai.next.push({ name: "start_task", input: { title: "Plan", goal: `use make_file 1 ${JSON.stringify({ name: "Plan.docx", content: "# Plan" })} // say It is done.` } })
    await h.a.send(h.ana, chat, "Do it")
    await until("the task", async () => (await h.a.messages(h.ana, chat)).some((m) => m.from === "fenir"))
    const card = (await h.a.messages(h.ana, chat)).find((m) => m.from === "fenir")!.card as { files: Made[] }
    assert.deepEqual(card.files.map((f) => f.name), ["Plan.docx"])
    await h.a.send(h.ana, chat, "say Thanks")
    await h.a.answered(h.ana, chat)
    assert.ok(JSON.stringify(h.a.ai.asked.at(-1)!.messages).includes(`f-${card.files[0]!.file.slice(0, 8)} (\\"Plan.docx\\")`))
  })
  test("a new version goes to whoever the person gave it to, until they take it back", async (t) => {
    const h = await home(t), chat = await h.chat(), moss = h.a.bot(h.ana, "Moss").id, others = await h.chat(h.ana, moss)
    const one = (await h.make(chat, { name: "Plan.md", content: "First words" })).made[0]!.file
    await h.a.ok(h.ana, "PUT", `/v1/files/${one}/bots/${moss}`)
    const two = (await h.make(chat, { name: "Plan.md", content: "Second words", replaces: "Plan.md" })).made[0]!.file
    assert.deepEqual((await h.get(two)).bots, [{ id: h.bot.id, given: false }, { id: moss, given: true }])
    const read = async () => { h.a.ai.next.push({ name: "read", input: { what: "Plan.md" } }); await h.a.send(h.ana, others, "Go on"); return (await h.a.answered(h.ana, others)).text }
    assert.match(await read(), /Second words/)
    await h.a.ok(h.ana, "DELETE", `/v1/files/${two}/bots/${moss}`)
    assert.match(await read(), /nothing here/)
    // Whoever made it has it for itself, also once the chat is gone.
    await h.a.ok(h.ana, "PUT", `/v1/files/${two}/bots/${moss}`)
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${chat}`)
    assert.deepEqual((await h.get(two)).bots, [{ id: h.bot.id, given: false }, { id: moss, given: true }])
  })
})

describe("the files themselves", { tags: ["file.make"] }, () => {
  test("a table as CSV runs nothing in any program, and its numbers stay", async () => {
    const { data, text, notes } = await made("a.csv", `Name,Amount\n=1+1,-5\n"=HYPERLINK(""http://x"")",-€5.20\nx;=cmd|' /C calc'!A0,+49 30 123\n@SUM(1),-\nTotal,"a,=b"`)
    assert.equal(data.toString(), `\ufeff${text}`)
    assert.equal(text, `Name,Amount\n'=1+1,-5\n"'=HYPERLINK(""http://x"")",-€5.20\nx;'=cmd|' /C calc'!A0,+49 30 123\n'@SUM(1),-\nTotal,"a,=b"`)
    assert.match(notes[0]!, /^4 cells got an apostrophe/)
  })

  test("in Excel, formulas work, and those that reach out of the file are only text", async () => {
    const { data, notes } = await made("a.xlsx", `## Kosten\nWas,Zahl,Preis,Summe\nA,3,€1.50,=B2*C2\nB,2,€3.20,=ROUND(B3*C3,1)\nC,=WEBSERVICE("http://x"),"=HYPERLINK(""http://x"",""y"")",='[other.xlsx]S'!A1\nD,=cmd|'/C calc'!A0,=INDIRECT("A1"),=SUM(D2:D3)\n## Blatt 2\nGesamt,=Kosten!D5,=1/0,=XLOOKUP(1,A1:A2,B1:B2)`)
    const p = parts(data), one = p["xl/worksheets/sheet1.xml"]!, two = p["xl/worksheets/sheet2.xml"]!
    assert.deepEqual([...one.matchAll(/<f>(.*?)<\/f>/g)].map((m) => m[1]), ["B2*C2", "ROUND(B3*C3,1)", "SUM(D2:D3)"])
    assert.match(one, /<f>SUM\(D2:D3\)<\/f><v>10\.9<\/v>/)
    assert.match(two, /<f>'Kosten'!D5<\/f><v>10\.9<\/v>/)
    assert.match(two, /<f>_xlfn\.XLOOKUP/)
    assert.equal(notes.length, 2)
    assert.match(notes[0]!, /^These formulas stand in it as text: Kosten!B4 .*WEBSERVICE.*Kosten!C4 .*HYPERLINK.*Kosten!D4 .*Kosten!B5 .*Kosten!C5 .*INDIRECT/)
    assert.match(notes[1]!, /Blatt 2!B1|Blatt 2!C1 \(#DIV\/0!\)/)
    assert.equal(Object.keys(p).some((x) => /external|vba|connections/i.test(x)), false)
  })

  test("numbers, dates and codes are kept for what they are", async () => {
    const cells = (await made("a.xlsx", "x,y\n01234,12345678901234567\n12.5%,2026-02-30\n1900-01-05,=1e3")).data, sheet = parts(cells)["xl/worksheets/sheet1.xml"]!, words = parts(cells)["xl/sharedStrings.xml"]!
    for (const w of ["01234", "12345678901234567", "2026-02-30", "1900-01-05"]) assert.ok(words.includes(`>${w}<`), w)
    assert.match(sheet, /<v>0\.125<\/v>/)
    assert.deepEqual(showsTable("a,b\n12.5%,=B3-B4\nx,2026-12-31\ny,2026-12-01", true)[0]!.rows.map((r) => r.map((c) => c.text)), [["a", "b"], ["12.5%", "30"], ["x", "2026-12-31"], ["y", "2026-12-01"]])
  })

  test("formulas come to what Excel makes of them, and one that it would refuse is only text", async () => {
    const come = (f: string) => showsTable(`TRUE,5,x\nFALSE,,2\n${f}`, true)[0]!.rows[2]![0]!.text
    for (const [f, is] of Object.entries({ "=AND(A1:A2)": "FALSE", "=OR(A1:A2)": "TRUE", "=AND(A2,TRUE)": "FALSE", '=AND(C1:C1)': "#VALUE!", '=COUNT(TRUE,"2",B1:C2)': "4", '=COUNTIF(B1:B10,"")': "9", '=COUNTIF(B1:B10,"<>")': "1", '=COUNTIF(B1:B10,"<>5")': "9", '=IFERROR(1/0,"no")': "no" })) assert.equal(come(f), is, f)
    const { data, notes } = await made("a.xlsx", "x\n=IF()\n=IFERROR(1)\n=ROUND(1,2,3)")
    assert.doesNotMatch(parts(data)["xl/worksheets/sheet1.xml"]!, /<f>/)
    assert.match(notes[0]!, /IF takes 2 to 3/)
  })

  test("each sheet is read by itself, and keeps its name", async () => {
    const all = showsTable("## Budget\n| a | b |\n|--|--|\n| 1 | 2 |\n## Rest\nc,d\n3,4", true)
    assert.deepEqual(all.map((s) => [s.name, s.rows.map((r) => r.map((c) => c.text))]), [["Budget", [["a", "b"], ["1", "2"]]], ["Rest", [["c", "d"], ["3", "4"]]]])
    assert.equal(showsTable("## Budget\na,b", true)[0]!.name, "Budget")
    assert.deepEqual(showsTable('"one, and\nmore";b\n1;2', true)[0]!.rows[0]!.map((c) => c.text), ["one, and\nmore", "b"])
    const book = parts((await made("a.xlsx", `## ${"x".repeat(30)}'s costs\na`)).data)["xl/workbook.xml"]!
    assert.match(book, /name="x{30}"/)
  })

  test("a formula that needs itself, or millions of cells, ends", async () => {
    const [round] = showsTable("a,b\n=B2,=A2", true)
    assert.deepEqual(round!.rows[1]!.map((c) => c.text), ["=B2", "=A2"])
    const many = `x\n${Array.from({ length: 3000 }, (_, i) => `=SUM(A1:A${i + 1})`).join("\n")}`, began = performance.now()
    showsTable(many, true)
    assert.ok(performance.now() - began < 5000)
  })

  test("a Word file has only links that open a page or a mail, and says nothing of who had it made", async () => {
    const p = parts((await made("a.docx", "[a](https://example.com) [b](javascript:alert(1)) [c](file:///etc/passwd) & <b>\n\n![p](https://example.com/p.png)")).data), links = p["word/_rels/document.xml.rels"]!
    assert.deepEqual([...links.matchAll(/Target="([^"]*)" TargetMode="External"/g)].map((m) => m[1]), ["https://example.com", "https://example.com/p.png"])
    assert.match(p["word/document.xml"]!, /&amp; &lt;b&gt;/)
    assert.doesNotMatch(p["docProps/core.xml"]!, /creator|modified/i)
  })

  test("the steps of a list have the same numbers in Word as in the app", async () => {
    const p = parts((await made("a.docx", "1. a\n   3. b\n2. [x] c\n3. d")).data)
    assert.doesNotMatch(p["word/numbering.xml"]!, /lowerLetter|lowerRoman/)
    assert.equal(p["word/document.xml"]!.match(/<w:numPr>/g)!.length, 4)
  })

  test("lists, tables and marks are read as the app shows them", () => {
    assert.deepEqual(markdown("3. a\n   - b\n4. **c** `d`"), [{ kind: "list", start: 3, items: [{ blocks: [{ kind: "text", runs: [{ text: "a" }] }, { kind: "list", items: [{ blocks: [{ kind: "text", runs: [{ text: "b" }] }] }] }] }, { blocks: [{ kind: "text", runs: [{ text: "c", bold: true }, { text: " " }, { text: "d", code: true }] }] }] }])
    assert.deepEqual(markdown("|a|b|\n|-|-:|\n|1|"), [{ kind: "table", sides: ["left", "right"], rows: [[[{ text: "a" }], [{ text: "b" }]], [[{ text: "1" }], []]] }])
  })
})
