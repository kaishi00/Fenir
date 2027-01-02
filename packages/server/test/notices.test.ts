// Which answers a person is told about, on which of their devices, and what happens when that goes wrong.
import { nameDrawings } from "@fenir/protocol"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { until } from "../../runner/test/helpers.ts"
import { preview, worth } from "../src/notices/policy.ts"
import { app, type App, type Device } from "./app.ts"
import { carrier } from "./carrier.ts"

const quick = { settleMs: 150, againMs: 100 }
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function listen(a: App, d: Device, o: { id?: string; to?: string; preview?: boolean } = {}): Promise<string> {
  const id = o.id ?? randomUUID()
  await a.ok(d, "PUT", "/v1/notices/device", { id, transport: "test", address: o.to ?? `to:${id}`, preview: o.preview ?? true })
  return id
}
/** A clock that only the test moves on, so that a slow computer isn't late for anything. */
function clock() {
  let at = Date.now()
  return { now: () => at, on(ms: number): void { at += ms } }
}
/** Ana with a device that is told, and a session. */
async function ana(t: TestContext, o: Parameters<typeof app>[1] = {}, c = carrier()) {
  const a = await app(t, { transports: [c], ...quick, ...o }), ana = a.person("Ana", "owner"), device = await listen(a, ana), chat = await a.chat(ana)
  return { a, c, ana, device, chat }
}

test("what is worth telling is decided by how an answer ended", () => {
  assert.deepEqual(["done", "too-long", "failed", "interrupted", "stopped", null].map((e) => worth(e as never)), ["answered", "answered", "needs-you", "needs-you", undefined, undefined])
})

test("the preview is the beginning of an answer, in plain words", () => {
  assert.equal(preview("## Tea\n\n**Two** spoons of [green tea](https://example.com/x), `80 °C`.\n\n- wait\n- drink"), "Tea Two spoons of green tea, 80 °C. wait drink")
  assert.equal(preview(nameDrawings("Here:\n\n```chart\n{\"kind\":\"bar\"}\n```\n\nand\n\n```mermaid\nflowchart LR")), "Here: Chart and Diagram")
  const long = preview("😀".repeat(500))
  assert.ok([...long].length <= 180 && long.endsWith("…") && !long.includes("\ufffd"))
  assert.equal(preview(`${" ".repeat(3999)}😀 tea`), "😀") // cut between letters, never inside one
  assert.equal(preview("2 * 3 * 4 = 24 and snake_case_name"), "2 * 3 * 4 = 24 and snake_case_name")
})

test("each way an answer can end tells the person, or doesn't", { tags: ["notify.answer"] }, async (t) => {
  const { a, c, ana: d, device, chat } = await ana(t)
  for (const [i, [text, why, said]] of ([["say Tea is ready", "answered", "Tea is ready"], ["fail", "needs-you", undefined], ["end early This is as far", "needs-you", undefined]] as const).entries()) {
    await a.send(d, chat, text)
    const m = await a.answered(d, chat)
    await until("the notice", () => c.sent.length === i + 1)
    const { told, device: to, until: end } = c.sent[i]!
    assert.deepEqual([to, told.chat, told.bot, told.why], [device, chat, "Fenir", why])
    assert.equal(told.preview, said ?? m.problem)
    assert.ok(end > Date.now() + 23 * 3600_000)
  }
  assert.equal(new Set(c.sent.map((s) => s.told.id)).size, 3)
  // One that they stopped themselves.
  await a.send(d, chat, "hang")
  await a.ok(d, "POST", `/v1/chats/${chat}/stop`, { message: (await a.messages(d, chat)).at(-1)!.id })
  await pause(500)
  assert.equal(c.sent.length, 3)
})

test("reading in time, on any device, keeps a chat quiet, and being in another chat doesn't", { tags: ["notify.answer"] }, async (t) => {
  const time = clock(), { a, c, ana: d, chat } = await ana(t, { now: time.now }), computer = a.device(d.person), other = await a.chat(d)
  await a.send(d, chat, "say Read")
  await a.send(d, other, "say Not read")
  const m = await a.answered(d, chat)
  await a.ok(computer, "PUT", `/v1/chats/${chat}/read`, { message: m.id })
  await a.answered(d, other)
  await pause(300)
  assert.equal(c.sent.length, 0)
  time.on(quick.settleMs)
  await until("the other", () => c.sent.length > 0)
  await pause(500)
  assert.deepEqual(c.sent.map((s) => s.told.chat), [other])
})

