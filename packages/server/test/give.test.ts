// What a bot gives its person from the folder of its commands, with a real runner and its live connection.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import type { Did } from "@fenir/protocol"
import { clip } from "../../../e2e/clips.ts"
import { openAsks } from "../../runner/src/asks.ts"
import { openJobs } from "../../runner/src/jobs.ts"
import { runLoop } from "../../runner/src/loop.ts"
import { openRecords } from "../../runner/src/records.ts"
import { folder, windows } from "../../runner/test/helpers.ts"
import { openPairing } from "../src/pairing.ts"
import { app } from "./app.ts"

type Made = Extract<Did, { kind: "made" }>
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGNgYPgPR3AWADvkBfs1Bb8VAAAAAElFTkSuQmCC", "base64")

async function home(t: TestContext) {
  const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), bot = (await a.bots(ana))[0]!, chat = await a.chat(ana, bot.id)
  const pairing = openPairing(a.server), secret = pairing.handOver("local"), dir = folder(t), records = openRecords(path.join(dir, "records")), closing = new AbortController()
  pairing.local(ana.person, "home", process.platform, "local")
  a.db(ana).prepare("UPDATE bots SET commands = 'trusted'").run()
  const loop = runLoop({ address: a.base, secret, records, closing: closing.signal, log: () => {} }), asks = openAsks({ address: a.base, secret, can: { jobs: openJobs({ dir, records }).doing } })
  t.after(async () => { closing.abort(); await loop; await asks.close() })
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

  test("nothing from outside the folder, by whatever way", { tags: ["person.apart"] }, async (t) => {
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

  test("a large one is there to be saved, also among many, and one that is empty isn't kept", async (t) => {
    const h = await home(t), files = path.join(path.dirname(h.a.server.fileOf(h.a.server.access(h.ana.person, h.ana.space))), "files")
    await h.run({ command: "echo begun" })
    fs.writeFileSync(path.join(h.work, "big.bin"), Buffer.alloc(26 * 2 ** 20))
    fs.writeFileSync(path.join(h.work, "empty.txt"), "")
    const sound = clip("voice.wav")
    fs.writeFileSync(path.join(h.work, "long.wav"), Buffer.concat([sound, Buffer.alloc(26 * 2 ** 20)]))
    const many = Array.from({ length: 12 }, (_, i) => `page-${i}.txt`)
    for (const name of many) fs.writeFileSync(path.join(h.work, name), name)
    const text = await h.run({ give: ["big.bin", "empty.txt", "long.wav", ...many] })
    assert.match(text, /^Given: [^\n]*"big\.bin", 27262976 bytes[^\n]*\nNot given: "empty\.txt"\. It is empty\.\nGiven: .*long\.wav/)
    const all = await h.made()
    assert.deepEqual(all.slice(0, 2).map((f) => [f.name, f.type, f.size]), [["big.bin", "application/octet-stream", 26 * 2 ** 20], ["long.wav", "audio/wav", sound.length + 26 * 2 ** 20]])
    assert.deepEqual(all.slice(2).map((f) => f.name), many)
    assert.equal(fs.readdirSync(files).filter((f) => !f.includes(".")).length, 14)
  })
})
