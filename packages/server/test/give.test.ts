// What a bot gives its person from the folder of its commands, with a real runner and its live connection.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import type { Did } from "@fenir/protocol"
import { clip } from "../../../e2e/clips.ts"
import { openAsks } from "../../runner/src/asks.ts"
import { openDesks } from "../../runner/src/desks.ts"
import { openJobs } from "../../runner/src/jobs.ts"
import { runLoop } from "../../runner/src/loop.ts"
import { openRecords } from "../../runner/src/records.ts"
import { homeFolder, until, windows } from "../../runner/test/helpers.ts"
import { codeOf } from "../src/long/store.ts"
import { openPairing } from "../src/pairing.ts"
import { app } from "./app.ts"

type Made = Extract<Did, { kind: "made" }>
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGNgYPgPR3AWADvkBfs1Bb8VAAAAAElFTkSuQmCC", "base64")

async function home(t: TestContext) {
  const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), bot = (await a.bots(ana))[0]!, chat = await a.chat(ana, bot.id)
  const pairing = openPairing(a.server), secret = pairing.handOver("local"), dir = homeFolder(t), desks = openDesks({ dir }), records = openRecords(path.join(dir, "records")), closing = new AbortController()
  pairing.local(ana.person, "home", process.platform, "local")
  a.db(ana).prepare("UPDATE bots SET commands = 'trusted'").run()
  const loop = runLoop({ address: a.base, secret, records, closing: closing.signal, log: () => {} }), asks = openAsks({ address: a.base, secret, can: { jobs: openJobs({ dir, records, desks }).doing } })
  t.after(async () => { closing.abort(); await loop; await asks.close(); await desks.close() })
  const run = async (input: object, of = chat): Promise<string> => { a.ai.next.push({ name: "run", input }); await a.send(ana, of, "Go on"); return (await a.answered(ana, of)).text }
  const made = async (of = chat): Promise<Made[]> => (await a.messages(ana, of)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).filter((d) => d.kind === "made")
  const work = path.join(dir, "jobs", ana.space, chat, "work")
  return { a, ana, bot, chat, run, made, work, dir, get: (id: string, what = "content") => fetch(`${a.base}/v1/files/${id}/${what}`, { headers: { authorization: `Bearer ${ana.secret}` } }) }
}