test("a chat that is deleted in time, and an answer to a deleted chat, tell nothing", async (t) => {
  const time = clock(), { a, c, ana: d, chat } = await ana(t, { now: time.now }), other = await a.chat(d)
  await a.send(d, chat, "say Gone soon")
  await a.answered(d, chat)
  await a.ok(d, "DELETE", `/v1/chats/${chat}`)
  await a.send(d, other, `slow ${"word ".repeat(4)}`)
  await a.ok(d, "DELETE", `/v1/chats/${other}`)
  // Twice, because a notice made only now would have its own time to wait.
  for (let i = 0; i < 2; i++) { time.on(quick.settleMs); await pause(400) }
  assert.deepEqual(c.sent, [])
})

test("a newer answer takes the place of one that hasn't gone out", async (t) => {
  let works = false
  const { a, c, ana: d, chat } = await ana(t, {}, carrier(() => (works ? "handed-over" : "unknown")))
  await a.send(d, chat, "say One")
  await a.answered(d, chat)
  await until("a try", () => c.sent.length > 0)
  // Asked without anyone having read the first: what counts is that there is something newer.
  await a.send(d, chat, "say Two")
  await a.answered(d, chat)
  works = true
  await until("the second", () => c.sent.some((s) => s.told.preview === "Two"))
  await pause(500)
  assert.equal(c.sent.filter((s) => s.told.preview === "Two").length, 1)
  assert.equal(c.sent.at(-1)!.told.preview, "Two")
})

test("a newer answer waits for the one before it that is on its way, so that it comes last", async (t) => {
  const { a, c, ana: d, chat } = await ana(t), held = Promise.withResolvers<"unknown">()
  c.how = () => (c.sent.length === 1 ? held.promise : "handed-over")
  await a.send(d, chat, "say Old")
  await until("the old one to be on its way", () => c.sent.length === 1)
  await a.send(d, chat, "say New")
  await a.answered(d, chat)
  await pause(400)
  assert.equal(c.sent.length, 1)
  held.resolve("unknown")
  await until("the new one", () => c.sent.length === 2)
  await pause(300)
  assert.deepEqual(c.sent.map((s) => s.told.preview), ["Old", "New"])
})

test("every device of the person is told, each as it was set up, and one that is gone isn't asked again", { tags: ["notify.answer"] }, async (t) => {
  const { a, c, ana: d, device, chat } = await ana(t), phone = a.device(d.person), quiet = await listen(a, phone, { preview: false }), old = await listen(a, phone, { to: "to:old" })
  c.how = (s) => (s.to === "to:old" ? "gone" : "handed-over")
  await a.send(d, chat, "say Tea is ready")
  await until("all three", () => c.sent.length === 3)
  const by = Object.fromEntries(c.sent.map((s) => [s.device, s.told]))
  assert.deepEqual([by[device]!.preview, by[quiet]!.preview, by[quiet]!.bot], ["Tea is ready", null, "Fenir"])
  assert.equal(by[device]!.id, by[quiet]!.id)
  await until("it to be removed", async () => (await a.call(phone, "DELETE", `/v1/notices/device/${old}`)).status === 404)
  await a.send(d, chat, "say And cake")
  await until("the next", () => c.sent.length === 5)
  await pause(300)
  assert.equal(c.sent.length, 5)
})

test("what didn't go out is tried again with the same ID, as long as nobody has read it", { tags: ["notify.answer"] }, async (t) => {
  const results = [{ again: 200 }, "unknown", new Error("broken")] as const
  const { a, c, ana: d, chat } = await ana(t, {}, carrier(() => { const r = results[c.sent.length - 1]; if (r instanceof Error) throw r; return r ?? "handed-over" }))
  await a.send(d, chat, "say Tea")
  await until("the fourth try", () => c.sent.length === 4)
  await pause(400)
  assert.deepEqual([c.sent.length, new Set(c.sent.map((s) => s.told.id)).size], [4, 1])
  c.how = () => "unknown"
  await a.send(d, chat, "say Cake")
  const m = await a.answered(d, chat)
  await until("a try", () => c.sent.length > 4)
  await a.ok(d, "PUT", `/v1/chats/${chat}/read`, { message: m.id })
  await pause(50)
  const { length } = c.sent
  await pause(600)
  assert.equal(c.sent.length, length)
  // One that the service doesn't want isn't sent again either.
  c.how = () => "refused"
  await a.send(d, chat, "say Bread")
  await until("one more", () => c.sent.length === length + 1)
  await pause(400)
  assert.equal(c.sent.length, length + 1)
})

