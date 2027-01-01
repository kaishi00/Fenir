// What is said in recordings: as text for bots, and in the person's own message when they spoke it themselves. A stand-in
// hears what the test says. The real programs are tried in scripts/hear.ts, since they have to be fetched.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import { createServer } from "node:http"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { createHash } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import { parseFile, parseHearing, type KeptFile, type Message } from "@fenir/protocol"
import { clip as media } from "../../../e2e/clips.ts"
import { until } from "../../runner/test/helpers.ts"
import type { Hears, Options, Said } from "../src/heard/hearing.ts"
import { app, type Device } from "./app.ts"

type Hearing = { languages: string[]; done: (part: number) => void; end: PromiseWithResolvers<Said>; signal: AbortSignal }
/** Hears nothing by itself. Each recording waits in `all` until the test says what is in it. */
function ears() {
  const all: Hearing[] = [], opened: string[] = [], state = { silent: false, stills: [] as { at: number; wide: number; high: number; size: number }[] }
  const hears: Hears = {
    languages: ["en", "yue", "de"], needs: () => [],
    hear(_, sound, languages, signal, done) { assert.ok(fs.existsSync(sound)); const end = Promise.withResolvers<Said>(); signal.addEventListener("abort", () => end.reject(signal.reason)); all.push({ languages, done, end, signal }); return end.promise },
  }
  const o: Options = { first: true, hears, opens: { needs: [], async open(_, from, to) { opened.push(from); fs.writeFileSync(to, "sound"); return !state.silent }, async look(_, from, to) { fs.writeFileSync(to, state.stills.map((s) => "x".repeat(s.size)).join("")); return state.stills } } }
  return { o, all, opened, state }
}
async function home(t: TestContext, more: Options = {}) {
  const e = ears(), a = await app(t, { memory: true, hearing: { ...e.o, ...more } }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern")
  const get = async (id: string, d: Device = ana): Promise<KeptFile> => parseFile((await a.ok(d, "GET", `/v1/files/${id}`)).file)
  async function add(name: Parameters<typeof media>[0], voice = false, d: Device = ana): Promise<string> {
    const id = randomUUID(), bytes = media(name)
    await a.ok(d, "POST", "/v1/files", { id, name, size: bytes.length, voice })
    await fetch(`${a.base}/v1/files/${id}/bytes?at=0`, { method: "PUT", headers: { authorization: `Bearer ${d.secret}` }, body: new Uint8Array(bytes) })
    await until("the file", async () => ["ready", "failed"].includes((await get(id, d)).state))
    return id
  }
  const send = (chat: string, text: string, files: string[], id: string = randomUUID()) => a.call(ana, "POST", `/v1/chats/${chat}/messages`, { id, text, files })
  const said = async (chat: string) => (await a.messages(ana, chat)).filter((m): m is Extract<Message, { from: "person" }> => m.from === "person")
  /** The recording that is heard as the nth. */
  const nth = async (n: number): Promise<Hearing> => { await until("somebody to listen", () => e.all.length >= n); return e.all[n - 1]! }
  return { a, ana, bot, e, get, add, send, said, nth, open: () => a.chat(ana, bot.id), got: () => a.ai.notes.at(-1)!.join("\n"), db: () => a.server.space(a.server.access(ana.person, ana.space)) }
}
const lines = (...all: [number, string][]): Said => ({ language: "en", lines: all.map(([at, text]) => ({ at, text })) })

describe("a recording that is sent", { tags: ["file.heard"] }, () => {
  test("its bot gets what is said, with times and as something from outside, and the message shows how far it is", async (t) => {
    const h = await home(t), chat = await h.open(), id = await h.add("voice.m4a")
    await h.send(chat, "What do they want?", [id])
    const one = await h.nth(1)
    assert.deepEqual([one.languages, (await h.said(chat))[0]!.files![0]], [["en"], { id, name: "voice.m4a", type: "audio/mp4", size: media("voice.m4a").length, state: "ready", heard: { state: "waits" } }])
    one.done(0.42)
    await until("how far it is", async () => (await h.get(id)).heard?.through === 42)
    // It plays meanwhile, and another chat gets its answer.
    assert.equal((await fetch(`${h.a.base}/v1/files/${id}/content`, { headers: { authorization: `Bearer ${h.ana.secret}` } })).status, 200)
    const other = await h.a.chat(h.ana, h.a.bot(h.ana, "Moss").id)
    await h.send(other, "Hello", [])
    await h.a.answered(h.ana, other)
    assert.equal((await h.a.messages(h.ana, chat)).length, 1)
    one.end.resolve(lines([3, "Please call me back."], [65, "It is about the boat."]))
    await h.a.answered(h.ana, chat)
    assert.match(h.got(), /"voice\.m4a", f-\w+\. It is a sound recording, and this is what a program heard[^]*\[0:03\] Please call me back\.\n\[1:05\] It is about the boat\./)
    const m = (await h.said(chat))[0]!
    assert.deepEqual([m.text, m.files![0]!.state === "gone" ? null : m.files![0]!.heard], ["What do they want?", { state: "done", language: "en" }])
    assert.equal(h.db().prepare("SELECT outside FROM messages WHERE id = ?").get(m.id)!.outside, 2)
    assert.equal((await h.a.ok(h.ana, "GET", `/v1/files/${id}/heard`)).text, "[0:03] Please call me back.\n[1:05] It is about the boat.")
  })
  test("one where nobody speaks, one without sound and one that can't be opened hold nothing up", async (t) => {
    const h = await home(t), chat = await h.open()
    await h.send(chat, "Listen", [await h.add("voice.mp3")])
    ;(await h.nth(1)).end.resolve({ lines: [] })
    await h.a.answered(h.ana, chat)
    assert.match(h.got(), /"voice\.mp3": a sound recording\. Nobody speaks in it\./)
    h.e.state.silent = true
    await h.send(chat, "Look", [await h.add("clip.mp4")])
    await h.a.answered(h.ana, chat)
    assert.match(h.got(), /"clip\.mp4": a video\. Nobody speaks in it\. You can't watch it/)
    h.e.state.silent = false
    const id = await h.add("voice.ogg")
    await h.send(chat, "And this", [id])
    ;(await h.nth(2)).end.reject(new Error("broken"))
    await h.a.answered(h.ana, chat)
    assert.match(h.got(), /"voice\.ogg": a sound recording\. You can't hear or watch it/)
    assert.deepEqual((await h.get(id)).heard, { state: "failed", problem: "Something went wrong while it was written out." })
  })
  test("a person goes on without it, and has it heard again in another language", async (t) => {
    const h = await home(t), chat = await h.open(), id = await h.add("voice.wav")
    await h.a.ok(h.ana, "PUT", "/v1/hearing", { mine: ["en", "yue"] })
    await h.send(chat, "What is it?", [id])
    const one = await h.nth(1)
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: null })
    await h.a.answered(h.ana, chat)
    assert.ok(one.signal.aborted)
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: "yue" })
    const two = await h.nth(2)
    assert.deepEqual(two.languages, ["yue"])
    two.end.resolve({ language: "yue", lines: [{ at: 0, text: "聽朝見" }] })
    await until("the words", async () => (await h.get(id)).heard?.state === "done")
    await h.send(chat, "And now?", [])
    await h.a.answered(h.ana, chat)
    assert.match(h.got(), /\[0:00\] 聽朝見/)
    assert.equal((await h.a.call(h.ana, "PUT", `/v1/files/${id}/heard`, { language: "tlh" })).status, 409)
  })
  test("one of many hours is heard to its end, an hour at a time, and who just said something goes in between", async (t) => {
    const hours = [3600, 3600, 1800], starts: number[] = [], e = ears(), h = await home(t, { hears: e.o.hears!, opens: { ...e.o.opens!, async open(_, from, to, __, start) {
      if (from !== (e.opened[0] ??= from)) { fs.writeFileSync(to, "sound"); return true }
      starts.push(start); fs.writeFileSync(to, ""); fs.truncateSync(to, hours[start / 3600]! * 32_000); return 9000
    } } }), chat = await h.open(), id = await h.add("voice.mp3")
    const nth = async (n: number): Promise<Hearing> => { await until("somebody to listen", () => e.all.length >= n); return e.all[n - 1]! }
    await h.send(chat, "Write it out", [id])
    const one = await nth(1)
    one.done(0.5)
    await until("how far it is", async () => (await h.get(id)).heard?.through === 20)
    const own = await h.add("voice.webm", true)
    one.end.resolve(lines([5, "We begin."]))
    ;(await nth(2)).end.resolve(lines([0, "Buy milk."]))
    await until("what was just said", async () => (await h.get(own)).heard?.state === "done")
    assert.equal((await h.get(id)).heard?.state, "waits")
    ;(await nth(3)).end.resolve(lines([0, "The second hour."]))
    ;(await nth(4)).end.resolve(lines([1799, "Good night."]))
    await h.a.answered(h.ana, chat)
    assert.deepEqual(starts, [0, 3600, 7200])
    assert.equal((await h.a.ok(h.ana, "GET", `/v1/files/${id}/heard`)).text, "[0:05] We begin.\n[1:00:00] The second hour.\n[2:29:59] Good night.")
  })
  test("a restart goes on where it was", async (t) => {
    const h = await home(t), chat = await h.open()
    await h.send(chat, "Listen", [await h.add("voice.m4a")])
    await h.nth(1)
    await h.a.stop()
    await h.a.start()
    ;(await h.nth(2)).end.resolve(lines([0, "Still here."]))
    await h.a.answered(h.ana, chat)
    assert.match(h.got(), /Still here\./)
  })
})

