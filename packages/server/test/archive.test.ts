// Archives: what is in them, the text of each file, and that one that was made
// to do harm gives its list and no more than there is room for.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { gzipSync } from "node:zlib"
import { Refused } from "../src/commands.ts"
import { headOf, pathOf } from "../src/kept/archive.ts"
import { readArchive, readOne } from "../src/kept/unpack.ts"
import { typeOf } from "../src/kept/types.ts"
import { linesOf, type Limits } from "../src/long/apart.ts"
import { entriesIn, zipped, type File } from "../src/zip.ts"
import { app } from "./app.ts"
import { docx, jpeg, p, page, pdf } from "./made.ts"

const f = (path: string, data: string | Buffer): File => ({ path, data: Buffer.from(data as string) })
const zip = (...files: File[]) => zipped(files)
/** `kind`: what it is, such as 2 for a link. */
function tarred(files: (File & { kind?: string })[]): Buffer {
  return Buffer.concat([...files.flatMap(({ path, data, kind = "0" }) => {
    const head = Buffer.alloc(512)
    head.write(path.slice(0, 100), 0); head.write("0000644\0", 100); head.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124); head.write(kind, 156); head.write("ustar\x0000", 257)
    head.fill(" ", 148, 156)
    head.write(`${head.reduce((n, b) => n + b, 0).toString(8).padStart(6, "0")}\0 `, 148)
    return [head, data, Buffer.alloc((512 - (data.length % 512)) % 512)]
  }), Buffer.alloc(1024)])
}
const never = new AbortController().signal
async function read(t: TestContext, bytes: Buffer, o: { most?: number | null; limits?: Limits; parts?: { ms: number; letters: number }; name?: string } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-")), to = path.join(dir, "text")
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const got = await readArchive(to, bytes, { name: o.name ?? "all.zip", type: typeOf(bytes), most: o.most ?? null }, never, () => o.limits, o.parts ? { parts: o.parts } : {}), texts = [...linesOf(to)]
  assert.deepEqual([got.texts, fs.readdirSync(dir)], [texts.length, ["text"]])
  return { ...got, list: texts.filter((x) => x.page === undefined).map((x) => x.text).join(""), text: texts.map((x) => x.text).join(""), of: (path: string) => texts.filter((x) => x.page === texts.find((y) => y.text.startsWith(headOf(path)))?.page).map((x) => x.text).join("").slice(headOf(path).length).trimEnd() }
}
const one = async (bytes: Buffer, only: string, most: number | null = null) => (await readOne(bytes, { name: "all.zip", type: typeOf(bytes), most, only }, never)).texts.map((x) => x.text).join("")
const why = async (made: Promise<unknown>) => made.then(() => "read", (e) => { assert.ok(e instanceof Refused, String(e)); return e.message })

