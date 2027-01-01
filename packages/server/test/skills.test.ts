// Saving skills, their versions, importing and exporting them.
import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import type { Skill, SkillLook, SkillWhole } from "@fenir/protocol"
import { headerOf } from "../src/skills/header.ts"
import { fitsNow, needsOf } from "../src/skills/needs.ts"
import { unzip, zipped, type File } from "../src/zip.ts"
import type { Tool } from "../src/answers.ts"
import { app, type Device } from "./app.ts"

const file = (path: string, text: string): File => ({ path, data: Buffer.from(text) })
const md = (name: string, body = "Do it in three steps.", more = "") => `---\nname: ${name}\ndescription: What ${name} is for\n${more}---\n\n${body}\n`
const packed = (files: File[]) => zipped(files).toString("base64")
const most = { files: 200, bytes: 5 * 2 ** 20 }

async function home(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const a = await app(t, o), ana = a.person("Ana", "owner"), fern = a.bot(ana, "Fern"), moss = a.bot(ana, "Moss")
  const add = async (body: object, d: Device = ana): Promise<Skill> => (await a.ok(d, "POST", "/v1/skills", { id: randomUUID(), bots: [fern.id], ...body })).skill
  const get = async (skill: string): Promise<SkillWhole> => (await a.ok(ana, "GET", `/v1/skills/${skill}`)).skill
  const list = async (): Promise<Skill[]> => (await a.ok(ana, "GET", "/v1/skills")).skills
  const files = async (skill: string, room = most): Promise<File[]> => unzip(Buffer.from((await a.ok(ana, "GET", `/v1/skills/${skill}/export`)).zip, "base64"), room)
  const refused = async (method: string, at: string, body: object, why: RegExp, status = 409) => { const r = await a.call(ana, method, at, body); assert.equal(r.status, status, JSON.stringify(r.body)); assert.match(r.body.error, why) }
  return { a, ana, fern, moss, add, get, list, files, refused }
}

describe("a header", () => {
  const cases: [string, string, Record<string, unknown>][] = [
    ["plain", "name: trip\ndescription: Plan a trip", { name: "trip", description: "Plan a trip" }],
    ["with a colon in it", "description: Use it: always", { description: "Use it: always" }],
    ["in double quotes", 'description: "Say \\"hi\\"\\n\\u00fc: # no comment"', { description: 'Say "hi"\nü: # no comment' }],
    ["with all the signs that quotes can hold", 'description: "\\U0001F600 a\\x41\\_b"', { description: "\u{1F600} aA\u00a0b" }],
    ["with its key in quotes", '"name": trip\n\'description\': x', { name: "trip", description: "x" }],
    ["literal, saying how far in it begins", "description: |2+\n  one\n  two\n", { description: "one\ntwo" }],
    ["in single quotes", "description: 'It''s here'", { description: "It's here" }],
    ["in quotes, over two lines", 'description: "one\n  two"', { description: "one two" }],
    ["plain, over several lines", "description: one\n  two\n\n  three\nname: x", { description: "one two\nthree", name: "x" }],
    ["folded", "description: >\n  one\n  two\n\n  three\nname: x", { description: "one two\nthree", name: "x" }],
    ["folded, with a sign", "description: >-\n  one\n  two", { description: "one two" }],
    ["folded, with lines further in", "description: >\n  one\n    - a\n    - b\n  two", { description: "one\n  - a\n  - b\ntwo" }],
    ["literal", "description: |\n  one\n    two\n  three", { description: "one\n  two\nthree" }],
    ["with a comment", "name: trip # mine", { name: "trip" }],
    ["with a # inside a word", "name: c#", { name: "c#" }],
    ["tools in a list", "allowed-tools:\n  - Read\n  - \"Bash(git *)\"", { "allowed-tools": "Read Bash(git *)" }],
    ["tools in a list that isn't further in", "allowed-tools:\n- Read\n- Edit\nname: x", { "allowed-tools": "Read Edit", name: "x" }],
    ["tools in brackets", "allowed-tools: [Read, 'Edit']", { "allowed-tools": "Read Edit" }],
    ["something it doesn't know", "name: x\nmetadata:\n  name: not this\n  version: \"1\"\nlicense: MIT", { name: "x", also: ["metadata", "license"] }],
    ["nothing after the name", "name:\ndescription: x", { description: "x" }],
  ]
  for (const [what, text, want] of cases) test(what, () => {
    for (const end of ["\n", "\r\n"]) assert.deepEqual(headerOf(`---\n${text}\n---\n\nThe body\n`.replaceAll("\n", end)), { also: [], body: "The body", ...want })
  })
  test("none, or one that doesn't end", () => {
    for (const x of ["", "# Title", "---\nname: x\n", "\n---\nname: x\n---\n", "---\nname: x\nab---\n"]) assert.equal(headerOf(x), undefined)
    assert.deepEqual(headerOf("---\n---"), { also: [], body: "" })
    assert.equal(headerOf("\ufeff---\nname: x\n---\na\n---\nb")!.body, "a\n---\nb")
  })
})