describe("a video that is sent", { tags: ["file.seen"] }, () => {
  test("its bot gets pictures out of it with their moments, and what is said", async (t) => {
    const h = await home(t), chat = await h.open()
    h.e.state.stills = [{ at: 0.5, wide: 768, high: 432, size: 3 }, { at: 65.2, wide: 768, high: 432, size: 6 }]
    const id = await h.add("clip.webm")
    await h.send(chat, "What happens?", [id])
    ;(await h.nth(1)).end.resolve(lines([3, "Look at the garden."]))
    await h.a.answered(h.ana, chat)
    assert.match(h.got(), /"clip\.webm", f-\w+\. It is a video, and this is what a program heard in it, with the time of each line\. A word can be wrong\. 2 pictures out of it come with this message, from 0:00, 1:05\. You see only these moments of it\.[^]*\[0:03\] Look at the garden\./)
    assert.deepEqual(h.a.ai.pictures.at(-1), ["xxx", "xxxxxx"].map((x) => `0 image/jpeg ${Buffer.from(x).toString("base64")}`))
    // They are there again later, and once the video is deleted they are gone, from the disk too.
    await h.send(chat, "And then?", [])
    await until("the answer", () => h.a.ai.pictures.length === 2)
    assert.equal(h.a.ai.pictures.at(-1)!.length, 2)
    const { disk } = h.db().prepare("SELECT disk FROM files WHERE id = ?").get(id)!, stills = `${h.e.opened[0]}.stills`
    assert.ok(stills.includes(disk as string) && fs.existsSync(stills))
    await h.a.ok(h.ana, "DELETE", `/v1/files/${id}`)
    assert.ok(!fs.existsSync(stills))
    await h.send(chat, "Still there?", [])
    await until("the answer", () => h.a.ai.pictures.length === 3)
    assert.deepEqual(h.a.ai.pictures.at(-1), [])
  })
  test("one where nobody speaks is seen all the same, and heard in another language it isn't looked at again", async (t) => {
    const h = await home(t), chat = await h.open()
    h.e.state.stills = [{ at: 0.5, wide: 100, high: 100, size: 3 }]
    const id = await h.add("clip.mp4")
    ;(await h.nth(1)).end.resolve({ lines: [] })
    await h.send(chat, "What is it?", [id])
    await h.a.answered(h.ana, chat)
    assert.match(h.got(), /"clip\.mp4": a video\. Nobody speaks in it\. A picture out of it comes with this message, from 0:00\. You see only this moment of it\./)
    h.e.state.stills = []
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: "de" })
    ;(await h.nth(2)).end.resolve(lines([1, "Hallo"]))
    await until("the words", async () => (await h.get(id)).heard?.state === "done")
    assert.equal(h.db().prepare("SELECT count(*) AS n FROM stills").get()!.n, 1)
  })
})