test("a day later nobody is told any more", async (t) => {
  let ahead = 0
  const { a, c, ana: d, chat } = await ana(t, { now: () => Date.now() + ahead }, carrier(() => "unknown"))
  await a.send(d, chat, "say Tea")
  await until("a try", () => c.sent.length > 0)
  ahead = 24 * 3600_000
  await pause(200)
  const { length } = c.sent
  await pause(700)
  assert.equal(c.sent.length, length)
})

test("a server that stops at any moment tells it after its next start, before anyone asks it anything", { tags: ["notify.answer"] }, async (t) => {
  let ahead = 0
  const { a, c, ana: d, chat } = await ana(t, { settleMs: 10_000, now: () => Date.now() + ahead })
  // While the answer is being written.
  await a.send(d, chat, "hang")
  a.db(d).prepare("UPDATE messages SET began = NULL WHERE state = 'writing'").run() // as one of an older Fenir, which doesn't go on by itself
  await a.stop()
  await a.start()
  await until("the start to find it", () => { ahead += 1000; return ahead > 12_000 })
  await a.stop()
  await a.start()
  await until("the first", () => c.sent.length === 1)
  assert.equal(c.sent[0]!.told.why, "needs-you")
  // Between saving it and sending it.
  await a.send(d, chat, "say Tea")
  await a.answered(d, chat)
  await a.stop()
  ahead += 11_000
  // Between sending it and knowing what came of it.
  let sent = () => {}
  const out = new Promise<void>((go) => { sent = go })
  c.how = () => { sent(); return new Promise(() => {}) }
  await a.start()
  await out
  await a.stop()
  c.how = () => "handed-over"
  await a.start()
  await until("the same again", () => c.sent.length === 3)
  assert.equal(c.sent[1]!.told.preview, "Tea")
  assert.deepEqual(c.sent[2]!.told, c.sent[1]!.told)
})

test("a service that doesn't answer holds up no answer, no list and no other person", async (t) => {
  const { a, c, ana: d, chat } = await ana(t), ben = a.person("Ben"), his = await listen(a, ben)
  for (let i = 0; i < 6; i++) await listen(a, d)
  c.how = (s) => (s.device === his ? "handed-over" : new Promise(() => {}))
  await a.send(d, chat, "say Tea")
  await until("four at once", () => c.sent.length === 4)
  const at = Date.now()
  await a.send(d, chat, "say More")
  assert.equal((await a.answered(d, chat)).text, "More")
  await a.ok(d, "GET", "/v1/chats")
  await a.send(ben, await a.chat(ben), "say His")
  await until("Ben's", () => c.sent.some((s) => s.device === his))
  assert.ok(Date.now() - at < 3000)
  assert.equal(c.sent.filter((s) => s.device !== his).length, 4)
})

test("a device belongs to one session, and an ended one is told nothing, whatever was on its way", async (t) => {
  const time = clock(), { a, c, ana: d, chat } = await ana(t, { now: time.now }), phone = a.device(d.person), other = a.device(d.person)
  await listen(a, phone, { to: "to:phone" })
  await listen(a, other, { to: "to:other" })
  await a.send(d, chat, "say Tea")
  await a.answered(d, chat)
  a.people.end(d.person, phone.session)
  a.server.db.prepare("DELETE FROM sessions WHERE id = ?").run(other.session) // by another program
  time.on(quick.settleMs)
  await until("the one that is left", () => c.sent.length > 0)
  await pause(500)
  assert.ok(c.sent.every((s) => !["to:phone", "to:other"].includes(s.to)))
})

test("the same address moves to whoever signs in there next", async (t) => {
  const { a, c, ana: d, chat } = await ana(t), ben = a.person("Ben")
  await listen(a, d, { to: "to:browser" })
  const his = await listen(a, ben, { to: "to:browser" })
  await a.send(d, chat, "say Hers")
  await until("hers", () => c.sent.length === 1)
  await a.send(ben, await a.chat(ben), "say His")
  await until("his", () => c.sent.length === 2)
  await pause(300)
  assert.deepEqual(c.sent.filter((s) => s.to === "to:browser").map((s) => [s.device, s.told.preview]), [[his, "His"]])
})