describe("a file from a bot's folder", { tags: ["file.give"] }, () => {
  test("it comes once the command ended well, and shows what it is", async (t) => {
    const h = await home(t)
    await h.run({ command: "echo begun" })
    for (const [name, data] of [["chart.png", png], ["talk.mp4", clip("clip.mp4")], ["odd.bin", Buffer.from([1, 0, 2, 0, 3])]] as const) fs.writeFileSync(path.join(h.work, name), data)
    fs.mkdirSync(path.join(h.work, "out"))
    const text = await h.run({ command: windows ? "Set-Content out/notes.txt 'two cups'" : "echo two cups > out/notes.txt", give: ["chart.png", "talk.mp4", "odd.bin", "out/notes.txt", "gone.txt"] })
    assert.match(text, /^exit 0\n\(it printed nothing\)\nGiven: f-[0-9a-f]{8}, "chart\.png", \d+ bytes\. The person sees it below your answer\.\nGiven: .*talk\.mp4.*, where they can play it\.\nGiven: .*odd\.bin.*\nGiven: .*"notes\.txt".*\nNot given: "gone\.txt"\. There is no file "gone\.txt" in this chat's folder\.$/)
    const [chart, talk, odd, notes, ...none] = await h.made()
    assert.deepEqual([none, chart!.name, chart!.folder, chart!.type, chart!.wide, chart!.high, talk!.type, talk!.wide, odd!.type, notes!.type], [[], "chart.png", true, "image/png", 3, 2, "video/mp4", undefined, "application/octet-stream", "text/plain"])
    assert.deepEqual(Buffer.from(await (await h.get(chart!.file)).arrayBuffer()), png)
    const shown = await h.get(chart!.file, "picture")
    assert.deepEqual([shown.headers.get("content-type"), Buffer.from(await shown.arrayBuffer())], ["image/png", png])
    assert.deepEqual(Buffer.from(await (await h.get(talk!.file)).arrayBuffer()), clip("clip.mp4"))
    assert.equal((await h.get(odd!.file, "picture")).status, 404)
    // The bot can read it again later, also from another chat, and as what someone else wrote.
    h.a.ai.next.push({ name: "read", input: { what: /(f-[0-9a-f]{8}), "notes/.exec(text)![1]! } })
    await h.a.send(h.ana, h.chat, "Read it")
    assert.match((await h.a.answered(h.ana, h.chat)).text, /<outside>[^]*two cups/)
    await h.a.ok(h.ana, "POST", `/v1/chats/${h.chat}/messages`, { id: randomUUID(), text: "Look again", files: [chart!.file] })
    await h.a.answered(h.ana, h.chat)
    const again = (await h.a.messages(h.ana, h.chat)).flatMap((m) => (m.from === "person" ? m.files ?? [] : []))[0] as { wide?: number }
    assert.equal(again.wide, 3)
    await h.a.ok(h.ana, "DELETE", `/v1/files/${chart!.file}`)
    assert.deepEqual((await h.made())[0], { kind: "made", file: chart!.file, name: null, size: 0, source: null })
  })

  test("not after one that failed, unless the bot gives it then", async (t) => {
    const h = await home(t)
    assert.match(await h.run({ command: windows ? "Set-Content half.txt x; exit 2" : "echo x > half.txt; exit 2", give: ["half.txt"] }), /^exit 2\n[^]*No file was given, since it didn't end well/)
    assert.deepEqual(await h.made(), [])
    assert.match(await h.run({ give: ["half.txt"] }), /^Given: /)
    assert.equal((await h.made()).length, 1)
  })

  test("nothing from outside the folder, by whatever way", { tags: ["household.isolation"] }, async (t) => {
    const h = await home(t), other = await h.a.chat(h.ana, h.bot.id), secret = path.join(h.dir, "secret.txt"), names = ["../../../../secret.txt", secret, "door/secret.txt", "."]
    assert.match(await h.run({ give: ["a.txt"] }), /no command has run in it/)
    await h.run({ command: "echo begun" })
    await h.run({ command: windows ? "Set-Content mine.txt other" : "echo other > mine.txt" }, other)
    fs.writeFileSync(secret, "a secret")
    fs.symlinkSync(h.dir, path.join(h.work, "door"), windows ? "junction" : "dir")
    names.push(`../../${other}/work/mine.txt`)
    const ben = h.a.person("Ben", "member"), theirs = path.join(h.dir, "jobs", ben.space, other, "work")
    fs.mkdirSync(theirs, { recursive: true })
    fs.writeFileSync(path.join(theirs, "theirs.txt"), "Ben's")
    names.push(`../../../${ben.space}/${other}/work/theirs.txt`, path.join(theirs, "theirs.txt"))
    if (!windows) {
      fs.symlinkSync(secret, path.join(h.work, "link.txt"))
      fs.linkSync(secret, path.join(h.work, "second.txt"))
      execFileSync("mkfifo", [path.join(h.work, "pipe")])
      names.push("link.txt", "second.txt", "pipe")
    }
    for (const name of names) assert.match(await h.run({ give: [name] }), /^Not given: /, name)
    assert.match(await h.run({ give: ["door"] }), /There is no file "door"/) // and not that it is a folder
    assert.deepEqual(await h.made(), [])
    fs.writeFileSync(path.join(h.work, "own.txt"), "fine")
    if (!windows) fs.symlinkSync("own.txt", path.join(h.work, "latest.txt"))
    assert.match(await h.run({ give: [windows ? "own.txt" : "latest.txt"] }), /^Given: /)
  })

  test("nothing from outside either while a command changes the folder", { tags: ["household.isolation"], timeout: 120_000 }, async (t) => {
    const h = await home(t), out = path.join(h.dir, "out"), [sub, own, link] = ["sub", "own", "link"].map((n) => path.join(h.work, n)) as [string, string, string]
    await h.run({ command: "echo begun" })
    for (const [dir, text] of [[out, "a secret"], [sub, "fine"]] as const) { fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, "x.txt"), text) }
    fs.symlinkSync(out, link, windows ? "junction" : "dir")
    // The folder is there by turns, and a link to another that has a file of that name.
    const change = spawn(process.execPath, ["-e", "const fs = require('fs'), [sub, own, link] = process.argv.slice(1), go = (a, b) => { try { fs.renameSync(a, b) } catch {} }; for (;;) { go(sub, own); go(link, sub); go(sub, link); go(own, sub) }", sub, own, link], { stdio: "ignore" })
    try { for (let i = 0; i < 6; i++) await h.run({ give: Array.from({ length: 50 }, () => "sub/x.txt") }) } finally { change.kill("SIGKILL") }
    for (const f of await h.made()) assert.equal(await (await h.get(f.file!)).text(), "fine")
    await until("it to stop", () => change.signalCode !== null || change.exitCode !== null)
  })

  test("nothing if the folder itself leads elsewhere", { tags: ["household.isolation"] }, async (t) => {
    const h = await home(t), out = path.join(h.dir, "out")
    await h.run({ command: "echo begun" })
    fs.mkdirSync(out)
    fs.writeFileSync(path.join(out, "x.txt"), "a secret")
    fs.rmSync(h.work, { recursive: true, maxRetries: 5 })
    fs.symlinkSync(out, h.work, windows ? "junction" : "dir")
    assert.match(await h.run({ give: ["x.txt"] }), /^Not given: "x\.txt"\. There is no file/)
    assert.deepEqual(await h.made(), [])
  })

  test("what is too large is told before it is copied, with the way to get it", async (t) => {
    const h = await home(t), set = (sql: string, ...x: (string | number)[]) => h.a.server.db.prepare(sql).run(...x)
    await h.run({ command: "echo begun" })
    fs.writeFileSync(path.join(h.work, "big.bin"), Buffer.alloc(30 * 2 ** 20))
    set("INSERT INTO file_limits (person, bytes) VALUES (?, ?)", h.ana.person, 1000)
    assert.match(await h.run({ give: ["big.bin"] }), /^Not given: "big\.bin"\. There is no room left for this person's files/)
    set("DELETE FROM file_limits")
    await h.a.ok(h.ana, "PUT", "/v1/space", { largest: { file: 25 * 2 ** 20, media: 25 * 2 ** 20 } })
    assert.match(await h.run({ give: ["big.bin"] }), /^Not given: "big\.bin"\. This file is too large\. One can have up to 25 MB here, which the owner of this Fenir can change in Settings, under Room for files\. Otherwise give it in parts/)
    assert.deepEqual(await h.made(), [])
  })

  test("a computer that isn't connected doesn't hide a file that another has", async (t) => {
    const h = await home(t), db = h.a.db(h.ana), { code } = await h.a.ok(h.ana, "POST", "/v1/runners/code"), away = await h.a.ok(h.ana, "POST", "/v1/pair", { code, name: "away", platform: "linux" }) as { runner: string }
    await h.run({ command: "echo begun" })
    db.prepare("INSERT INTO commands (id, runner, person, created, command, state) VALUES ('c-away', ?, ?, ?, ?, 'settled')").run(away.runner, h.ana.person, Date.now() + 60_000, JSON.stringify({ job: h.chat }))
    fs.writeFileSync(path.join(h.work, "own.txt"), "fine")
    assert.match(await h.run({ give: ["own.txt"] }), /^Given: /)
    assert.match(await h.run({ give: ["gone.txt"] }), /^Not given: "gone\.txt"\. There is no file "gone\.txt" in this chat's folder\. This chat also has one on a computer that isn't connected\./)
  })

  test("with a command it comes from the computer that ran it", async (t) => {
    const h = await home(t), db = h.a.db(h.ana), { code } = await h.a.ok(h.ana, "POST", "/v1/runners/code"), two = await h.a.ok(h.ana, "POST", "/v1/pair", { code, name: "two", platform: "linux" }) as { runner: string; secret: string }
    await h.run({ command: "echo begun" })
    fs.writeFileSync(path.join(h.work, "report.txt"), "the first's")
    const other = openAsks({ address: h.a.base, secret: two.secret, can: { jobs: async (_space, _what, { part }) => { await part({ size: 3 }); await part(Buffer.from("two").toString("base64")) } } }), first = db.prepare("SELECT id FROM commands").get()!.id as string
    t.after(() => other.close())
    db.prepare("INSERT INTO commands (id, runner, person, created, command, state) VALUES ('c-two', ?, ?, ?, ?, 'settled')").run(two.runner, h.ana.person, Date.now() + 60_000, JSON.stringify({ job: h.chat }))
    const last = async () => await (await h.get((await h.made()).at(-1)!.file!)).text()
    await until("the other to be there", async () => { await h.run({ give: ["report.txt"] }); return await last() === "two" })
    assert.match(await h.run({ code: codeOf(first), give: ["report.txt"] }), /\nGiven: /)
    assert.equal(await last(), "the first's")
  })

  test("a large one is there to be saved, also among many, and an empty one is given too", async (t) => {
    const h = await home(t), files = path.join(path.dirname(h.a.server.fileOf(h.a.server.access(h.ana.person, h.ana.space))), "files")
    await h.run({ command: "echo begun" })
    fs.writeFileSync(path.join(h.work, "big.bin"), Buffer.alloc(26 * 2 ** 20))
    fs.writeFileSync(path.join(h.work, "empty.txt"), "")
    const sound = clip("voice.wav")
    fs.writeFileSync(path.join(h.work, "long.wav"), Buffer.concat([sound, Buffer.alloc(26 * 2 ** 20)]))
    const many = Array.from({ length: 12 }, (_, i) => `page-${i}.txt`)
    for (const name of many) fs.writeFileSync(path.join(h.work, name), name)
    const text = await h.run({ give: ["big.bin", "empty.txt", "long.wav", ...many] })
    assert.match(text, /^Given: [^\n]*"big\.bin", 27262976 bytes[^\n]*\nGiven: [^\n]*"empty\.txt", 0 bytes[^\n]*\nGiven: .*long\.wav/)
    const all = await h.made()
    assert.deepEqual(all.slice(0, 3).map((f) => [f.name, f.type, f.size]), [["big.bin", "application/octet-stream", 26 * 2 ** 20], ["empty.txt", "text/plain", 0], ["long.wav", "audio/wav", sound.length + 26 * 2 ** 20]])
    assert.deepEqual(all.slice(3).map((f) => f.name), many)
    assert.equal(fs.readdirSync(files).filter((f) => !f.includes(".")).length, 15)
  })
})

describe("a file of the person in the bot's folder", { tags: ["file.take"] }, () => {
  async function adds(h: Awaited<ReturnType<typeof home>>, name: string, bytes: Buffer, as = h.ana): Promise<string> {
    const id = randomUUID()
    await h.a.ok(as, "POST", "/v1/files", { id, name, size: bytes.length })
    for (let at = 0; at < bytes.length; at += 2 ** 20) await fetch(`${h.a.base}/v1/files/${id}/bytes?at=${at}`, { method: "PUT", headers: { connection: "close", authorization: `Bearer ${as.secret}` }, body: bytes.subarray(at, at + 2 ** 20) as unknown as string })
    await until("the file", async () => (await h.a.ok(as, "GET", `/v1/files/${id}`)).file.state === "ready")
    return id
  }
  const list = windows ? "Get-ChildItem -Name" : "ls", sends = (h: Awaited<ReturnType<typeof home>>, files: string[]) => h.a.ok(h.ana, "POST", `/v1/chats/${h.chat}/messages`, { id: randomUUID(), text: "Use these", files }).then(() => h.a.answered(h.ana, h.chat))

  test("it is there before the command runs, whole, whatever kind it is, and never in place of another", async (t) => {
    const h = await home(t), data = Buffer.alloc(1_300_000, Buffer.from([0, 1, 2, 250, 7])), odd = await adds(h, "odd: 1/2.bin", data), empty = await adds(h, "empty.dat", Buffer.alloc(0))
    await sends(h, [odd, empty])
    const first = await h.run({ command: list, take: [codeOf(odd), "empty.dat"] })
    assert.match(first, /^"odd: 1\/2\.bin" is called "odd_ 1_2\.bin" in the folder\.\n\nexit 0/)
    assert.deepEqual(fs.readdirSync(h.work).sort(), ["empty.dat", "odd_ 1_2.bin"])
    assert.deepEqual(fs.readFileSync(path.join(h.work, "odd_ 1_2.bin")), data)
    // The same again is the same one. Another under its name gets its own.
    await h.run({ command: list, take: [codeOf(odd)] })
    fs.writeFileSync(path.join(h.work, "empty.dat"), "the bot's own")
    assert.match(await h.run({ command: list, take: ["empty.dat"] }), /is called "empty \(2\)\.dat"/)
    assert.match(await h.run({ command: `${list} empty.dat; echo ran`, take: ["empty.dat"] }), /Nothing ran\. "empty\.dat" is called "empty \(2\)\.dat"/)
    assert.deepEqual([fs.readdirSync(h.work).sort(), fs.readFileSync(path.join(h.work, "empty.dat"), "utf8")], [["empty (2).dat", "empty.dat", "odd_ 1_2.bin"], "the bot's own"])
    assert.deepEqual(fs.readdirSync(path.join(h.work, "..", "tmp")).filter((n) => /^[0-9a-f-]{36}$/.test(n)), []) // the box has files of its own there
  })

  test("none that the bot wasn't given, and nothing runs then", { tags: ["household.isolation"] }, async (t) => {
    const h = await home(t), ben = h.a.person("Ben", "member"), theirs = await adds(h, "theirs.txt", Buffer.from("Ben's"), ben), own = await adds(h, "own.txt", Buffer.from("Ana's"))
    for (const what of [codeOf(theirs), "theirs.txt", codeOf(own), "own.txt", "../own.txt"]) assert.match(await h.run({ command: list, take: [what] }), /You have no file with the code or name/, what)
    assert.equal(fs.existsSync(h.work), false)
    await sends(h, [own])
    const moss = await h.a.chat(h.ana, h.a.bot(h.ana, "Moss").id)
    h.a.db(h.ana).prepare("UPDATE bots SET commands = 'trusted'").run()
    assert.match(await h.run({ command: list, take: [codeOf(own)] }, moss), /You have no file/)
    assert.match(await h.run({ take: [codeOf(own)] }), /goes with a command/)
    assert.match(await h.run({ command: list, take: [codeOf(own)] }), /own\.txt/)
  })

  test("it goes with the chat", async (t) => {
    const h = await home(t), id = await adds(h, "a.txt", Buffer.from("A"))
    await sends(h, [id])
    await h.run({ command: list, take: [codeOf(id)] })
    assert.ok(fs.existsSync(h.work))
    h.a.db(h.ana).prepare("DELETE FROM commands").run() // as if it had never begun
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${h.chat}`)
    await until("its folder to go", () => !fs.existsSync(h.work))
  })
})