describe("a voice message", { tags: ["chat.voice"] }, () => {
  test("it is in the chat at once, its words come into it, and they are the person's own", async (t) => {
    const h = await home(t), chat = await h.open(), id = await h.add("voice.webm", true), message = randomUUID()
    await h.send(chat, "", [id], message)
    assert.deepEqual((await h.said(chat)).map((m) => m.text), [""])
    h.a.ai.next.push({ name: "remember", input: { text: "Has a red canoe", quote: "I have a red canoe" } })
    ;(await h.nth(1)).end.resolve(lines([0, "I have a red canoe."], [2, "Remember that."]))
    await h.a.answered(h.ana, chat)
    const words = "I have a red canoe. Remember that.", [m] = await h.said(chat)
    assert.deepEqual([m!.text, (m!.files![0] as { voice?: true }).voice, h.db().prepare("SELECT outside FROM messages WHERE id = ?").get(m!.id)!.outside], [words, true, 0])
    assert.match(h.got(), /said this message aloud/)
    // Another device, or this one after a lost connection, sends the same again.
    assert.deepEqual([(await h.send(chat, "", [id], message)).status, (await h.said(chat)).length], [200, 1])
    assert.deepEqual(h.db().prepare("SELECT text FROM memories").all().map((r) => r.text), ["Has a red canoe"])
  })
  test("one whose words are there before it is sent has them from the start, after what was typed", async (t) => {
    const h = await home(t), chat = await h.open(), id = await h.add("voice.webm", true)
    ;(await h.nth(1)).end.resolve(lines([0, "Seven o'clock."]))
    await until("the words", async () => (await h.get(id)).words === "Seven o'clock.")
    await h.send(chat, "For the table:", [id])
    assert.equal((await h.said(chat))[0]!.text, "For the table:\n\nSeven o'clock.")
    await h.a.answered(h.ana, chat)
    // Heard as another language, only what was said changes.
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: "de" })
    ;(await h.nth(2)).end.resolve({ language: "de", lines: [{ at: 0, text: "Sieben Uhr." }] })
    await until("the other words", async () => (await h.said(chat))[0]!.text === "For the table:\n\nSieben Uhr.")
  })
  test("it goes ahead of long recordings, and a file that is no recording is none of the person's words", async (t) => {
    const h = await home(t), long = [await h.add("voice.mp3"), await h.add("voice.ogg")], own = await h.add("voice.webm", true)
    ;(await h.nth(1)).end.resolve({ lines: [] })
    await h.nth(2)
    assert.ok(h.e.opened[1]!.endsWith(h.db().prepare("SELECT disk FROM files WHERE id = ?").get(own)!.disk as string))
    assert.equal(long.length, 2)
    const video = await h.add("clip.webm", true)
    assert.match((await h.get(video)).problem!, /isn't a voice message/)
  })
})

