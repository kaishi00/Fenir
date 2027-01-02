// What is said in recordings: as text for bots, and in the person's own message when they spoke it themselves. A stand-in
// hears what the test says. The real programs are tried in scripts/hear.ts, since they have to be fetched.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { createServer } from "node:http"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { createHash } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import { parseFile, parseHearing, type KeptFile, type Message } from "@fenir/protocol"
import { clip as media } from "../../../e2e/clips.ts"
import { until } from "../../runner/test/helpers.ts"
import { EngineError } from "@fenir/engine"
import type { Tool } from "../src/answers.ts"
import { run, type Hears, type Options, type Said } from "../src/heard/hearing.ts"
import { Refused } from "../src/commands.ts"
import { freeMemory, freeOnMac } from "../src/heard/memory.ts"
import { emptied, handOn, tell } from "../src/kept/told.ts"
import { readable } from "../src/memory/readable.ts"
import { unreadChats } from "../src/reader/notice.ts"
import { app, type Device } from "./app.ts"

type Hearing = { languages: string[]; done: (part: number) => void; end: PromiseWithResolvers<Said>; signal: AbortSignal }
/** Hears nothing by itself. Each recording waits in `all` until the test says what is in it. */
function ears() {
  const all: Hearing[] = [], opened: string[] = [], state = { silent: false, /** Until then no sound is made for models that hear. */ copies: undefined as Promise<void> | undefined, /** Gets what says that a program for one has loaded. Without it each has at once. */ loading: undefined as (() => void)[] | undefined, /** How long a recording is, in seconds, and what was listened to. */ long: undefined as number | undefined, parts: [] as number[][], asked: [] as number[][], stills: [] as { at: number; wide: number; high: number; size: number }[] }
  const hears: Hears = {
    languages: ["yue", "en", "de"], needs: () => [],
    hear(_, sound, languages, signal, done, shows) { shows?.(); assert.ok(fs.existsSync(sound)); const end = Promise.withResolvers<Said>(); signal.addEventListener("abort", () => end.reject(signal.reason)); all.push({ languages, done, end, signal }); return end.promise },
  }
  const o: Options = { first: true, free: () => 0, hears, opens: { needs: [], async open(_, from, to) { opened.push(from); fs.writeFileSync(to, "sound"); return !state.silent && (state.long ?? true) }, async copy(_, from, to, signal, start, seconds, shows) { state.parts.push([start, seconds]); if (state.loading) state.loading.push(shows!); else shows?.(); const end = Promise.withResolvers<never>(); signal.addEventListener("abort", () => end.reject(signal.reason)); await Promise.race([state.copies, end.promise]); fs.writeFileSync(to, `mp3 of ${start}`); return Math.max(0, Math.min(seconds, (state.long ?? 10) - start)) }, async look(_, from, to, __, at) { if (at) state.asked.push(at); fs.writeFileSync(to, state.stills.map((s) => "x".repeat(s.size)).join("")); return state.stills } } }
  return { o, all, opened, state }
}
async function home(t: TestContext, more: Options = {}, tools: Tool[] = []) {
  const e = ears(), a = await app(t, { memory: true, tools, hearing: { ...e.o, ...more }, more: [{ id: "seeing", name: "Seeing", sees: true, efforts: [] }, { id: "hearing", name: "Hearing", hears: true, efforts: [] }] }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern")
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
    const h = await home(t, { free: () => 2e9, againMs: 1 }), chat = await h.open()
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
    for (const n of [2, 3, 4]) (await h.nth(n)).end.reject(new Error("broken"))
    await h.a.answered(h.ana, chat)
    assert.match(h.got(), /"voice\.ogg": a sound recording\. You can't hear it, except if its sound comes with this message/)
    assert.deepEqual((await h.get(id)).heard, { state: "failed", problem: "Something went wrong while it was written out." })
  })
  test("what fails for a while is tried again, and the message waits for it and says so", async (t) => {
    const mem = { free: 2e9 }, h = await home(t, { free: () => mem.free, againMs: 1 }), chat = await h.open(), id = await h.add("voice.webm", true)
    await h.send(chat, "", [id])
    const full = Object.assign(new Error("no space left"), { code: "ENOSPC" })
    for (const n of [1, 2, 3, 4]) (await h.nth(n)).end.reject(full)
    await h.nth(5)
    assert.deepEqual((await h.get(id)).heard, { state: "waits", problem: "It couldn't be written out just now. Fenir tries again by itself." })
    mem.free = 1e8 // whatever it says now, it can be because of that
    for (const n of [5, 6, 7, 8]) (await h.nth(n)).end.reject(new Error("ended with 1"))
    ;(await h.nth(9)).end.resolve(lines([0, "Buy milk."]))
    await h.a.answered(h.ana, chat)
    assert.equal((await h.said(chat))[0]!.text, "Buy milk.")
    assert.deepEqual((await h.get(id)).heard, { state: "done", language: "en" })
  })
  test("one that is heard again while its bot answers is there in the next request of the same answer", async (t) => {
    const h = await home(t), chat = await h.open(), id = await h.add("voice.m4a")
    await h.send(chat, "Listen", [id])
    ;(await h.nth(1)).end.resolve(lines([0, "Call me."]))
    await h.a.answered(h.ana, chat)
    const gate = Promise.withResolvers<void>()
    h.a.ai.held.until = gate.promise
    h.a.ai.plans.set("two", [{ name: "read", input: { what: "nothing" } }, "say Done"])
    await h.send(chat, "follow two", [])
    await until("the request", () => h.a.ai.notes.length === 2)
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: "de" })
    ;(await h.nth(2)).end.resolve(lines([0, "Ruf mich an."]))
    await until("the new words", async () => (await h.get(id)).heard?.state === "done" && h.db().prepare("SELECT 1 FROM long WHERE file = ? AND whole = 1").get(id) !== undefined)
    gate.resolve()
    await h.a.answered(h.ana, chat)
    assert.equal(h.a.ai.notes.length, 3)
    assert.match(h.got(), /Ruf mich an\./)
  })
  test("when there is no room to save what was said, it is saved once there is, and nothing is heard twice", async (t) => {
    const h = await home(t, { free: () => 2e9, againMs: 20 }), chat = await h.open(), id = await h.add("voice.webm", true), db = h.db(), words = "Buy milk. ".repeat(50_000).trim()
    await h.send(chat, "", [id])
    const one = await h.nth(1), { page_count: pages } = db.prepare("PRAGMA page_count").get() as { page_count: number }
    db.exec(`PRAGMA max_page_count = ${pages}`)
    one.end.resolve(lines([0, words]))
    await until("it to be tried", async () => (await h.get(id)).heard?.problem?.includes("tries again"))
    await new Promise((r) => setTimeout(r, 300)) // more often than a broken one is
    assert.equal((await h.get(id)).heard?.state, "waits")
    db.exec("PRAGMA max_page_count = 1000000")
    await until("the words", async () => (await h.get(id)).words === words)
    assert.equal(h.e.all.length, 1)
  })
  test("that one couldn't be heard is saved later if there is no room for it", async (t) => {
    const h = await home(t, { free: () => 2e9, againMs: 1 }), chat = await h.open(), id = await h.add("voice.m4a"), db = h.db()
    await h.send(chat, "Listen", [id])
    await h.nth(1)
    db.exec("CREATE TEMP TRIGGER full BEFORE UPDATE OF heard ON files BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END")
    for (const n of [1, 2, 3]) (await h.nth(n)).end.reject(new Error("broken"))
    await new Promise((r) => setTimeout(r, 300))
    assert.equal((await h.get(id)).heard?.state, "waits")
    db.exec("DROP TRIGGER full")
    await h.a.answered(h.ana, chat)
    assert.equal((await h.get(id)).heard?.state, "failed")
  })
  test("one whose new text is still being saved isn't told as one that never came", async (t) => {
    const h = await home(t), chat = await h.open(), id = await h.add("voice.m4a"), db = h.db(), told = () => db.prepare("SELECT told FROM message_files WHERE file = ?").get(id)!.told
    await h.send(chat, "Listen", [id])
    ;(await h.nth(1)).end.resolve(lines([0, "Call me."]))
    await h.a.answered(h.ana, chat)
    db.prepare("UPDATE message_files SET told = NULL WHERE file = ?").run(id)
    db.prepare("DELETE FROM long WHERE file = ?").run(id)
    const before = db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'model'").get(chat)!.id as string
    tell(db, chat, { before, reads: true, room: null })
    assert.equal(told(), null)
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
  test("one of many hours is heard to its end, an hour at a time, and lets others go in between", async (t) => {
    const hours = [3600, 3600, 1800], starts: number[] = [], e = ears(), h = await home(t, { hears: e.o.hears!, opens: { ...e.o.opens!, async open(_, from, to, __, start) {
      if (from !== (e.opened[0] ??= from)) { fs.writeFileSync(to, "sound"); return true }
      starts.push(start); fs.writeFileSync(to, ""); fs.truncateSync(to, hours[start / 3600]! * 32_000); return 9000
    } } }), chat = await h.open(), id = await h.add("voice.mp3")
    const nth = async (n: number): Promise<Hearing> => { await until("somebody to listen", () => e.all.length >= n); return e.all[n - 1]! }
    await h.send(chat, "Write it out", [id])
    const one = await nth(1)
    one.done(0.5)
    await until("how far it is", async () => (await h.get(id)).heard?.through === 20)
    const own = await h.add("voice.webm", true), other = await h.add("voice.ogg")
    ;(await nth(2)).end.resolve(lines([0, "Buy milk."]))
    await until("what was just said", async () => (await h.get(own)).heard?.state === "done")
    assert.equal(e.all.length, 2)
    one.end.resolve(lines([5, "We begin."]))
    ;(await nth(3)).end.resolve(lines([0, "Somebody else."]))
    await until("the other one", async () => (await h.get(other)).heard?.state === "done")
    assert.equal((await h.get(id)).heard?.state, "waits")
    ;(await nth(4)).end.resolve(lines([0, "The second hour."]))
    ;(await nth(5)).end.resolve(lines([1799, "Good night."]))
    await h.a.answered(h.ana, chat)
    assert.deepEqual(starts, [0, 3600, 7200])
    assert.equal((await h.a.ok(h.ana, "GET", `/v1/files/${id}/heard`)).text, "[0:05] We begin.\n[1:00:00] The second hour.\n[2:29:59] Good night.")
  })
  test("if it can't be heard anew, what was heard before still holds", async (t) => {
    const h = await home(t, { free: () => 2e9, againMs: 1 }), chat = await h.open(), id = await h.add("voice.m4a"), code = () => h.db().prepare("SELECT id FROM long WHERE file = ?").get(id)!.id, heard = async () => (await h.get(id)).heard
    await h.send(chat, "Listen", [id])
    ;(await h.nth(1)).end.resolve(lines([0, "Call me."]))
    await h.a.answered(h.ana, chat)
    const was = code()
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: "de" })
    for (const n of [2, 3, 4]) (await h.nth(n)).end.reject(new Error("broken"))
    await until("the end", async () => (await heard())?.state !== "waits")
    assert.deepEqual(await heard(), { state: "done", language: "en", problem: "Something went wrong while it was written out." })
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: "de" })
    await h.nth(5)
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: null })
    assert.deepEqual(await heard(), { state: "done", language: "en" })
    assert.equal((await h.a.ok(h.ana, "GET", `/v1/files/${id}/heard`)).text, "[0:00] Call me.")
    // Its bot finds it under the same code, and what it had to forget of it stays away.
    h.db().prepare("UPDATE message_files SET told = ? WHERE file = ?").run(emptied("voice.m4a", was as string), id)
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: "de" })
    ;(await h.nth(6)).end.resolve(lines([0, "Ruf mich an."]))
    await until("the new words", async () => (await heard())?.state === "done" && h.db().prepare("SELECT 1 FROM long WHERE file = ? AND whole = 1").get(id) !== undefined)
    assert.equal(code(), was)
    assert.match(h.db().prepare("SELECT told FROM message_files WHERE file = ?").get(id)!.told as string, /was taken out/)
  })
  test("how far it is isn't said where nobody knows how long it is", async (t) => {
    const e = ears(), h = await home(t, { hears: e.o.hears!, opens: { ...e.o.opens!, async open(_, __, to) { fs.writeFileSync(to, ""); fs.truncateSync(to, 3600 * 32_000); return true } } }), id = await h.add("voice.webm")
    await until("somebody to listen", () => e.all.length === 1)
    e.all[0]!.done(0.9)
    assert.deepEqual((await h.get(id)).heard, { state: "waits" })
  })
  test("after a restart it is heard as the language that was asked for, and not at all if that was turned off", async (t) => {
    const h = await home(t), id = await h.add("voice.m4a")
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: "de" })
    await until("somebody to listen", () => h.e.all.some((x) => x.languages[0] === "de"))
    h.db().prepare("UPDATE files SET through = 80 WHERE id = ?").run(id)
    const before = h.e.all.length
    await h.a.stop()
    await h.a.start()
    assert.deepEqual((await h.nth(before + 1)).languages, ["de"])
    assert.deepEqual((await h.get(id)).heard, { state: "waits" })
    h.a.server.changeSetting("hearing", "off")
    await h.a.stop()
    await h.a.start()
    await until("the end", async () => (await h.get(id)).heard?.state === "failed")
    assert.equal(h.e.all.length, before + 1)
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
  test("it is seen also if what hearing needs can't be fetched, and a task gets its words once", async (t) => {
    const e = ears(), h = await home(t, { hears: { ...e.o.hears!, needs: () => [{ name: "no", from: "http://127.0.0.1:9/", size: 1, sha256: "" }] } }), chat = await h.open()
    h.e.state.stills = [{ at: 0.5, wide: 100, high: 100, size: 3 }]
    const id = await h.add("clip.webm")
    await h.send(chat, "What is it?", [id])
    await until("the download to fail", async () => parseHearing(await h.a.ok(h.ana, "GET", "/v1/hearing")).problem)
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: null })
    await h.a.answered(h.ana, chat)
    assert.match(h.got(), /You can't hear what is said in it\. A picture out of it comes with this message/)
    const db = h.db(), from = (await h.said(chat))[0]!.id, to = db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'model'").get(chat)!.id as string
    db.exec("UPDATE files SET heard = 'done'") // as if it had been heard
    handOn(db, chat, [from], to)
    assert.deepEqual(db.prepare("SELECT told, seen FROM message_files WHERE message = ?").all(to).map((r) => ({ ...r })), [{ told: null, seen: 1 }])
  })
  test("pictures that couldn't be made for a while are made later, and without them what is said still counts", async (t) => {
    const e = ears(), all = [{ at: 0.5, wide: 768, high: 432, size: 3 }], fails = { left: 2, sound: 1 }, look = e.o.opens!.look
    e.state.stills = all
    const h = await home(t, { free: () => 2e9, againMs: 1, hears: e.o.hears!, opens: { ...e.o.opens!, async look(...x) { if (fails.left-- > 0) throw new Error("ended with 1"); return look(...x) }, async open(...x) { if (fails.sound-- > 0) throw new Error("ended with 1"); return e.o.opens!.open(...x) } } })
    const stills = (id: string) => h.db().prepare("SELECT 1 FROM stills WHERE file = ?").all(id).length, done = async (id: string, n: number) => { await until("somebody to listen", () => e.all.length >= n); e.all[n - 1]!.end.resolve(lines([0, "Hello."])); await until("the words", async () => (await h.get(id)).heard?.state === "done") }
    const one = await h.add("clip.webm")
    await done(one, 1)
    assert.equal(stills(one), 1)
    fails.left = 3
    const two = await h.add("clip.mp4")
    await done(two, 2)
    assert.equal(stills(two), 0)
    // That they can't be saved is no fault of theirs, however often.
    const db = h.db(), tries = { n: 0 }
    db.function("tried", () => ++tries.n)
    db.exec("CREATE TEMP TRIGGER busy BEFORE INSERT ON stills WHEN tried() BEGIN SELECT RAISE(ABORT, 'database is locked'); END")
    const three = await h.add("clip.mp4")
    await until("some tries", () => tries.n > 4)
    db.exec("DROP TRIGGER busy")
    await done(three, 3)
    assert.equal(stills(three), 1)
  })
  test("what is said in one is kept however often it can't be saved", async (t) => {
    const h = await home(t, { free: () => 2e9, againMs: 1 }), id = await h.add("voice.m4a"), db = h.db(), tries = { n: 0 }
    db.function("tried", () => ++tries.n)
    db.exec("CREATE TEMP TRIGGER busy BEFORE UPDATE OF words ON files WHEN tried() BEGIN SELECT RAISE(ABORT, 'database is locked'); END")
    ;(await h.nth(1)).end.resolve(lines([0, "Hello."]))
    await until("some tries", () => tries.n > 4)
    db.exec("DROP TRIGGER busy")
    await until("the words", async () => (await h.get(id)).heard?.state === "done")
    assert.equal(h.e.all.length, 1)
  })
  test("a model that can see asks for more of it, one moment or several, for that answer only", async (t) => {
    const h = await home(t), chat = await h.open(), other = await h.open(), has = () => h.a.ai.asked.at(-1)!.tools!.some((x) => x.name === "see_video")
    const see = async (input: object, of = chat): Promise<string> => { h.a.ai.next.push({ name: "see_video", input }); await h.send(of, "Look closer", []); return (await h.a.answered(h.ana, of)).text }
    await h.a.ok(h.ana, "PATCH", `/v1/chats/${chat}`, { model: { account: "stand-in", model: "seeing" } })
    await h.a.ok(h.ana, "PATCH", `/v1/chats/${other}`, { model: { account: "stand-in", model: "seeing" } })
    const id = await h.add("clip.webm")
    await h.send(chat, "What happens?", [id])
    ;(await h.nth(1)).end.resolve({ lines: [] })
    await h.a.answered(h.ana, chat)
    assert.ok(has())
    h.e.state.stills = [{ at: 65, wide: 1280, high: 720, size: 4 }]
    assert.match(await see({ name: "Clip.webm", from: "1:05" }), /The picture shows the video at 1:05\./)
    assert.deepEqual([h.e.state.asked, h.a.ai.pictures.at(-1)!.map((p) => p.split(" ").slice(1))], [[[65]], [["image/jpeg", Buffer.from("xxxx").toString("base64")]]])
    h.e.state.stills = [10, 12, 14].map((at, i) => ({ at, wide: 1544, high: 580, size: i ? 0 : 5 }))
    assert.match(await see({ name: "clip.webm", from: 10, to: "0:20" }), /at 0:10, 0:12, 0:14, row by row/)
    assert.deepEqual(h.e.state.asked[1], [10, 12, 14, 16, 18, 20])
    h.e.state.stills = [0.999, 1.96, 2.5].map((at, i) => ({ at, wide: 1544, high: 580, size: i ? 0 : 5 }))
    assert.match(await see({ name: "clip.webm", from: 0, to: 5 }), /at 0:01\.0, 0:02\.0, 0:02\.5, row by row/)
    h.e.state.stills = []
    assert.match(await see({ name: "clip.webm", from: "9:00" }), /no picture at that moment/)
    assert.match(await see({ name: "other.webm", from: "0:01" }), /There is "clip\.webm"/)
    assert.match(await see({ name: "clip.webm", from: "soon" }), /such as 1:05/)
    const { disk } = h.db().prepare("SELECT disk FROM files WHERE id = ?").get(id)!
    assert.deepEqual(fs.readdirSync(path.dirname(h.e.opened[0]!)).filter((f) => f.startsWith(disk as string) && f.endsWith(".glance")), [])
    // It isn't offered where there is no video, nor to a model that may not see.
    await h.send(other, "Hello", [])
    await h.a.answered(h.ana, other)
    assert.ok(!has())
    await h.a.ok(h.ana, "PATCH", `/v1/chats/${chat}`, { model: { account: "stand-in", model: "stand-in" } })
    await h.send(chat, "Hello", [])
    await h.a.answered(h.ana, chat)
    assert.ok(!has())
    // One that was handed to a chat with its work is there too.
    const third = await h.open()
    await h.a.ok(h.ana, "PATCH", `/v1/chats/${third}`, { model: { account: "stand-in", model: "seeing" } })
    h.db().prepare("INSERT INTO handed_files (chat, file) VALUES (?, ?)").run(third, id)
    h.e.state.stills = [{ at: 65, wide: 1280, high: 720, size: 4 }]
    assert.match(await see({ name: "clip.webm", from: "1:05" }, third), /The picture shows the video at 1:05\./)
    assert.ok(has())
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

describe("a model that hears", { tags: ["file.listened"] }, () => {
  const mp3 = (start = 0) => Buffer.from(`mp3 of ${start}`).toString("base64")
  async function listening(t: TestContext, tools?: Tool[], more: Options = {}) {
    const h = await home(t, more, tools), chat = await h.open(), use = (model: string, of = chat) => h.a.ok(h.ana, "PATCH", `/v1/chats/${of}`, { model: { account: "stand-in", model } }), heard = () => h.a.ai.sounds.at(-1)!
    let n = 0
    /** Sends a recording in which this is said, and waits for the answer. */
    const say = async (words: string, { voice = false, name = "voice.m4a" as Parameters<typeof media>[0], text = "" } = {}) => {
      const id = await h.add(name, voice)
      await h.send(chat, text, [id])
      ;(await h.nth(++n)).end.resolve(words ? lines([0, words]) : { lines: [] })
      return { id, m: await h.a.answered(h.ana, chat) }
    }
    const ask = async (text: string) => { await h.send(chat, text, []); return await h.a.answered(h.ana, chat) }
    await use("hearing")
    return { ...h, chat, use, heard, say, ask, has: () => h.a.ai.asked.at(-1)!.tools!.some((x) => x.name === "hear_recording") }
  }
  test("it gets the sound beside the words, of a recording and of a voice message, and one that doesn't hear gets the words alone", async (t) => {
    const h = await listening(t), { id } = await h.say("Call me back.", { text: "What is this?" })
    assert.match(h.heard().join(), new RegExp(`^0 person ${mp3()} <from-fenir>\\nYou also hear "voice\\.m4a": the sound comes with this message`))
    assert.match(h.got(), /\[0:00\] Call me back\./)
    assert.ok(!h.has()) // all of it came along
    await h.say("How are you?", { voice: true })
    assert.match(h.heard()[1]!, /^2 person \S+ <from-fenir>\nYou also hear this message as they spoke it/)
    assert.equal(h.a.ai.asked.at(-1)!.messages.at(-1)!.from, "person")
    assert.match((h.a.ai.asked.at(-1)!.messages.at(-1) as { text: string }).text, /How are you\?/)
    const both = h.heard(), notes = h.a.ai.notes.at(-1)
    await h.use("stand-in")
    await h.ask("And now?")
    assert.deepEqual([h.heard(), h.a.ai.notes.at(-1)!.slice(0, 2)], [[], notes])
    // What went stays the same, so that its provider finds it again.
    await h.use("hearing")
    await h.ask("And again?")
    assert.deepEqual(h.heard(), both)
    // The copy goes with the recording.
    const disk = h.db().prepare("SELECT disk FROM files WHERE id = ?").get(id)!.disk as string, copies = () => fs.readdirSync(path.dirname(h.e.opened[0]!)).filter((f) => f === `${disk}.mp3`)
    assert.equal(copies().length, 1)
    await h.a.ok(h.ana, "DELETE", `/v1/files/${id}`)
    await h.ask("Is it gone?")
    assert.deepEqual([h.heard().length, copies()], [1, []])
  })
  test("its words wait for no sound: one that doesn't hear answers at once, and one that hears gets it as soon as it is there", async (t) => {
    const h = await listening(t, [], { wait: () => new Promise(() => {}) }), made = Promise.withResolvers<void>(), later = Promise.withResolvers<void>()
    t.after(() => { made.resolve(); later.resolve() })
    h.e.state.copies = made.promise
    await h.use("stand-in")
    const { id } = await h.say("Call me back.")
    assert.match(h.got(), /Call me back\./)
    await h.use("hearing")
    const asked = h.a.ai.asked.length
    await h.send(h.chat, "How do they sound?", [])
    await until("the answer that waits", async () => (await h.a.messages(h.ana, h.chat)).at(-1)?.from === "model")
    assert.equal(h.a.ai.asked.length, asked)
    made.resolve()
    await h.a.answered(h.ana, h.chat)
    assert.equal(h.heard().length, 1)
    // One that is deleted meanwhile leaves none behind.
    h.e.state.copies = later.promise
    await h.use("stand-in")
    const { id: gone } = await h.say("And this.")
    await h.a.ok(h.ana, "DELETE", `/v1/files/${gone}`)
    await h.a.ok(h.ana, "DELETE", `/v1/files/${id}`)
    later.resolve()
    await new Promise((r) => setTimeout(r, 50))
    assert.deepEqual(fs.readdirSync(path.dirname(h.e.opened[0]!)).filter((f) => f.endsWith(".mp3")), [])
  })
  test("when the sound takes too long the words go alone, and the next steps don't wait for it again", async (t) => {
    let waits = 0
    const h = await listening(t, [{ name: "note", description: "Notes it.", input: { type: "object", properties: {} }, run: async () => ({ text: "Noted" }) }], { wait: async () => { waits++ } }), made = Promise.withResolvers<void>()
    t.after(() => made.resolve())
    h.e.state.copies = made.promise
    h.a.ai.next.push(...Array.from({ length: 5 }, () => ({ name: "note", input: {} })))
    await h.say("Call me back.")
    assert.deepEqual([h.heard(), h.a.ai.asked.length, waits], [[], 6, 1])
  })
  test("with little memory one sound of each person is made at a time, also of what they spoke, and without the owner's limit all at once", async (t) => {
    const h = await listening(t), made = Promise.withResolvers<void>()
    t.after(() => made.resolve())
    h.e.state.copies = made.promise
    await h.use("stand-in")
    await h.say("One.")
    await h.say("Two.", { voice: true })
    await h.say("Three.")
    assert.equal(h.e.state.parts.length, 1)
    // Of the two that wait for the first one, only one begins with its end.
    const next = Promise.withResolvers<void>()
    t.after(() => next.resolve())
    h.e.state.copies = next.promise
    made.resolve()
    await until("the second", () => h.e.state.parts.length === 2)
    await h.ask("Hello")
    assert.equal(h.e.state.parts.length, 2)
    next.resolve()
    await until("the third", () => h.e.state.parts.length === 3)
    const more = Promise.withResolvers<void>()
    t.after(() => more.resolve())
    h.e.state.copies = more.promise
    await h.a.ok(h.ana, "PUT", "/v1/hearing", { keeps: null })
    for (const words of ["Four.", "Five."]) await h.say(words)
    await until("both", () => h.e.state.parts.length === 5)
  })
  test("one in which nobody speaks is heard too", async (t) => {
    const h = await listening(t)
    await h.say("", { text: "What song is this?" })
    assert.equal(h.heard().length, 1)
    assert.match(h.got(), /Nobody speaks in it\. You can't hear it, except if its sound comes with this message/)
  })
  test("the owner can keep it from models, and nobody else can", async (t) => {
    const h = await listening(t), ben = h.a.person("Ben", "member")
    assert.equal((await h.a.call(ben, "PUT", "/v1/hearing", { sounds: false })).status, 409)
    assert.equal((await h.a.call(h.ana, "PUT", "/v1/hearing", { sounds: "no" })).status, 400)
    assert.equal(parseHearing(await h.a.ok(h.ana, "PUT", "/v1/hearing", { sounds: false })).sounds, false)
    await h.say("Call me back.")
    assert.deepEqual([h.heard(), /Call me back/.test(h.got())], [[], true])
    await h.a.ok(h.ana, "PUT", "/v1/hearing", { sounds: true })
    await h.ask("And now?")
    assert.equal(h.heard().length, 1)
  })
  test("if its provider refuses sound, the answer comes from the words, and it gets none from then on", async (t) => {
    const h = await listening(t), { ask } = h.a.ai
    let refused = 0
    t.mock.method(h.a.ai, "ask", async (r: Parameters<typeof ask>[0]) => {
      if (r.messages.some((m) => "sounds" in m)) { refused++; throw new EngineError("refused", "ChatGPT answered with an error: Audio input is not supported by this model.") }
      return ask(r)
    })
    assert.equal((await h.say("say Hello", { voice: true })).m.state, "done")
    assert.equal((await h.ask("say Fine")).text, "Fine")
    assert.equal(refused, 1)
  })
  test("one that is refused while it listens hears that it can't, and goes on", async (t) => {
    const h = await listening(t), { ask } = h.a.ai
    h.e.state.long = 3000
    await h.say("We begin.")
    t.mock.method(h.a.ai, "ask", async (r: Parameters<typeof ask>[0]) => {
      if (r.messages.some((m) => "sounds" in m)) throw new EngineError("refused", "Audio input is not supported by this model.")
      return ask(r)
    })
    h.a.ai.next.push({ name: "hear_recording", input: { name: "voice.m4a", from: 0 } })
    assert.match((await h.ask("Listen closer")).text, /You can't hear this sound/)
    await h.ask("And now?")
    assert.ok(!h.has())
  })
  test("a task hears the recording of the message that it came from, and one that a bot got is quiet once something of it is forgotten", async (t) => {
    const note: Tool = { name: "note", description: "Notes it.", input: { type: "object", properties: {} }, work: true, run: async () => ({ text: "Noted" }) } // without one that works, there are no tasks
    const h = await listening(t, [note]), db = h.db(), id = await h.add("voice.m4a")
    h.a.ai.next.push({ name: "start_task", input: { title: "Listen", goal: "say Done" } })
    await h.send(h.chat, "Listen to it in a task", [id])
    ;(await h.nth(1)).end.resolve(lines([0, "We begin."]))
    const inTask = () => h.a.ai.asked.find((r) => r.tools.some((x) => x.name === "end_task"))
    await until("the task", () => inTask() !== undefined)
    assert.ok(inTask()!.tools.some((x) => x.name === "hear_recording"))
    await until("what the bot says of it", async () => (await h.a.messages(h.ana, h.chat)).filter((m) => m.from === "model" && m.state === "done").length === 2)
    // As if the bot had downloaded it.
    const answer = db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'model' ORDER BY created LIMIT 1").get(h.chat)!.id as string
    db.prepare("DELETE FROM message_files").run()
    db.prepare("UPDATE files SET made = ? WHERE id = ?").run(answer, id)
    await h.ask("Hello")
    assert.ok(h.has())
    db.prepare("INSERT INTO forgets (id, bot, at) VALUES ('f', ?, 1)").run(h.bot.id)
    db.prepare("INSERT INTO hidden (message, start, length, forget) VALUES (?, 0, 2, 'f')").run(answer)
    await h.ask("Hello")
    assert.ok(!h.has())
  })
  test("a longer one it hears in the parts that it asks for, for that answer only", async (t) => {
    const h = await listening(t)
    h.e.state.long = 3000
    const { id } = await h.say("We begin.", { text: "Listen" })
    assert.deepEqual([h.heard(), h.has(), h.e.state.parts], [[], true, []])
    const hear = async (input: object): Promise<string> => { h.a.ai.next.push({ name: "hear_recording", input }); return (await h.ask("Listen closer")).text }
    assert.match(await hear({ name: "Voice.m4a", from: "1:05" }), /from 1:05 to 3:05\./)
    assert.match(h.heard().join(), new RegExp(`^\\d+ tool ${mp3(65)}$`))
    assert.match(await hear({ name: "voice.m4a", from: 0, to: "30:00" }), /from 0:00 to 10:00\. For what comes after it, listen again from 10:00\./)
    assert.match(await hear({ name: "voice.m4a", from: "49:00", to: "55:00" }), /from 49:00 to 50:00\. You/)
    assert.match(await hear({ name: "voice.m4a", from: "59:00" }), /no sound at that moment/)
    assert.match(await hear({ name: "other.m4a", from: 0 }), /There is "voice\.m4a"/)
    assert.deepEqual(h.e.state.parts, [[65, 120], [0, 600], [2940, 360], [3540, 120]])
    await h.ask("And now?")
    assert.deepEqual(h.heard(), [])
    await h.use("stand-in")
    await h.ask("Hello")
    assert.ok(!h.has())
    // What was forgotten of it can't be taken out of its sound.
    await h.use("hearing")
    h.db().prepare("INSERT INTO forgets (id, bot, at) VALUES ('f', ?, 1)").run(h.bot.id)
    h.db().prepare("INSERT INTO unseen (message, nr, forget) SELECT message, nr, 'f' FROM message_files WHERE file = ?").run(id)
    await h.ask("Hello")
    assert.ok(!h.has())
    assert.match(h.got(), /We begin\./) // the words have their own way
  })
  test("what it listened to earlier makes room, and it hears that", async (t) => {
    const h = await listening(t)
    h.e.state.long = 3000
    await h.say("We begin.")
    h.a.ai.next.push(...[0, 600, 1200].map((from) => ({ name: "hear_recording", input: { name: "voice.m4a", from, to: from + 600 } })))
    await h.ask("Listen to all of it")
    assert.equal(h.heard().length, 2)
    assert.deepEqual(h.a.ai.asked.at(-1)!.messages.flatMap((m) => (m.from === "tool" ? [/You don't have the sound of "voice\.m4a" from 0:00 to 10:00 any more/.test(m.text)] : [])), [true, false, false])
  })
  test("the same recording sent twice counts twice, so what makes room can be heard with the tool", async (t) => {
    const h = await listening(t)
    h.e.state.long = 700
    const { id } = await h.say("One.")
    await h.send(h.chat, "Again", [id])
    await h.a.answered(h.ana, h.chat)
    assert.deepEqual([h.heard().length, h.has()], [1, true])
  })
  test("another person's recording with the same name is never heard, by itself or with the tool", async (t) => {
    const h = await listening(t), ben = h.a.person("Ben", "member"), theirs = h.a.bot(ben, "Moss"), chat = await h.a.chat(ben, theirs.id)
    h.e.state.long = 3000
    await h.say("This is Ana's.")
    const files = path.dirname(h.e.opened[0]!), copy = t.mock.method(h.e.o.opens!, "copy")
    await h.a.ok(ben, "PATCH", `/v1/chats/${chat}`, { model: { account: "stand-in", model: "hearing" } })
    const ask = async () => { h.a.ai.next.push({ name: "hear_recording", input: { name: "voice.m4a", from: 0 } }); await h.a.send(ben, chat, "Listen"); return (await h.a.answered(ben, chat)).text }
    await ask()
    assert.deepEqual([h.heard(), h.has(), copy.mock.callCount()], [[], false, 0])
    const id = await h.add("voice.m4a", false, ben)
    await h.a.call(ben, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "Here is mine", files: [id] })
    ;(await h.nth(2)).end.resolve(lines([0, "This is Ben's."]))
    await until("the answer", async () => (await h.a.messages(ben, chat)).some((m) => m.from === "person" && m.text === "Here is mine") && (await h.a.answered(ben, chat)).state === "done")
    await ask()
    assert.equal(copy.mock.callCount(), 1)
    assert.notEqual(path.dirname(copy.mock.calls[0]!.arguments[1]), files) // from their own folder
    assert.equal(h.heard().length, 1)
  })
  test("when there is more than a request can have, the oldest goes, and the bot hears which", async (t) => {
    const h = await listening(t)
    h.e.state.long = 700
    await h.say("One.")
    await h.say("Two.", { name: "clip.webm" })
    assert.deepEqual([h.heard().length, h.has()], [1, true])
    assert.match(h.heard()[0]!, /You also hear "clip\.webm"/)
    assert.match(h.a.ai.notes.at(-1)![0]!, /so you don't hear "voice\.m4a" any more/)
  })
  test("what was forgotten of a message goes with its sound, until that is taken back", async (t) => {
    const h = await listening(t)
    await h.say("My code is heron.", { voice: true })
    assert.equal(h.heard().length, 1)
    const m = (await h.said(h.chat))[0]!
    h.db().prepare("INSERT INTO forgets (id, bot, at) VALUES ('f', ?, 1)").run(h.bot.id)
    h.db().prepare("INSERT INTO hidden (message, start, length, forget) VALUES (?, 11, 5, 'f')").run(m.id)
    await h.ask("And now?")
    assert.deepEqual(h.heard(), [])
    h.db().prepare("DELETE FROM hidden").run()
    await h.ask("And now?")
    assert.equal(h.heard().length, 1)
  })
  test("without its sound a recording still has its words", async (t) => {
    const h = await listening(t)
    t.mock.method(h.e.o.opens!, "copy", async () => { throw new Error("broken") })
    const { m } = await h.say("Call me back.")
    assert.deepEqual([m.state, h.heard(), /Call me back/.test(h.got()), h.has()], ["done", [], true, true])
  })
  test("a restart goes on with each person's sounds in their own place, and so does turning hearing on again", async (t) => {
    const h = await listening(t, [], { wait: async () => {} }), ben = h.a.person("Ben", "member"), chat = await h.a.chat(ben, h.a.bot(ben, "Moss").id), made = Promise.withResolvers<void>()
    t.after(() => made.resolve())
    await h.a.ok(ben, "PATCH", `/v1/chats/${chat}`, { model: { account: "stand-in", model: "hearing" } })
    // The sound says whose file it is from.
    const { copy } = h.e.o.opens!
    t.mock.method(h.e.o.opens!, "copy", async (...x: Parameters<typeof copy>) => { const s = await copy(...x); fs.writeFileSync(x[2], x[1]); return s })
    h.e.state.copies = made.promise
    await h.say("This is Ana's.")
    const id = await h.add("voice.m4a", false, ben)
    await h.a.call(ben, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "Here is mine", files: [id] })
    ;(await h.nth(2)).end.resolve(lines([0, "This is Ben's."]))
    await h.a.answered(ben, chat)
    const dbs = [h.db, () => h.a.server.space(h.a.server.access(ben.person, ben.space))], [anas, bens] = h.e.opened.map((f) => path.dirname(f)), owed = () => dbs.map((db) => db().prepare("SELECT seconds FROM sounds").all().map((r) => r.seconds))
    assert.notEqual(anas, bens)
    assert.deepEqual(owed(), [[null], [null]])
    await h.a.ok(h.ana, "PUT", "/v1/hearing", { on: false })
    const tries = h.e.state.parts.length
    await h.a.ok(h.ana, "PUT", "/v1/hearing", { on: true })
    await until("both again", () => h.e.state.parts.length === tries + 2)
    await h.a.stop()
    h.e.state.copies = undefined
    await h.a.start()
    await until("both sounds", () => owed().flat().every((s) => s === 10))
    for (const [who, of, folder] of [[h.ana, h.chat, anas], [ben, chat, bens]] as const) {
      await h.a.send(who, of, "How do they sound?")
      await h.a.answered(who, of)
      assert.deepEqual(h.heard().map((s) => path.dirname(Buffer.from(s.split(" ")[2]!, "base64").toString())), [folder])
    }
  })
  test("that a sound is still to be made is saved with the words at the latest", async (t) => {
    const h = await listening(t), made = Promise.withResolvers<void>()
    t.after(() => made.resolve())
    h.e.state.copies = made.promise
    await h.use("stand-in")
    h.db().exec("CREATE TRIGGER full BEFORE INSERT ON sounds BEGIN SELECT RAISE(ABORT, 'full'); END")
    await h.send(h.chat, "", [await h.add("voice.m4a")])
    const one = await h.nth(1)
    await until("its try", () => h.e.state.parts.length === 1)
    h.db().exec("DROP TRIGGER full")
    one.end.resolve(lines([0, "Call me back."]))
    await h.a.answered(h.ana, h.chat)
    assert.deepEqual(h.db().prepare("SELECT seconds FROM sounds").all().map((r) => r.seconds), [null])
  })
  test("a restart goes on with a sound that wasn't made yet", async (t) => {
    const h = await listening(t), made = Promise.withResolvers<void>()
    t.after(() => made.resolve())
    h.e.state.copies = made.promise
    await h.use("stand-in")
    await h.say("Call me back.")
    await h.a.stop()
    h.e.state.copies = undefined
    await h.a.start()
    await until("its sound", () => h.db().prepare("SELECT 1 FROM sounds WHERE seconds IS NOT NULL").get() !== undefined)
    await h.use("hearing")
    await h.ask("How do they sound?")
    assert.equal(h.heard().length, 1)
  })
  test("a program has its memory once it says so, and not with its first word", async (t) => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fenir-"))), program = path.join(dir, "program.mjs"), go = path.join(dir, "go"), said: unknown[] = []
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    fs.writeFileSync(program, `import fs from "node:fs"
console.log('{"done":0}')
const wait = setInterval(() => { if (fs.existsSync(JSON.parse(process.argv[2]))) { clearInterval(wait); console.log('{"ready":true}\\n{"done":1}') } }, 5)`)
    let shown = 0
    const ends = run(pathToFileURL(program).href, go as never, [go], [], t.signal, (l) => said.push(l), () => shown++)
    await until("its first word", () => said.length === 1)
    assert.equal(shown, 0)
    fs.writeFileSync(go, "")
    await ends
    assert.deepEqual([shown, said], [1, [{ done: 0 }, { done: 1 }]])
  })
  test("two sounds of one person are made beside each other as soon as there is memory for both", async (t) => {
    let free = 2e9, looks = 0
    const h = await listening(t, [], { free: () => { looks++; return free }, looksMs: 5 }), made = Promise.withResolvers<void>(), loading: (() => void)[] = h.e.state.loading = []
    t.after(() => made.resolve())
    h.e.state.copies = made.promise
    await h.use("stand-in")
    await h.say("Call me back.")
    await h.say("And this.")
    // While the first one's program loads, what is free says nothing.
    looks = 0
    await new Promise((r) => setTimeout(r, 50))
    assert.deepEqual([looks, h.e.state.parts.length], [0, 1])
    free = 0.9e9
    loading[0]!()
    await until("looks", () => looks > 2)
    assert.equal(h.e.state.parts.length, 1)
    free = 1.1e9
    await until("the other one, while the first is still being made", () => h.e.state.parts.length === 2)
  })
  test("only a sound whose recording can't be opened is given up, and no crash of its program is", async (t) => {
    const h = await listening(t, [], { againMs: 1, free: () => 2e9 }), { copy } = h.e.o.opens!, owed = () => h.db().prepare("SELECT seconds FROM sounds").all().map((r) => r.seconds)
    let tries = 0
    const fails = t.mock.method(h.e.o.opens!, "copy", async (...x: Parameters<typeof copy>) => { if (++tries < 6) throw new Error("open.ts ended with 1"); return copy(...x) })
    await h.say("Call me back.")
    await until("its sound", () => owed()[0] === 10)
    fails.mock.mockImplementation(async () => { tries++; throw new Refused("Its sound couldn't be opened.") })
    tries = 0
    await h.say("And this.")
    await until("that there is none", () => tries === 1 && owed().length === 1)
    // What is wrong around it says nothing about the recording.
    fails.mock.mockImplementation(async (...x: Parameters<typeof copy>) => { if (++tries < 6) throw Object.assign(new Error("not allowed"), { code: "EACCES" }); return copy(...x) })
    tries = 0
    await h.say("And that.")
    await until("its sound", () => owed().length === 2 && owed()[1] === 10)
  })
  test("a sound that fails for a while, or can't be saved then, is tried again, and no answer waits for that", async (t) => {
    const h = await listening(t, [], { againMs: 1, wait: () => new Promise(() => {}) }), { copy } = h.e.o.opens!, full = Object.assign(new Error("no space left"), { code: "ENOSPC" })
    let fails = 5, made = 0
    t.mock.method(h.e.o.opens!, "copy", async (...x: Parameters<typeof copy>) => { if (fails-- > 0) throw full; made++; return copy(...x) })
    const row = () => h.db().prepare("SELECT 1 FROM sounds WHERE seconds IS NOT NULL").get()
    h.db().exec("CREATE TRIGGER full BEFORE UPDATE ON sounds BEGIN SELECT RAISE(ABORT, 'full'); END")
    assert.equal((await h.say("Call me back.")).m.state, "done")
    await until("its sound", () => made === 1)
    h.db().exec("DROP TRIGGER full")
    await until("that it is saved", () => row() !== undefined)
    assert.equal(made, 1)
    await h.ask("How do they sound?")
    assert.equal(h.heard().length, 1)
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
  test("of two in one message that waits, each has its own words, also when one is heard anew", async (t) => {
    const h = await home(t), chat = await h.open()
    const gate = Promise.withResolvers<void>()
    h.a.ai.held.until = gate.promise
    h.a.ai.plans.set("one", ["say Hello"])
    await h.send(chat, "follow one", [])
    await until("the answer to begin", () => h.a.ai.notes.length === 1)
    const two = [await h.add("voice.webm", true), await h.add("voice.m4a", true)], id = randomUUID(), text = async () => (await h.said(chat)).find((m) => m.id === id)?.text
    for (const [i, words] of ["First.", "Second."].entries()) { (await h.nth(i + 1)).end.resolve(lines([0, words])); await until("the words", async () => (await h.get(two[i]!)).words === words) }
    const send = async () => (await h.a.call(h.ana, "POST", `/v1/chats/${chat}/messages`, { id, text: "Note:", files: two, how: "queue" })).status
    assert.equal(await send(), 200)
    const waits = h.db().prepare("SELECT text FROM waiting").get()
    assert.equal(waits!.text, "Note:")
    assert.equal(await send(), 200)
    gate.resolve()
    await until("it to go in", async () => await text() === "Note:\n\nFirst.\n\nSecond.")
    await h.a.answered(h.ana, chat)
    await h.a.ok(h.ana, "PUT", `/v1/files/${two[0]}/heard`, { language: "de" })
    ;(await h.nth(3)).end.resolve(lines([0, "Erstens."]))
    await until("the new words", async () => await text() === "Note:\n\nErstens.\n\nSecond.")
    await h.a.ok(h.ana, "PUT", `/v1/files/${two[0]}/heard`, { language: "yue" })
    ;(await h.nth(4)).end.resolve({ lines: [] })
    await until("no words", async () => await text() === "Note:\n\nSecond.")
    // The same message once more, when one of them is gone.
    await h.a.ok(h.ana, "DELETE", `/v1/files/${two[1]}`)
    assert.deepEqual([await send(), await text()], [200, "Note:\n\nSecond."])
  })
  test("a file that they name aloud is given to the bot, as if they had typed its name", async (t) => {
    const h = await home(t), chat = await h.open(), id = await h.add("voice.mp3")
    ;(await h.nth(1)).end.resolve({ lines: [] })
    await until("the end", async () => (await h.get(id)).heard?.state === "none")
    await h.send(chat, "", [await h.add("voice.webm", true)])
    assert.deepEqual((await h.get(id)).bots, [])
    ;(await h.nth(2)).end.resolve(lines([0, "Look at voice.mp3 please."]))
    await until("its bot to have it", async () => (await h.get(id)).bots.some((b) => b.id === h.bot.id && b.given))
  })
  test("a message whose recording was deleted while it waited can be sent once more", async (t) => {
    const h = await home(t), chat = await h.open(), gate = Promise.withResolvers<void>(), id = randomUUID()
    h.a.ai.held.until = gate.promise
    h.a.ai.plans.set("one", ["say Hello"])
    await h.send(chat, "follow one", [])
    const two = [await h.add("voice.webm", true), await h.add("voice.m4a", true)]
    for (const [i, words] of ["First.", "Second."].entries()) { (await h.nth(i + 1)).end.resolve(lines([0, words])); await until("the words", async () => (await h.get(two[i]!)).words === words) }
    const send = async () => (await h.a.call(h.ana, "POST", `/v1/chats/${chat}/messages`, { id, text: "Note:", files: two, how: "queue" })).status
    assert.equal(await send(), 200)
    await h.a.ok(h.ana, "DELETE", `/v1/files/${two[0]}`)
    gate.resolve()
    await until("it to go in", async () => (await h.said(chat)).find((m) => m.id === id)?.text === "Note:\n\nFirst.\n\nSecond.")
    assert.equal(await send(), 200)
  })
  test("what was forgotten stays so when an earlier recording gets its words later", async (t) => {
    const h = await home(t), chat = await h.open(), two = [await h.add("voice.webm", true), await h.add("voice.m4a", true)], db = h.db()
    ;(await h.nth(2)).end.resolve(lines([0, "Buy a red canoe."]))
    await h.a.ok(h.ana, "PUT", `/v1/files/${two[0]}/heard`, { language: null })
    await until("the words", async () => (await h.get(two[1]!)).words !== undefined)
    await h.send(chat, "A note:", two)
    const m = (await h.said(chat))[0]!
    db.prepare("INSERT INTO forgets (id, bot, at) VALUES ('f', ?, 1)").run(h.bot.id)
    db.prepare("INSERT INTO hidden (message, start, length, forget) VALUES (?, 15, 9, 'f')").run(m.id)
    await h.a.ok(h.ana, "PUT", `/v1/files/${two[0]}/heard`, {})
    ;(await h.nth(3)).end.resolve(lines([0, "Listen."]))
    const now = "A note:\n\nListen.\n\nBuy a red canoe."
    await until("the new words", async () => (await h.said(chat))[0]!.text === now)
    assert.doesNotMatch(readable(db)(m.id, now), /canoe/)
  })
  test("what was forgotten of it stays so when it is heard anew", async (t) => {
    const h = await home(t), chat = await h.open(), id = await h.add("voice.webm", true)
    ;(await h.nth(1)).end.resolve(lines([0, "Buy a red canoe."]))
    await h.send(chat, "A note:", [id])
    await h.a.answered(h.ana, chat)
    const m = (await h.said(chat))[0]!, db = h.db()
    db.prepare("INSERT INTO forgets (id, bot, at) VALUES ('f', ?, 1)").run(h.bot.id)
    db.prepare("INSERT INTO hidden (message, start, length, forget) VALUES (?, 15, 9, 'f')").run(m.id)
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: "de" })
    ;(await h.nth(2)).end.resolve(lines([0, "So buy the red canoe."]))
    await until("the new words", async () => (await h.said(chat))[0]!.text === "A note:\n\nSo buy the red canoe.")
    assert.equal(readable(db)(m.id, "A note:\n\nSo buy the red canoe."), "A note:[removed by the person]")
  })
  test("a bot doesn't look for what is worth remembering before the words are there", async (t) => {
    const h = await home(t), chat = await h.open(), db = h.db(), id = await h.add("voice.webm", true)
    const unread = () => unreadChats(db, h.bot.id).map((c) => c.chat)
    await h.send(chat, "", [id])
    assert.deepEqual(unread(), [])
    db.prepare("UPDATE chats SET noticed = 9e15 WHERE id = ?").run(chat) // it read on meanwhile
    ;(await h.nth(1)).end.resolve(lines([0, "I have a boat."]))
    await until("the words", async () => (await h.said(chat))[0]!.text !== "")
    assert.deepEqual(unread(), [chat])
  })
  test("it goes ahead of long recordings, and a file that is no recording is none of the person's words", async (t) => {
    const h = await home(t), long = [await h.add("voice.mp3"), await h.add("voice.ogg")], own = await h.add("voice.webm", true)
    await h.nth(2) // while the first is still being heard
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
    assert.equal((await h.a.call(ben, "PUT", "/v1/hearing", { mine: ["en"], on: false })).status, 400)
    assert.deepEqual((await of(ben)).mine, ["de"])
    for (const mine of [[], ["tlh"]]) assert.equal((await h.a.call(ben, "PUT", "/v1/hearing", { mine })).status, 409)
    assert.equal((await h.a.call(ben, "PUT", "/v1/hearing", { on: false })).status, 409)
    assert.equal((await h.a.call(ben, "PUT", "/v1/hearing", { keeps: null })).status, 409)
    assert.equal((await h.a.call(h.ana, "PUT", "/v1/hearing", { keeps: 0 })).status, 400)
    assert.equal((await of(ben)).keeps, 1000)
    const id = await h.add("voice.m4a")
    await h.nth(1)
    await h.a.ok(h.ana, "PUT", "/v1/hearing", { on: false })
    await until("the end", async () => (await h.get(id)).heard?.state === "failed")
    assert.equal((await h.get(await h.add("voice.mp3"))).heard, undefined)
  })
  test("the owner says how much memory has to be free for that, or that nothing waits for it", async (t) => {
    const h = await home(t, { free: () => 5e8 })
    for (const name of ["voice.mp3", "voice.ogg", "voice.m4a", "voice.wav"] as const) await h.add(name)
    await h.nth(1)
    assert.equal(h.e.all.length, 1)
    await h.a.ok(h.ana, "PUT", "/v1/hearing", { keeps: 400 })
    await h.nth(2)
    assert.equal(h.e.all.length, 2, "what that one takes has to show first")
    assert.equal(parseHearing(await h.a.ok(h.ana, "PUT", "/v1/hearing", { keeps: null })).keeps, null)
    await h.nth(4)
  })
  test("nobody waits for somebody else's recording, and more are heard at once as long as there is memory", async (t) => {
    let free = 0
    const h = await home(t, { free: () => free }), ben = h.a.person("Ben", "member"), ids = [await h.add("voice.mp3"), await h.add("voice.ogg"), await h.add("voice.m4a")]
    await h.nth(1)
    await h.add("voice.mp3", false, ben)
    await h.nth(2)
    assert.equal(h.e.all.length, 2, "without memory it is one of each person")
    free = 2e9
    await h.add("voice.ogg", false, ben) // one more begins, and what that takes has to show first
    await h.nth(3)
    assert.equal(h.e.all.length, 3)
    for (let n = 1; n <= 5; n++) (await h.nth(n)).end.resolve(lines([0, "Hello."]))
    for (const id of ids) await until("the end", async () => (await h.get(id)).heard?.state === "done")
  })
  test("how much memory is free counts what the computer would give up", () => {
    const said = "Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                               10000.\nPages active:                            400000.\nPages inactive:                          380000.\nPages speculative:                         5000.\nPages wired down:                        150000.\nPages purgeable:                           7000.\nFile-backed pages:                       200000.\nAnonymous pages:                         585000.\n"
    assert.equal(freeOnMac(said), 217_000 * 16384)
    assert.ok(Number.isNaN(freeOnMac("something else")))
    const now = freeMemory()
    assert.ok(now > 0 && now <= os.totalmem(), String(now))
    if (process.platform === "darwin") assert.ok(now > os.freemem() / 2, `${now} of ${os.freemem()}`) // it is read from the system's own program
  })
  test("what it needs is fetched when somebody needs it, again if that failed, and a wrong file is never used", async (t) => {
    const right = Buffer.from("a model"), sent = { it: Buffer.from("not it") }, web = createServer((_, res) => res.end(sent.it)).listen(0, "127.0.0.1")
    await once(web, "listening")
    t.after(() => web.close())
    const e = ears(), file = { name: "model", from: `http://127.0.0.1:${(web.address() as AddressInfo).port}/`, size: right.length, sha256: createHash("sha256").update(right).digest("hex") }
    const h = await home(t, { againMs: 20, hears: { ...e.o.hears!, needs: () => [file], hear: async (dir) => ({ language: "en", lines: [{ at: 0, text: fs.readFileSync(`${dir}/model`, "utf8") }] }) } })
    const id = await h.add("voice.m4a", true)
    const problem = async () => parseHearing(await h.a.ok(h.ana, "GET", "/v1/hearing")).problem
    // While it tries again, that isn't said for a moment.
    await until("that the download failed", async () => /couldn't be downloaded.* tries again by itself/.test(await problem() ?? ""))
    await until("the same at the recording", async () => /couldn't be downloaded/.test((await h.get(id)).heard?.problem ?? ""))
    sent.it = right
    await until("the words", async () => (await h.get(id)).words === "a model")
    assert.equal(await problem(), undefined)
  })
  test("that something couldn't be downloaded is said only where it is missing", async (t) => {
    const e = ears(), file = { name: "model", from: "http://127.0.0.1:1/", size: 7, sha256: "0" }
    const h = await home(t, { hears: { ...e.o.hears!, needs: (languages) => (languages.includes("de") ? [file] : []) } }), id = await h.add("voice.m4a")
    const problem = async () => parseHearing(await h.a.ok(h.ana, "GET", "/v1/hearing")).problem
    await until("the first to be heard", () => e.all.length === 1)
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: "de" })
    await until("the download to fail", problem)
    await h.a.ok(h.ana, "PUT", `/v1/files/${id}/heard`, { language: null })
    const other = await h.add("voice.ogg")
    await until("the other to be heard", () => e.all.length === 2)
    assert.deepEqual((await h.get(other)).heard, { state: "waits" })
    assert.equal(await problem(), undefined)
  })
})