test("what a skill needs", () => {
  const now = (tools: string | undefined, text: string, paths: string[], has: string[] = []) => fitsNow(needsOf(tools === undefined ? {} : { "allowed-tools": tools }, text, paths), new Set(has))
  assert.deepEqual(now(undefined, "Just do it", ["SKILL.md", "notes.md"]), { how: "unclear", missing: [] })
  assert.deepEqual(now("Read, Grep", "", ["SKILL.md"]), { how: "ready", missing: [] })
  assert.deepEqual(now(undefined, "", ["SKILL.md", "scripts/run"]), { how: "partly", missing: ["programs"] })
  assert.deepEqual(now(undefined, "Then use the `Bash` tool", ["SKILL.md", "a/fill.py"]), { how: "partly", missing: ["programs"] })
  assert.deepEqual(now("Bash(git add *) WebSearch Write", "", []), { how: "partly", missing: ["make_file", "programs", "search_web"] })
  assert.deepEqual(now("WebSearch", "", [], ["search_web"]), { how: "ready", missing: [] })
  assert.deepEqual(now("mcp__github__issues, Read", "", []), { how: "not-yet", missing: ["mcp__github__issues"] })
  assert.deepEqual(now("Bash(echo $(date)) Read", "", []), { how: "partly", missing: ["programs"] })
  assert.deepEqual(now(undefined, "Run this in `Bash`, then use `Write`", []), { how: "partly", missing: ["make_file", "programs"] })
  assert.deepEqual(now(undefined, "Write a letter. Read it and Edit it.", []), { how: "unclear", missing: [] })
  assert.deepEqual(now(undefined, "Use mcp__my-server__find", []), { how: "partly", missing: ["mcp__my-server__find"] })
  const start = performance.now()
  now("Bash(".repeat(100_000), "`Bash(".repeat(100_000), [])
  assert.ok(performance.now() - start < 1000)
  assert.deepEqual(now(undefined, "If there is one, use mcp__github__issues", []), { how: "partly", missing: ["mcp__github__issues"] })
})