describe("an archive", { tags: ["file.archive"] }, () => {
  const inner = zip(f("deep/b.txt", "The key is under the blue tile."))
  const files = [f("notes/a.txt", "Milk and eggs"), f("report.docx", docx(p("From Word"))), f("plan.pdf", pdf([page("First page"), page("Second page")])), f("photo.jpg", jpeg(20, 10)), f("tool.exe", "MZ\0\0\0"), f("more.zip", inner), f("empty.txt", ""), f("__MACOSX/._a.txt", "x"), f("old.doc", Buffer.from("d0cf11e0a1b11ae1", "hex"))]
  test("its list comes first, then the text of each file, also of those in an archive inside it", async (t) => {
    for (const bytes of [zip(...files), tarred(files), gzipSync(tarred(files))]) {
      const got = await read(t, bytes)
      assert.match(got.list, /^An archive with 8 files\./)
      for (const line of ["- notes/a.txt (13 bytes)\n", "- photo.jpg (", ": a picture\n", "- tool.exe (5 bytes): Fenir can't read this kind", "- empty.txt (0 bytes)\n", "- old.doc (8 bytes): an old Word", "(Without one file that a Mac adds"]) assert.ok(got.list.includes(line), `${line} in ${got.list}`)
      assert.equal(got.of("notes/a.txt"), "Milk and eggs")
      assert.match(got.of("report.docx"), /From Word/)
      assert.match(got.of("plan.pdf"), /\[page 1\]\nFirst page[^]*\[page 2\]\nSecond page/)
      assert.match(got.of("more.zip"), /^An archive with one file[^]*- more\.zip\/deep\/b\.txt/)
      assert.equal(got.of("more.zip/deep/b.txt"), "The key is under the blue tile.")
    }
  })
  test("one that is read in many parts is the same", async (t) => {
    const all = Array.from({ length: 6 }, (_, i) => f(`${i}.txt`, `text ${i} `.repeat(50))), whole = await read(t, zip(...all, f("more.zip", inner)))
    assert.equal((await read(t, zip(...all, f("more.zip", inner)), { parts: { ms: -1, letters: -1 } })).text, whole.text)
  })
  test("a .gz holds one file, which is called as the .gz is", async (t) => {
    const got = await read(t, gzipSync("A line of the log"), { name: "server.log.gz" })
    assert.equal(got.of("server.log"), "A line of the log")
  })
  test("one that would unpack to endless data gives its list, and a file in it can still be asked for", async (t) => {
    const big = Buffer.alloc(3_000_000, "a line of it\n"), got = await read(t, zip(f("big.txt", big), f("small.txt", "Small")), { most: 1_000_000 })
    assert.match(got.list, /- big\.txt \(3\.0 MB\): not read yet\n- small\.txt \(5 bytes\)\n/)
    assert.equal(got.of("small.txt"), "Small")
    assert.ok((await one(zip(f("big.txt", big)), "big.txt", 1_000_000)).length > big.length)
    // Ten in each of ten, and so on: only as far as there is room, counted over all of them.
    let bomb = zip(f("0.txt", big))
    for (let n = 0; n < 4; n++) bomb = zip(...Array.from({ length: 10 }, (_, i) => f(`${i}.zip`, bomb)))
    const began = Date.now(), some = await read(t, bomb, { most: 1_000_000 })
    assert.ok(some.text.length < 2_000_000 && some.text.includes("not read yet") && Date.now() - began < 20_000)
  })
  test("one that takes too much is named, and the others are read", async (t) => {
    const many = pdf(Array.from({ length: 1500 }, () => page("A lot to read in here")))
    const got = await read(t, zip(f("a.txt", "First"), f("slow.pdf", many), f("z.txt", "Last")), { limits: { ms: 60_000, megabytes: 512, output: 20_000 } })
    assert.deepEqual([got.of("a.txt"), got.of("slow.pdf"), got.of("z.txt")], ["First", "[It couldn't be read: there is too much text in it.]", "Last"])
  })
  test("one file by its path, also in an archive inside it, and a picture as it is", async () => {
    const bytes = zip(...files)
    assert.equal((await one(bytes, "more.zip/deep/b.txt")).trim(), "# more.zip/deep/b.txt\n\nThe key is under the blue tile.")
    assert.match(await one(bytes, "more.zip"), /^# more\.zip\n\nAn archive with one file/)
    const picture = await readOne(bytes, { name: "x", type: "application/zip", most: null, only: "photo.jpg" }, never)
    assert.deepEqual([picture.type, Buffer.from(picture.texts[0]!.text, "base64")], ["image/jpeg", files[3]!.data])
    const alike = zip(f("b.zip", inner), f("b.zip/notes.txt", "Beside it"))
    assert.match(await one(alike, "b.zip/notes.txt"), /Beside it/)
    assert.match(await one(alike, "b.zip/deep/b.txt"), /blue tile/)
    assert.match(await why(one(bytes, "../a.txt")), /no file with this path/)
    assert.match(await why(one(bytes, "tool.exe")), /can't be read: Fenir can't read this kind/)
    assert.match(await why(one(bytes, "empty.txt")), /no text/)
  })
  test("what it says of itself is only text: paths that lead out, links, files with a password, and a damaged one", async (t) => {
    const odd = await read(t, zip(f("../../etc/passwd", "one"), f("C:\\Users\\a.txt", "two"), f("a\u202etxt.exe\nx", "three"), f("same.txt", "4"), f("same.txt", "5")))
    for (const path of ["../../etc/passwd", "C:/Users/a.txt", "atxt.exe x"]) assert.ok(odd.list.includes(`- ${path} (`), odd.list)
    assert.equal(pathOf("a\\b\nc"), "a/b c")
    const links = await read(t, tarred([{ ...f("way out", ""), kind: "2" }, f("a.txt", "A")]))
    assert.match(links.list, /- way out \(0 bytes\): it is a link/)
    const locked = zip(f("secret.txt", "S"), f("open.txt", "Open"))
    for (const at of [6, locked.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 8]) locked[at]! |= 1
    const some = await read(t, locked)
    assert.match(some.list, /- secret\.txt \(1 byte\): it has a password/)
    assert.equal(some.of("open.txt"), "Open")
    const wrong = zip(f("bad.txt", "x".repeat(100)), f("good.txt", "Good"))
    wrong.writeUInt32LE(7, wrong.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 16)
    const rest = await read(t, wrong)
    assert.deepEqual([rest.of("bad.txt"), rest.of("good.txt")], ["[It couldn't be read: it is damaged.]", "Good"])
    const lost = zip(f("good.txt", "Good"), f("bad.txt", "x".repeat(100)))
    lost[lost.indexOf(Buffer.from([0x50, 0x4b, 3, 4]), 4)] = 0
    const left = await read(t, lost)
    assert.match(left.list, /- bad\.txt \(100 bytes\): it is damaged/)
    assert.equal(left.of("good.txt"), "Good")
    const back = tarred([f("a.txt", "a")])
    back.write("-0000001000\0", 124)
    for (const bytes of [back, zip(f("a.txt", "a")).subarray(0, 40), tarred([f("a.txt", "a".repeat(2000))]).subarray(0, 1024), gzipSync("a".repeat(9999)).subarray(0, 30)]) assert.match(await why(read(t, bytes)), /damaged/)
  })
  test("a large zip, whose numbers are written behind its list", () => {
    const small = zip(f("a.txt", "A")), end = small.length - 22, far = Buffer.alloc(56 + 20)
    far.writeUInt32LE(0x06064b50, 0); far.writeBigUInt64LE(44n, 4)
    for (const [at, from] of [[24, 10], [32, 10]] as const) far.writeBigUInt64LE(BigInt(small.readUInt16LE(end + from)), at)
    for (const [at, from] of [[40, 12], [48, 16]] as const) far.writeBigUInt64LE(BigInt(small.readUInt32LE(end + from)), at)
    far.writeUInt32LE(0x07064b50, 56); far.writeBigUInt64LE(BigInt(end), 64); far.writeUInt32LE(1, 72)
    const last = Buffer.from(small.subarray(end))
    last.fill(0xff, 8, 20)
    assert.deepEqual(entriesIn(Buffer.concat([small.subarray(0, end), far, last]), 10, true).map((e) => [e.path, e.read().toString()]), [["a.txt", "A"]])
  })
})

test("a bot reads on in one, asks for what wasn't read, and no other bot can", { tags: ["file.archive", "file.read"] }, async (t) => {
  const a = await app(t, { memory: true, more: [{ id: "seeing", name: "Seeing", sees: true, efforts: [] }] }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern"), chat = await a.chat(ana, bot.id)
  const bytes = zip(f("a.txt", "Milk"), f("photo.jpg", jpeg(20, 10)), f("huge.txt", `The start\n${"filler\n".repeat(4_000_000)}`), f("in/book.md", `# One\n${"word ".repeat(3000)}\n# Two\nThe key is under the blue tile.`)), id = randomUUID()
  await a.ok(ana, "POST", "/v1/files", { id, name: "all.zip", size: bytes.length })
  await fetch(`${a.base}/v1/files/${id}/bytes?at=0`, { method: "PUT", headers: { connection: "close", authorization: `Bearer ${ana.secret}` }, body: bytes as unknown as string })
  await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "What is in it?", files: [id] })
  await a.answered(ana, chat)
  const got = a.ai.notes.at(-1)!.join("\n"), code = /"all\.zip", (f-[0-9a-f]{8})/.exec(got)![1]!
  assert.match(got, /An archive with 4 files[^]*- huge\.txt \([\d.]+ MB\): not read yet/)
  assert.doesNotMatch(got, /\[page \d/)
  const ask = async (input: object, where = chat) => { a.ai.next.push({ name: "read", input }); await a.send(ana, where, "Go on"); return (await a.answered(ana, where)).text }
  assert.match(await ask({ what: code, words: "key tile" }), /in "in\/book\.md", under "One"\][^]*blue tile/)
  const own = await ask({ what: `${code}/a.txt` })
  assert.match(own, /in "a\.txt"[^]*# a\.txt\n\nMilk/)
  assert.doesNotMatch(own, /word word/)
  const pieces = () => a.db(ana).prepare("SELECT count(*) AS n FROM pieces").get()!.n, before = pieces()
  assert.match(await ask({ what: `${code}/huge.txt` }), /The start\nfiller/)
  const after = pieces()
  assert.ok(Number(after) > Number(before))
  assert.match(await ask({ what: `${code}/huge.txt` }), /The start\nfiller/)
  assert.equal(pieces(), after) // it is there now
  // What is looked for in one file, or a piece of it, is never from another.
  assert.match(await ask({ what: `${code}/a.txt`, words: "key tile" }), /Nothing in this file has these words/)
  assert.match(await ask({ what: `${code}/in/book.md`, words: "key tile" }), /blue tile/)
  assert.match(await ask({ what: `${code}/in/book.md`, piece: 1 }), /of another file in it/)
  assert.match(await ask({ what: `${code}/none.txt` }), /no file with this path/)
  await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: { account: a.chat.length ? (await a.ok(ana, "GET", `/v1/chats/${chat}`)).chat.model.account : "", model: "seeing" } })
  assert.match(await ask({ what: `${code}/photo.jpg` }), /This is a picture[^]*"photo\.jpg" in it/)
  assert.equal(a.ai.pictures.at(-1)!.length, 1)
  const others = await a.chat(ana, a.bot(ana, "Moss").id)
  for (const what of [`${code}/a.txt`, `${code}/huge.txt`, `${code}/photo.jpg`]) assert.match(await ask({ what }, others), /nothing here with this code/)
  await a.ok(ana, "DELETE", `/v1/files/${id}`)
  assert.equal(pieces(), 0)
  assert.doesNotMatch(JSON.stringify(a.db(ana).prepare("SELECT result FROM parts WHERE name = 'read'").all()), /Milk|filler|photo/)
})