test("a device is set up, changed, tried and removed", async (t) => {
  const { a, c, ana: d, device, chat } = await ana(t)
  assert.deepEqual(await a.ok(d, "POST", `/v1/notices/device/${device}/test`), { result: "handed-over" })
  assert.deepEqual([c.sent[0]!.told.why, c.sent[0]!.told.chat, c.sent[0]!.device], ["test", null, device])
  c.how = () => ({ again: 5000 })
  assert.deepEqual(await a.ok(d, "POST", `/v1/notices/device/${device}/test`), { result: "again" })
  c.how = () => "handed-over"
  await listen(a, d, { id: device, preview: false })
  await a.send(d, chat, "say Tea")
  await until("it", () => c.sent.length === 3)
  assert.equal(c.sent[2]!.told.preview, null)
  await a.ok(d, "DELETE", `/v1/notices/device/${device}`)
  await a.send(d, chat, "say Cake")
  await a.answered(d, chat)
  await pause(400)
  assert.equal(c.sent.length, 3)
  assert.equal((await a.call(d, "POST", `/v1/notices/device/${device}/test`)).status, 404)
  // What can't be reached is said when it is set up.
  const put = (o: object) => a.call(d, "PUT", "/v1/notices/device", { id: randomUUID(), transport: "test", address: "to:x", preview: true, ...o })
  assert.deepEqual([(await put({ address: "elsewhere" })).status, (await put({ transport: "pigeon" })).status, (await put({ preview: "yes" })).status], [409, 409, 400])
})

test("a send that is over leaves nothing behind that waits for the server's end", async (t) => {
  const { a, c, ana: d, device } = await ana(t), signals: AbortSignal[] = []
  c.how = (_, signal) => { signals.push(signal); return "handed-over" }
  await a.ok(d, "POST", `/v1/notices/device/${device}/test`)
  assert.equal(signals.length, 1)
  assert.ok(signals[0]!.aborted)
})

test("one test at a time, and none for a device whose session has run out", async (t) => {
  let ahead = 0
  const { a, c, ana: d, device } = await ana(t, { now: () => Date.now() + ahead }), at = (id: string) => a.call(d, "POST", `/v1/notices/device/${id}/test`)
  const held = Promise.withResolvers<"handed-over">()
  c.how = () => held.promise
  const first = at(device)
  await until("the first", () => c.sent.length === 1)
  assert.equal((await at(device)).status, 429)
  held.resolve("handed-over")
  assert.equal((await first).status, 200)
  assert.equal((await at(device)).status, 200)
  assert.equal(c.sent.length, 2)
  // Ana's phone wasn't used for so long that its session has run out, and the computer was.
  const phone = await listen(a, a.device(d.person))
  a.server.db.prepare("UPDATE sessions SET seen = 0 WHERE id = (SELECT session FROM targets WHERE id = ?)").run(phone)
  assert.equal((await at(phone)).status, 404)
  assert.equal(c.sent.length, 2)
})

test("when the saved notices can't be opened, they are looked at again later", async (t) => {
  const { a, c, ana: d, chat } = await ana(t), { access } = a.server, log = t.mock.method(console, "error", () => {})
  await a.send(d, chat, "say Tea")
  await a.answered(d, chat)
  a.server.access = () => { throw new Error("busy") }
  await until("a try", () => log.mock.callCount() > 0)
  a.server.access = access
  await until("the notice", () => c.sent.length === 1)
})

test("the address is sealed, and nothing that was said is saved a second time", async (t) => {
  const { a, ana: d, chat } = await ana(t, { settleMs: 60_000 })
  await listen(a, d, { to: "to:a-secret-address" })
  await a.send(d, chat, "say Something private")
  await a.answered(d, chat)
  assert.ok(!JSON.stringify(a.server.db.prepare("SELECT * FROM targets").all()).includes("secret-address"))
  const db = a.server.space(a.server.access(d.person, d.space))
  assert.equal(db.prepare("SELECT 1 FROM notices").all().length, 1)
  assert.ok(!JSON.stringify([db.prepare("SELECT * FROM notices").all(), db.prepare("SELECT * FROM deliveries").all()]).includes("private"))
})

test("what is worth telling and what is saved know no transport", () => {
  const imports = (file: string) => [...fs.readFileSync(path.join(import.meta.dirname, "..", "src", "notices", file), "utf8").matchAll(/^import (?!type).*from "(.+)"/gm)].map((m) => m[1])
  assert.deepEqual(imports("policy.ts"), [])
  assert.ok(imports("store.ts").every((m) => ["./policy.ts", "../storage.ts", "node:crypto"].includes(m!)), String(imports("store.ts")))
})