describe("a skill", { tags: ["skill.library"] }, () => {
  test("one that is written in Fenir, asked for twice, is there once", async (t) => {
    const { a, ana, fern, moss, list, get } = await home(t), body = { id: randomUUID(), bots: [fern.id], name: "How we plan a Trip!", description: "Plan a trip\nwith us: \"the\" way", instructions: "1. Ask where\n2. Ask when" }
    const { skill } = await a.ok(ana, "POST", "/v1/skills", body)
    await a.ok(ana, "POST", "/v1/skills", body)
    assert.deepEqual(await list(), [skill])
    assert.deepEqual({ ...skill, created: 0, changed: 0, tokens: 0 }, { id: body.id, name: "how-we-plan-a-trip", description: 'Plan a trip with us: "the" way', origin: "written", bot: null, version: 1, created: 0, changed: 0, off: false, pinned: false, bots: [fern.id], fits: { how: "ready", missing: [] }, tokens: 0, used: { last: null, times: 0, by: [] } })
    assert.match((await get(body.id)).text, /^---\nname: how-we-plan-a-trip\n[^]*\n---\n\n1\. Ask where\n2\. Ask when\n$/)
    const set = async (b: object): Promise<Skill> => (await a.ok(ana, "PATCH", `/v1/skills/${body.id}`, b)).skill
    assert.deepEqual((({ bots, off, pinned, version }) => ({ bots, off, pinned, version }))(await set({ bots: [moss.id, fern.id], off: true })), { bots: [fern.id, moss.id], off: true, pinned: false, version: 1 })
    assert.deepEqual((({ bots, off, pinned }) => ({ bots, off, pinned }))(await set({ pinned: true, bots: [] })), { bots: [], off: true, pinned: true })
    assert.equal((await a.call(ana, "PATCH", `/v1/skills/${body.id}`, { bots: [randomUUID()] })).status, 404)
  })

  test("a folder comes back byte for byte, after 25 changes and a restart, and so does what was imported", async (t) => {
    const { a, ana, add, get, files, refused } = await home(t)
    const first = [file("SKILL.md", md("trip", "First", "metadata:\n  odd: [1, 2]\nlicense: MIT\n").replaceAll("\n", "\r\n")), { path: "assets/pic.png", data: Buffer.from([0, 255, 1, 254, 13, 10]) }, file("references/a b.md", "ü\n"), file("scripts/run.py", "print(1)")]
    const { id } = await add({ zip: packed([...first.map((f) => ({ ...f, path: `trip/${f.path}` })), file("__MACOSX/trip/._SKILL.md", "x"), file("trip/.DS_Store", "x")]) })
    assert.deepEqual(await files(id), first.map((f) => ({ ...f, path: `trip/${f.path}` })))
    for (let n = 2; n <= 26; n++) await a.ok(ana, "PUT", `/v1/skills/${id}`, { was: n - 1, text: md("trip", `Number ${n}`) })
    await a.stop()
    await a.start()
    const now = await get(id)
    assert.deepEqual([now.version, now.origin, now.versions.map((v) => v.version)], [26, "imported", [...Array.from({ length: 20 }, (_, i) => 26 - i), 1]])
    assert.deepEqual(await files(id), [file("trip/SKILL.md", md("trip", "Number 26")), ...first.slice(1).map((f) => ({ ...f, path: `trip/${f.path}` }))])
    // What didn't change is there once, and nothing is left of versions that are gone.
    assert.equal(a.db(ana).prepare("SELECT count(*) AS n FROM skill_files").get()!.n, 24)
    assert.equal((await a.call(ana, "GET", `/v1/skills/${id}/file?path=SKILL.md&version=5`)).status, 404)
    assert.match((await a.ok(ana, "GET", `/v1/skills/${id}/file?path=SKILL.md&version=1`)).text, /First/)
    assert.deepEqual([(await a.ok(ana, "GET", `/v1/skills/${id}/file?path=assets/pic.png`)).text, (await a.ok(ana, "GET", `/v1/skills/${id}/file?path=references/a%20b.md`)).text], [null, "ü\n"])
    await a.ok(ana, "POST", `/v1/skills/${id}/back`, { version: 1, was: 26 })
    assert.deepEqual([(await get(id)).version, await files(id)], [27, first.map((f) => ({ ...f, path: `trip/${f.path}` }))])
    // Asked again because the answer was lost, it doesn't undo what came after.
    await a.ok(ana, "POST", `/v1/skills/${id}/back`, { version: 1, was: 26 })
    assert.equal((await get(id)).version, 27)
    await a.ok(ana, "PUT", `/v1/skills/${id}`, { was: 27, text: md("trip", "Newer") })
    await refused("POST", `/v1/skills/${id}/back`, { version: 1, was: 26 }, /changed somewhere else/)
    assert.match((await get(id)).text, /Newer/)
  })

  test("what the person writes over an imported one leaves the rest of its header", async (t) => {
    const { a, ana, add, get } = await home(t), { id } = await add({ zip: packed([file("SKILL.md", "---\nname: Big Trip\ndescription: >\n  Old\n  one\nlicense: MIT\n---\nOld text")]) })
    await a.ok(ana, "PUT", `/v1/skills/${id}`, { was: 1, name: "Big Trip", description: "New: one", instructions: "New text" })
    assert.equal((await get(id)).text, "---\nname: Big Trip\ndescription: \"New: one\"\nlicense: MIT\n---\n\nNew text\n")
    await a.ok(ana, "PUT", `/v1/skills/${id}`, { was: 2, name: "trip", description: "New: one", instructions: "New text" })
    assert.deepEqual([(await get(id)).name, (await get(id)).origin], ["trip", "imported"])
  })

  test("a card number with one group on each line is told by its first line", async (t) => {
    const { a, ana } = await home(t), zip = packed([file("SKILL.md", "---\nname: pay\ndescription: Pays\n---\nThe card:\n4111\n1111\n1111\n1111\nThat is all")])
    assert.deepEqual((await a.ok(ana, "POST", "/v1/skills/look", { zip })).look.secrets, [{ path: "SKILL.md", line: 6 }])
  })

  test("two devices change the same version: the second loses nothing", async (t) => {
    const { a, ana, add, get, refused } = await home(t), { id } = await add({ text: md("trip") }), at = `/v1/skills/${id}`
    for (let i = 0; i < 2; i++) assert.equal((await a.ok(ana, "PUT", at, { was: 1, text: md("trip", "Mine") })).skill.version, 2) // asked again, since the answer was lost
    await refused("PUT", at, { was: 1, text: md("trip", "Theirs") }, /changed somewhere else/)
    assert.match((await get(id)).text, /Mine/)
    assert.equal((await a.call(ana, "PUT", at, { text: md("trip", "Theirs") })).status, 400)
  })

  test("no bot has two of one name", async (t) => {
    const { a, ana, fern, moss, add, refused } = await home(t), one = await add({ text: md("trip") }), other = await add({ zip: packed([file("SKILL.md", md("Trip"))]), bots: [moss.id] })
    await refused("POST", "/v1/skills", { id: randomUUID(), bots: [moss.id, fern.id], zip: packed([file("SKILL.md", md("TRIP"))]) }, /already has a skill called/)
    await refused("PATCH", `/v1/skills/${one.id}`, { bots: [fern.id, moss.id] }, /Moss already has/)
    const third = await add({ text: md("tour") })
    await refused("PUT", `/v1/skills/${third.id}`, { was: 1, text: md("trip") }, /Fern already has/)
    const look: SkillLook = (await a.ok(ana, "POST", "/v1/skills/look", { zip: packed([file("SKILL.md", md("trip"))]) })).look
    assert.deepEqual(look.taken, [fern.id, moss.id])
    await a.ok(ana, "DELETE", `/v1/skills/${other.id}`)
    await a.ok(ana, "PATCH", `/v1/skills/${one.id}`, { bots: [fern.id, moss.id] })
  })

  test("what is written here keeps the standard's names, and what doesn't fit is refused whole", async (t) => {
    const { a, ana, add, refused } = await home(t), one = (files: File[]) => ({ id: randomUUID(), bots: [], zip: packed(files) }), main = file("SKILL.md", md("trip"))
    for (const name of ["My Trip", "a--b", "-a"]) await refused("POST", "/v1/skills", { id: randomUUID(), bots: [], text: md(name) }, /small letters/)
    await refused("POST", "/v1/skills", one([main, file("assets", "x"), file("Assets/icon.png", "x")]), /twice/)
    await refused("POST", "/v1/skills", one([main, file("x".repeat(301), "x")]), /at most 300/)
    await refused("POST", "/v1/skills", { id: randomUUID(), bots: [], files: [{ path: "../SKILL.md", data: main.data.toString("base64") }] }, /path can't be used/)
    assert.equal((await a.call(ana, "POST", "/v1/skills", { id: randomUUID(), bots: [], files: [{ path: "SKILL.md", data: "YWJjZ" }] })).status, 400)
    // The longest path that fits comes back from an export too.
    const { id } = await add(one([main, file("y".repeat(300), "x")])), { zip } = await a.ok(ana, "GET", `/v1/skills/${id}/export`)
    assert.equal((await add({ zip })).name, "trip")
  })

  test("an import is looked at before anything is saved", async (t) => {
    const { a, ana, add, list, refused } = await home(t)
    const files = [file("SKILL.md", md("mail", "Send it.\nThe password: hunter2-secret\n", "compatibility: Needs a mail program\nlicense: MIT\nallowed-tools: Bash Read\n")), file("run.sh", "echo hi"), file("two.md", "a\nThe card is 4111 1111\n1111 1111\n")], asked = { files: files.map((f) => ({ path: f.path, data: f.data.toString("base64") })) }
    const { look } = await a.ok(ana, "POST", "/v1/skills/look", asked)
    assert.deepEqual({ ...look, text: "", tokens: 0 }, { name: "mail", description: "What mail is for", text: "", compatibility: "Needs a mail program", also: ["license"], files: [{ path: "SKILL.md", size: files[0]!.data.length }, { path: "run.sh", size: 7 }, { path: "two.md", size: files[2]!.data.length }], fits: { how: "partly", missing: ["programs"] }, tokens: 0, secrets: [{ path: "SKILL.md", line: 10 }, { path: "two.md", line: 2 }], taken: [] })
    assert.deepEqual(await list(), [])
    await refused("POST", "/v1/skills", { id: randomUUID(), bots: [], ...asked }, /Line 10 of SKILL\.md looks like a password/, 422)
    assert.deepEqual(await list(), [])
    assert.equal((await add({ ...asked, anyway: true })).origin, "imported")
  })

  test("what can't be a skill says why, and saves nothing", async (t) => {
    const { a, ana, fern, list, refused } = await home(t), id = randomUUID(), zip = (...files: File[]) => ({ id, bots: [fern.id], zip: packed(files) })
    for (const [body, why] of [
      [zip(file("README.md", "x")), /no SKILL\.md/], [zip(file("a/SKILL.md", md("a")), file("b/SKILL.md", md("b"))), /no SKILL\.md/], [zip(file("SKILL.md", "# Hi")), /no header/], [zip(file("SKILL.md", "---\nname: x\n---\n")), /no description/],
      [zip(file("SKILL.md", "---\ndescription: x\n---\n")), /doesn't say a name/], [zip(file("SKILL.md", md("x".repeat(65)))), /at most 64/], [zip({ path: "SKILL.md", data: Buffer.from([0xff, 0xfe, 0]) }), /isn't a text/], [zip(file("../SKILL.md", md("a"))), /path can't be used/],
      [zip(file("SKILL.md", md("a")), { path: "big", data: Buffer.alloc(6 * 2 ** 20) }), /larger than 5 MB/], [{ id, bots: [fern.id], zip: "aGVsbG8=" }, /isn't a zip/], [{ id, bots: [fern.id], name: "x", description: "y", instructions: " " }, /needs instructions/],
      [{ id, bots: [fern.id], files: [{ path: "SKILL.md", data: Buffer.from(md("a")).toString("base64") }, { path: "skill.md", data: "" }] }, /twice/],
    ] as [object, RegExp][]) await refused("POST", "/v1/skills", body, why)
    for (const body of [{}, { zip: 1 }, { zip: "%%" }, { files: [{}] }, { text: md("a") }]) assert.equal((await a.call(ana, "POST", "/v1/skills", { id, ...body })).status, 400)
    assert.deepEqual(await list(), [])
  })

  test("the owner lets skills be larger and keeps more or fewer versions, and what is there stays", { tags: ["skill.library"] }, async (t) => {
    const { a, ana, add, get, files, refused } = await home(t), ben = a.person("Ben"), set = (o: object, d = ana) => a.call(d, "PUT", "/v1/skill-limits", o), none = { files: null, mb: null, versions: null }
    const large = [file("SKILL.md", md("large")), { path: "a.bin", data: randomBytes(5 * 2 ** 20) }, ...Array.from({ length: 250 }, (_, i) => file(`n/${i}.md`, "x"))], whole = { zip: packed(large) }
    await refused("POST", "/v1/skills/look", whole, /more than 200 files/)
    assert.deepEqual([(await set(none, ben)).status, (await set({ ...none, versions: 1 })).status, (await set({ ...none, mb: 51 })).status], [409, 400, 400])
    assert.deepEqual((await set(none)).body, none)
    const { id } = await add(whole), other = a.bot(ben, "Ivy")
    await add({ ...whole, bots: [other.id] }, ben) // it holds for everyone
    for (let n = 2; n <= 25; n++) await a.ok(ana, "PUT", `/v1/skills/${id}`, { was: n - 1, text: md("large", `Number ${n}`) })
    assert.equal((await get(id)).versions.length, 25)
    // Less again, also after a restart. The large one can still be changed and put back, and no other one comes in.
    const again = { id: randomUUID(), bots: [], files: Array.from({ length: 12 }, (_, i) => ({ path: i ? `${i}.md` : "SKILL.md", data: Buffer.from(i ? "x" : md("twelve")).toString("base64") })) }
    await a.ok(ana, "POST", "/v1/skills", again)
    await set({ files: 10, mb: 1, versions: 2 })
    assert.equal((await a.ok(ana, "POST", "/v1/skills", again)).skill.id, again.id) // an app that heard no answer
    const his = await a.call(ben, "POST", "/v1/skills", again) // her ID says nothing to him
    assert.deepEqual([his.status, his.body.skill, /at most 10 files/.test(his.body.error)], [409, undefined, true])
    await refused("POST", "/v1/skills", { ...again, id: randomUUID() }, /at most 10 files/)
    await a.stop()
    await a.start()
    assert.deepEqual(await a.ok(ben, "GET", "/v1/skill-limits"), { files: 10, mb: 1, versions: 2 })
    assert.equal((await get(id)).versions.length, 25)
    await a.ok(ana, "PUT", `/v1/skills/${id}`, { was: 25, text: md("large", "Number 26") })
    assert.deepEqual((await get(id)).versions.map((v) => v.version), [...Array.from({ length: 24 }, (_, i) => 26 - i), 1]) // only the oldest made room
    await a.ok(ana, "POST", `/v1/skills/${id}/back`, { version: 1, was: 26 })
    assert.equal((await files(id, { files: 300, bytes: 2 ** 24 })).length, 252)
    await refused("PUT", `/v1/skills/${id}`, { was: 27, zip: packed([large[0]!, ...large.slice(2, 12)]) }, /more than 10 files/)
    await refused("POST", "/v1/skills", { id: randomUUID(), bots: [], files: [{ path: "SKILL.md", data: Buffer.from(md("b")).toString("base64") }, { path: "b.bin", data: Buffer.alloc(2 ** 20).toString("base64") }] }, /at most 1 MB/)
    // Nobody who isn't signed in has the server read that much, and they hear why.
    assert.equal((await a.call(undefined, "POST", "/v1/skills/look", whole)).status, 401)
  })

  test("it becomes available once Fenir has the tool", async (t) => {
    const make: Tool = { name: "make_file", description: "", input: { type: "object" }, async run() { return { text: "" } } }, tools: Tool[] = []
    const { a, add, list } = await home(t, { tools: () => tools })
    await add({ text: md("news", "Look", "allowed-tools: Write\n") })
    assert.deepEqual((await list())[0]!.fits, { how: "partly", missing: ["make_file"] })
    await a.stop()
    tools.push(make)
    await a.start()
    assert.deepEqual((await list())[0]!.fits, { how: "ready", missing: [] })
  })

  test("a deleted one leaves nothing, and doesn't come back", async (t) => {
    const { a, ana, fern, list, refused } = await home(t), id = randomUUID(), body = { id, bots: [fern.id], text: md("trip", "The zanzibar route") }
    await a.ok(ana, "POST", "/v1/skills", body)
    await a.ok(ana, "PUT", `/v1/skills/${id}`, { was: 1, text: md("trip", "The quixotic route") })
    await a.ok(ana, "DELETE", `/v1/skills/${id}`)
    assert.deepEqual(await list(), [])
    await refused("POST", "/v1/skills", body, /was deleted/)
    const dir = path.join(a.dir, "spaces", ana.space), all = Buffer.concat(fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f)))).toString("latin1")
    for (const word of ["zanzibar", "quixotic"]) assert.ok(!all.includes(word), word)
  })

  test("a bot that is deleted takes what it made, unless another one has that too", async (t) => {
    const { a, ana, fern, moss, add, list } = await home(t), [own, shared, mine] = [await add({ text: md("own") }), await add({ text: md("shared"), bots: [fern.id, moss.id] }), await add({ text: md("mine") })]
    a.db(ana).prepare("UPDATE skills SET origin = 'bot', bot = ? WHERE id IN (?, ?)").run(fern.id, own.id, shared.id)
    await a.ok(ana, "DELETE", `/v1/bots/${fern.id}`, { name: "Fern" })
    assert.deepEqual((await list()).map((s) => [s.id, s.bots]), [[mine.id, []], [shared.id, [moss.id]]])
  })
})
