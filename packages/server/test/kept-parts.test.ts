// A file that is too much for one go: read in parts where its kind allows it, and otherwise kept, with what is missing said.
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { describe, test, type TestContext } from "node:test"
import { beginning, readFile, type Parts } from "../src/kept/read.ts"
import { readers } from "../src/kept/types.ts"
import { isTooMuch, limitsFor, linesOf, mostMemory, readApart, type Limits } from "../src/long/apart.ts"
import { docx, p, page, pdf } from "./made.ts"

const parts: Parts = { text: 1000, ms: 20_000, letters: 1 }, short: Limits = { ms: 1, megabytes: 512, output: 2 ** 25 }
async function read(t: TestContext, bytes: Buffer, type: string, o: { limits?: Limits; parts?: Parts; memory?: number; room?: number } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-parts-")), file = path.join(dir, "x"), to = path.join(dir, "x.text")
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(file, bytes)
  const got = await readFile(to, file, type, new AbortController().signal, { memory: null, parts, ...o, room: () => o.room ?? 1e12 }), texts = [...linesOf(to)]
  assert.deepEqual(fs.readdirSync(dir).sort(), ["x", "x.text"])
  return { ...got, texts, text: texts.map((x) => x.text).join("") }
}

describe("a file that is too much for one go", { tags: ["file.read"] }, () => {
  test("a text comes whole, cut at a line or at least between two letters", async (t) => {
    const lines = Array.from({ length: 90 }, (_, i) => `Line ${i}: the key hangs behind the door, 家賃 ${"é".repeat(i % 7)}\n`).join(""), one = "家é".repeat(700)
    assert.equal((await read(t, Buffer.from(lines), "text/plain")).text, lines)
    assert.equal((await read(t, Buffer.from(one), "text/plain")).text, one)
    const gap = `One${"\n".repeat(3000)}Two${" ".repeat(1500)}`
    assert.equal((await read(t, Buffer.from(gap), "text/plain")).text, gap)
    await assert.rejects(read(t, Buffer.from(" \n".repeat(900)), "text/plain"), /no text in this file/)
  })
  test("a text in an older writing is read the same way from its beginning to its end", async (t) => {
    const wide = "Rent 家賃 🌱\r\n".repeat(200), old = `${"The well is checked in spring.\n".repeat(60)}Café\n`
    assert.equal((await read(t, Buffer.from(`\ufeff${wide}`, "utf16le"), "text/plain")).text, wide.replaceAll("\r\n", "\n"))
    assert.equal((await read(t, Buffer.from(`\ufeff${wide}`, "utf16le").swap16(), "text/plain")).text, wide.replaceAll("\r\n", "\n"))
    // What is "é" in UTF-8 is two letters in the other, which only the last line shows.
    assert.equal((await read(t, Buffer.concat([Buffer.from("é\n"), Buffer.from(old, "latin1")]), "text/plain")).text, `Ã©\n${old}`)
  })
  test("a PDF comes with all its pages and their numbers, also when some are empty", async (t) => {
    const { texts, left } = await read(t, pdf([page("One"), "", page("Three"), page("Four")]), "application/pdf")
    assert.deepEqual(texts.map((x) => [x.page, x.text.trim()]), [[1, "One"], [3, "Three"], [4, "Four"]])
    assert.equal(left, undefined)
    await assert.rejects(read(t, pdf(["0 0 200 300 re f", "0 0 200 300 re f"]), "application/pdf"), /only pictures of pages/)
  })
  test("only what is too much is missing from a PDF, not the pages that were read with it", async (t) => {
    const { texts, left } = await read(t, pdf([page("One"), page("Two"), page("Three ".repeat(400))]), "application/pdf", { parts: { ...parts, letters: 1e6 }, limits: { ms: 60_000, megabytes: 512, output: 120 } })
    assert.deepEqual(texts.slice(0, 2).map((x) => [x.page, x.text.trim()]), [[1, "One"], [2, "Two"]])
    assert.match(left!, /from page 3 on/)
  })
  test("what can't be read at all is said, to the bot too, and is no failure", async (t) => {
    const { left, text } = await read(t, pdf([page("One")]), "application/pdf", { limits: short })
    assert.match(left!, /couldn't read what is in it, because it takes too long.*split it into smaller files/)
    assert.equal(text, `[${left}]`)
    assert.doesNotMatch(left!, /memory/) // more of it would change nothing
    const long = await read(t, Buffer.from("The well is checked in spring.\n".repeat(100)), "text/plain", { limits: short })
    assert.match(long.left!, /couldn't read what is in it/)
    assert.equal(long.text, `[${long.left}]`)
  })
  test("a text whose parts need more memory than they may take is read in smaller ones", async (t) => {
    const size = 24 * 2 ** 20, text = "The key hangs behind the door.\n".repeat(size / 31)
    const got = await read(t, Buffer.from(text), "text/plain", { limits: { ms: 60_000, megabytes: 130, output: 2 ** 30 }, parts: { ...parts, text: size - 1000 } })
    assert.equal(got.left, undefined)
    assert.ok(got.text === text)
  })
  test("what was read before the rest didn't fit stays, and it says how much that is", async (t) => {
    const text = "The well is checked in spring.\n".repeat(8) + '"'.repeat(1000) + "\n" // which takes twice the room, also in the smallest part
    const got = await read(t, Buffer.from(text), "text/plain", { limits: { ms: 60_000, megabytes: 512, output: 44 } })
    assert.match(got.left!, /only the first \d\d% of it, because there is no space for its text.*add it again once there is more space/)
    assert.ok(got.text.startsWith("The well is checked in spring.\n".repeat(8)) && got.text.endsWith(`[${got.left}]`))
  })
  for (const [type, bytes] of [["text/plain", Buffer.from("The well is checked in spring.\n".repeat(90))], ["application/pdf", pdf([page("One"), page("Two"), page("Three")])]] as const) test(`while there is no space for more text, ${type} waits, and then goes on where it was`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-space-")), file = path.join(dir, "x"), to = path.join(dir, "x.text"), again = beginning()
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    fs.writeFileSync(file, bytes)
    let asked = 0, full = true
    const go = () => readFile(to, file, type, new AbortController().signal, { memory: null, room: () => (full && ++asked > 1 ? 20 : 1e12), parts, again })
    await assert.rejects(go(), (e) => isTooMuch(e) && e.of === "room")
    assert.ok(again.at > 0 || again.page === 2)
    const had = [...linesOf(to)].map((x) => x.text).join("")
    assert.ok(had.trim() && !had.includes("Fenir could"))
    full = false
    assert.deepEqual(await go(), { type })
    const text = [...linesOf(to)].map((x) => x.text).join("")
    assert.ok(text.startsWith(had))
    assert.equal(text.match(type === "text/plain" ? /The well is checked in spring\./g : /One|Two|Three/g)!.length, type === "text/plain" ? 90 : 3)
  })
  test("all the space there is can be used, also after a go that failed", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-tight-")), file = path.join(dir, "x"), to = path.join(dir, "x.text"), again = beginning(), text = "The well is checked in spring.\n".repeat(3000)
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    fs.writeFileSync(file, text)
    let disk = 60_000
    const room = () => disk - fs.readdirSync(dir).filter((f) => f !== "x").reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0), go = () => readFile(to, file, "text/plain", new AbortController().signal, { memory: null, room, again })
    await assert.rejects(go(), (e) => isTooMuch(e) && e.of === "room")
    assert.equal(room(), disk) // nothing of it is left
    disk = 120_000 // less than twice what it takes
    assert.deepEqual(await go(), { type: "text/plain" })
    assert.equal([...linesOf(to)].map((x) => x.text).join(""), text)
    // And so for the later parts of one.
    Object.assign(again, beginning())
    fs.rmSync(to)
    const long = "Two ".repeat(20).trim()
    fs.writeFileSync(file, pdf([page("One"), page(long)]))
    disk = 170 // the second takes more than half of it
    assert.deepEqual(await readFile(to, file, "application/pdf", new AbortController().signal, { memory: null, room, parts, again }), { type: "application/pdf" })
    assert.deepEqual([...linesOf(to)].map((x) => [x.page, x.text.trim()]), [[1, "One"], [2, long]])
  })
  test("more memory is offered only where that helps", async (t) => {
    const bytes = pdf([page("One")]), limits: Limits = { ms: 60_000, megabytes: 50, output: 2 ** 25 }
    assert.match((await read(t, bytes, "application/pdf", { limits, memory: 1 })).left!, /too much memory.*allow more memory for reading/)
    assert.doesNotMatch((await read(t, bytes, "application/pdf", { limits })).left!, /allow more/)
  })
  test("a reader that the system ended for lack of memory is no damaged file", { skip: process.platform === "win32" }, async (t) => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fenir-killed-"))) /* a Mac's is behind a link, and a reader may only read its own file */, file = path.join(dir, "reader.ts")
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    fs.writeFileSync(file, `export const read = () => process.kill(process.pid, "SIGKILL")`)
    const end = (by: string) => { fs.writeFileSync(file, `export const read = () => process.kill(process.pid, "${by}")`); return readApart(pathToFileURL(file), Buffer.from("x"), {}, new AbortController().signal) }
    await assert.rejects(end("SIGKILL"), (e) => isTooMuch(e) && e.of === "ended")
    await assert.rejects(end("SIGSEGV"), (e) => isTooMuch(e) && e.of === "broke") // it may have crashed
  })
  test("one that was read whole and only couldn't be saved then is still known for what it is", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-whole-")), file = path.join(dir, "x"), to = path.join(dir, "x.text"), again = beginning()
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    fs.writeFileSync(file, docx(p("The key hangs behind the door.")))
    const go = () => readFile(to, file, "application/zip", new AbortController().signal, { memory: null, room: () => 1e12, again }), first = await go()
    assert.match(first.type, /wordprocessing/)
    assert.deepEqual(await go(), first)
    assert.match([...linesOf(to)].map((x) => x.text).join(""), /behind the door/)
  })
  test("a reader that takes too long or breaks off is tried again from there, and if it is always that page, those before it are given", { skip: process.platform === "win32" }, async (t) => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fenir-stuck-"))), file = path.join(dir, "x"), to = path.join(dir, "x.text"), stuck = path.join(dir, "reader.ts"), usual = readers["application/pdf"]!, limits: Limits = { ms: 60_000, megabytes: 512, output: 2 ** 25 }
    const go = (again: ReturnType<typeof beginning>, o = limits) => readFile(to, file, "application/pdf", new AbortController().signal, { memory: null, room: () => 1e12, again, limits: o, parts }), pages = () => [...linesOf(to)].map((x) => [x.page, x.text.trim()])
    t.after(() => { readers["application/pdf"] = usual; fs.rmSync(dir, { recursive: true, force: true }) })
    fs.writeFileSync(file, pdf([page("One"), page("Two"), page("Three")]))
    const reads = (then: string) => fs.writeFileSync(stuck, `export const read = (_, { page }) => page < 3 ? { texts: [{ text: ["One", "Two"][page - 1], page }], next: page + 1 } : ${then}`)
    readers["application/pdf"] = pathToFileURL(stuck)
    // A computer that was only busy.
    reads("new Promise(() => setInterval(() => {}, 1000))")
    const busy = beginning()
    await assert.rejects(go(busy, { ...limits, ms: 3000 }), (e) => isTooMuch(e) && e.of === "time")
    assert.equal(busy.page, 3)
    readers["application/pdf"] = usual
    assert.deepEqual(await go(busy), { type: "application/pdf" })
    assert.deepEqual(pages(), [[1, "One"], [2, "Two"], [3, "Three"]])
    // A page that always does that.
    fs.rmSync(to)
    readers["application/pdf"] = pathToFileURL(stuck)
    reads(`process.kill(process.pid, "SIGABRT")`)
    const always = beginning()
    for (let n = 1; n < 6; n++) await assert.rejects(go(always), (e) => isTooMuch(e) && e.of === "broke")
    const { left } = await go(always)
    assert.match(left!, /from page 3 on, because reading it broke off/)
    assert.deepEqual(pages(), [[1, "One"], [2, "Two"], [undefined, `[${left}]`]])
  })
  test("a page that breaks its reader is read with its tags", { skip: process.platform === "win32" }, async (t) => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fenir-page-"))), file = path.join(dir, "x"), to = path.join(dir, "x.text"), killer = path.join(dir, "reader.ts"), usual = readers["text/html"]!
    t.after(() => { readers["text/html"] = usual; fs.rmSync(dir, { recursive: true, force: true }) })
    fs.writeFileSync(file, "<html><p>The key hangs behind the door.</p></html>")
    fs.writeFileSync(killer, `export const read = () => process.kill(process.pid, "SIGABRT")`)
    readers["text/html"] = pathToFileURL(killer)
    assert.deepEqual(await readFile(to, file, "text/html", new AbortController().signal, { memory: null, room: () => 1e12, again: beginning() }), { type: "text/html" })
    assert.match([...linesOf(to)].map((x) => x.text).join(""), /<p>The key/)
  })
  for (const [type, bytes, all] of [["application/pdf", pdf([page("One"), page("Two"), page("Three")]), ["One", "Two", "Three"]], ["text/plain", Buffer.from("The well is checked in spring.\n".repeat(90)), ["The well is checked in spring.\n".repeat(90).trim()]]] as const) test(`after a wait ${type} goes on where it was, and what was read stays`, { skip: process.platform === "win32" }, async (t) => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fenir-goes-on-"))), file = path.join(dir, "x"), to = path.join(dir, "x.text"), killer = path.join(dir, "reader.ts"), usual = readers[type]!, again = beginning()
    let ended = false, begun = 0
    const is = (o: PropertyDescriptor) => Object.defineProperty(readers, type, { configurable: true, enumerable: true, ...o })
    t.after(() => { is({ writable: true, value: usual }); fs.rmSync(dir, { recursive: true, force: true }) })
    fs.writeFileSync(file, bytes)
    fs.writeFileSync(killer, `export const read = () => process.kill(process.pid, "SIGKILL")`)
    is({ get: () => (++begun > 1 && ended ? pathToFileURL(killer) : usual) })
    const go = () => readFile(to, file, type, new AbortController().signal, { memory: null, room: () => 1e12, parts, again })
    ended = true
    await assert.rejects(go(), (e) => isTooMuch(e) && e.of === "ended")
    const was = { ...again }, text = fs.readFileSync(to, "utf8")
    assert.ok(type === "text/plain" ? was.at > 0 : was.page === 2)
    fs.appendFileSync(to, '\n{"text":"hal') // as a full disk leaves it
    ended = false
    begun = 0
    assert.deepEqual(await go(), { type })
    assert.equal(begun, 2) // the first part isn't read again
    assert.ok(fs.readFileSync(to, "utf8").startsWith(text))
    assert.equal([...linesOf(to)].map((x) => x.text.trim()).join(type === "text/plain" ? "\n" : " "), all.join(" "))
  })
  test("a reader gets the memory that the owner allows, whatever the size of the file", () => {
    assert.equal(limitsFor(1000, 2 ** 30, 0).megabytes, 1024)
    assert.equal(limitsFor(1000, null, 0).megabytes, mostMemory / 2 ** 20)
  })
})