describe("hearing itself", { tags: ["file.heard"] }, () => {
  test("it is each person's own languages, and only the owner turns it off", async (t) => {
    const h = await home(t), ben = h.a.person("Ben", "member"), of = async (d: Device) => parseHearing(await h.a.ok(d, "GET", "/v1/hearing"))
    await h.a.ok(ben, "PUT", "/v1/hearing", { mine: ["de"] })
    assert.deepEqual([(await of(ben)).mine, (await of(h.ana)).mine], [["de"], []])
    for (const mine of [[], ["tlh"]]) assert.equal((await h.a.call(ben, "PUT", "/v1/hearing", { mine })).status, 409)
    assert.equal((await h.a.call(ben, "PUT", "/v1/hearing", { on: false })).status, 409)
    const id = await h.add("voice.m4a")
    await h.nth(1)
    await h.a.ok(h.ana, "PUT", "/v1/hearing", { on: false })
    await until("the end", async () => (await h.get(id)).heard?.state === "failed")
    assert.equal((await h.get(await h.add("voice.mp3"))).heard, undefined)
  })
  test("what it needs is fetched when somebody needs it, and a wrong file is never used", async (t) => {
    const right = Buffer.from("a model"), sent = { it: Buffer.from("not it") }, web = createServer((_, res) => res.end(sent.it)).listen(0, "127.0.0.1")
    await once(web, "listening")
    t.after(() => web.close())
    const e = ears(), file = { name: "model", from: `http://127.0.0.1:${(web.address() as AddressInfo).port}/`, size: right.length, sha256: createHash("sha256").update(right).digest("hex") }
    const h = await home(t, { hears: { ...e.o.hears!, needs: () => [file], hear: async (dir) => ({ language: "en", lines: [{ at: 0, text: fs.readFileSync(`${dir}/model`, "utf8") }] }) } })
    const id = await h.add("voice.m4a", true)
    await until("the end", async () => (await h.get(id)).heard?.state === "failed")
    assert.match((await h.get(id)).heard!.problem!, /couldn't be downloaded/)
    sent.it = right
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, {})
    await until("the words", async () => (await h.get(id)).words === "a model")
  })
})
