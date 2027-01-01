// What an iPhone is told through the relay, and what is taken away from it again. The relay has tests of its own.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import { until } from "../../runner/test/helpers.ts"
import { pushService, topicOf } from "../../../e2e/push.ts"
import type { Tool } from "../src/answers.ts"
import type { Question } from "../src/approvals.ts"
import { writingIn } from "../src/web/pages.ts"
import { openPhones } from "../src/notices/iphone.ts"
import { seal } from "../src/notices/seal.ts"
import type { Told } from "../src/notices/send.ts"
import type { WebPush } from "../src/notices/webpush.ts"
import { openServer } from "../src/storage.ts"
import examples from "../../../contract/iphone.json" with { type: "json" }
import { app, type App, type Device } from "./app.ts"

/** What the app is tested with has the same parts, in the same order, as what it really gets. */
const like = (name: string, got: Record<string, unknown>) => { const { urgency: _, topic: __, ...rest } = got; assert.deepEqual(parts(rest), parts(JSON.parse(examples.examples.find((x) => x.name === name)!.opens)), name) }
const parts = (x: unknown): unknown => (Array.isArray(x) ? "list" : x && typeof x === "object" ? Object.entries(x).map(([k, v]) => [k, parts(v)]) : x === null ? null : typeof x)
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
const asks: Question = { of: "command", value: "rm -r old\n# 旧", title: "Fenir wants to run a command on Fenir’s computer.", may: ["once", "chat", "always"] }
async function setting(t: TestContext, o: { question?: Question; now?: () => number } = {}) {
  const relay = await pushService(), ran: string[] = []
  t.after(() => relay.close())
  const a = await app(t, { relayAt: [relay.origin], settleMs: 50, againMs: 100, ...(o.now ? { now: o.now } : {}), tools: (_, approvals): Tool[] => [{
    name: "try", description: "Runs a command.", input: { type: "object", properties: {} },
    async run(of, chat, _input, signal) {
      const said = await approvals.ask(of, chat, writingIn(a.server.space(of), chat), o.question ?? asks, signal)
      if (said === "once") ran.push(chat)
      return { text: said }
    },
  }] }), ana = a.person("Ana", "owner"), computer = a.device(ana.person)
  await a.ok(ana, "PUT", "/v1/notices/relay", { relay: relay.origin })
  async function phone(d: Device, more: { id?: string; preview?: boolean } = {}) {
    const s = relay.subscriber(), id = more.id ?? randomUUID()
    await a.ok(d, "PUT", "/v1/notices/device", { id, transport: "iphone", address: s.subscription, preview: more.preview ?? true })
    return { id, got: () => relay.got.filter((g) => g.to === s.subscription.endpoint).map((g) => ({ ...JSON.parse(s.open(g.body)), urgency: g.headers.urgency, topic: g.headers.topic })) }
  }
  const read = async (chat: string) => { const m = await a.answered(ana, chat); await a.ok(computer, "PUT", `/v1/chats/${chat}/read`, { message: m.id }) }
  return { relay, ran, a, ana, computer, phone, read, chat: await a.chat(ana) }
}
const answer = (a: App, d: Device, id: string, said: string) => a.call(d, "POST", `/v1/approvals/${id}`, { answer: said })

describe("an iPhone", { tags: ["notify.iphone"] }, () => {
  test("is told of an answer, and what was read elsewhere is taken away without a word of it", async (t) => {
    const { a, ana, phone, read, chat } = await setting(t), p = await phone(ana)
    await a.send(ana, chat, "say Tea is ready")
    await until("the notification", () => p.got().length === 1)
    const { id, at, ...rest } = p.got()[0]!
    assert.ok(id && at)
    assert.deepEqual(rest, { device: p.id, chat, slot: null, bot: "Fenir", why: "answered", preview: "Tea is ready", urgency: "high", topic: topicOf(chat) })
    await read(chat)
    await until("it to be taken away", () => p.got().length === 2)
    like("answered", p.got()[0]!)
    like("gone", p.got()[1]!)
    assert.deepEqual(p.got()[1], { device: p.id, gone: [id], urgency: "very-low", topic: "gone" })
    await pause(300)
    assert.equal(p.got().length, 2)
  })

  test("is told quietly at most twice an hour, and the next notification brings the rest", async (t) => {
    let time = Date.now()
    const { a, ana, phone, read, chat } = await setting(t, { now: () => time }), p = await phone(ana), other = await a.chat(ana), quiet = () => p.got().filter((g) => g.urgency === "very-low").length
    const round = async (n: number) => { const before = p.got().length; await a.send(ana, chat, `say ${n}`); await a.answered(ana, chat); time += 100; await until(`notification ${n}`, () => p.got().slice(before).some((g) => g.preview === String(n))); await read(chat) }
    for (const n of [1, 2]) { await round(n); await until(`quiet ${n}`, () => quiet() === n) }
    await round(3)
    await pause(400)
    assert.equal(quiet(), 2)
    const third = p.got().at(-1)!
    assert.equal(third.preview, "3")
    await a.send(ana, other, "say 4")
    await a.answered(ana, other)
    time += 100
    await until("the fourth", () => p.got().at(-1)!.preview === "4")
    assert.deepEqual(p.got().at(-1)!.gone, [third.id])
    await read(other)
    await pause(300)
    assert.equal(quiet(), 2)
    // An hour later there is room for it. Any change has the server look.
    time += 3600_000
    await a.send(ana, chat, "say 5")
    await until("the third quiet one", () => quiet() === 3)
  })

  test("gets all of a question that waits, and an answer from there counts once", async (t) => {
    const { a, ana, ran, phone, chat, computer } = await setting(t), p = await phone(ana), shy = await phone(a.device(ana.person), { preview: false })
    await a.send(ana, chat, "use try 1 {}")
    await until("both", () => p.got().length === 1 && shy.got().length === 1)
    const { asks: q, id, why, preview } = p.got()[0]!
    assert.deepEqual([why, preview], ["question", asks.title])
    assert.deepEqual(q, { id: q.id, of: "command", title: asks.title, what: asks.value, sites: null, may: asks.may })
    like("question", p.got()[0]!)
    const hidden = shy.got()[0]!
    assert.deepEqual([hidden.why, hidden.preview, "asks" in hidden, JSON.stringify(hidden).includes("rm -r")], ["question", null, false, false])
    like("hidden question", hidden)
    assert.equal((await answer(a, ana, q.id, "once")).status, 200)
    assert.equal((await answer(a, computer, q.id, "declined")).body.approval.answer, "once")
    await a.answered(ana, chat)
    assert.deepEqual(ran, [chat])
    await until("the question to go", () => p.got().some((g) => g.gone?.includes(id)))
  })

  test("never gets a part of a question, and none of another kind", async (t) => {
    for (const question of [{ ...asks, value: `echo ${"é".repeat(1400)}` }, { ...asks, of: "doubt" as const }]) {
      const { a, ana, phone, chat } = await setting(t, { question }), p = await phone(ana)
      await a.send(ana, chat, "use try 1 {}")
      await until("the notification", () => p.got().length === 1)
      assert.deepEqual([p.got()[0]!.why, "asks" in p.got()[0]!], ["question", false])
    }
  })

  test("a site's question names the site and the command", async (t) => {
    const { a, ana, phone, chat } = await setting(t, { question: { ...asks, of: "site", value: "a.example b.example", later: { part: 0, what: {}, command: "curl a.example" } } }), p = await phone(ana)
    await a.send(ana, chat, "use try 1 {}")
    await until("the notification", () => p.got().length === 1)
    assert.deepEqual([p.got()[0]!.asks.what, p.got()[0]!.asks.sites], ["curl a.example", "a.example b.example"])
  })

  test("a deleted chat goes from it too, also after a restart, and a relay that is down loses nothing", async (t) => {
    const { relay, a, ana, phone, chat } = await setting(t), p = await phone(ana)
    relay.how = { status: 503 }
    await a.send(ana, chat, "say Later")
    await a.answered(ana, chat) // nobody waits for the relay
    await until("a second try", () => p.got().length >= 2)
    relay.how = { status: 201 }
    const n = p.got().length
    await until("it to arrive", () => p.got().length > n)
    await pause(200)
    await a.stop()
    await a.start()
    await a.ok(ana, "DELETE", `/v1/chats/${chat}`)
    await until("it to go", () => p.got().at(-1)!.gone?.length === 1)
  })
})

describe("when something is in the way, an iPhone", { tags: ["notify.iphone"] }, () => {
  test("hears after a restart of a question only if it can still be answered", async (t) => {
    for (const later of [{ part: 2, what: {}, command: "curl a.example" }, undefined]) {
      const { a, ana, phone, chat } = await setting(t, { question: { ...asks, ...(later ? { later } : {}) } }), p = await phone(ana)
      await a.send(ana, chat, "use try 1 {}")
      await until("the question", () => p.got().length === 1)
      await a.stop()
      // A crash leaves it open, as nobody was there to close it.
      const s = openServer(a.dir)
      s.space(s.access(ana.person, ana.space)).prepare("UPDATE approvals SET answer = NULL").run()
      s.close()
      await a.start()
      // One that waits for the person still does, and they heard of it. The other answer goes on without its question.
      if (later) await new Promise((r) => setTimeout(r, 500))
      else await until("what came of it", () => p.got().some((g) => g.id && g.id !== p.got()[0]!.id))
      const g = p.got().findLast((x) => x.id)!
      assert.deepEqual([g.why, g.preview === asks.title, "asks" in g], later ? ["question", true, true] : ["answered", false, false])
      assert.equal(a.db(ana).prepare("SELECT answer FROM approvals").get()!.answer, later ? null : "withdrawn")
    }
  })

  test("has the earlier one taken away too, if the newer one may not have arrived", async (t) => {
    const { relay, a, ana, phone, read, chat } = await setting(t), p = await phone(ana)
    await a.send(ana, chat, "say One")
    await until("the first", () => p.got().length === 1)
    await a.answered(ana, chat)
    // Each try to tell of the second may have arrived. What is taken away surely didn't, or two tries would be all for this hour.
    let down = true
    relay.how = (headers) => (headers.urgency !== "very-low" ? "cut" : { status: down ? 503 : 201 })
    await a.send(ana, chat, "say Two")
    await until("the second", () => p.got().some((g) => g.preview === "Two"))
    await read(chat)
    const ids = [...new Set(p.got().flatMap((g) => g.id ?? []))], before = p.got().length
    down = false
    assert.equal(ids.length, 2)
    await until("both to go", () => ids.every((id) => p.got().slice(before).some((g) => g.gone?.includes(id))))
  })

  test("has one taken away that was on its way when the server stopped, and was read by then", async (t) => {
    const { relay, a, ana, phone, read, chat } = await setting(t), p = await phone(ana)
    relay.how = "silent"
    await a.send(ana, chat, "say One")
    await until("it to be on its way", () => p.got().length === 1)
    await read(chat)
    await pause(200)
    assert.equal(p.got().length, 1) // nothing is taken away before it is there
    await a.stop()
    relay.how = { status: 201 }
    await a.start()
    await until("it to go", () => p.got().at(-1)!.gone?.[0] === p.got()[0]!.id)
  })

  test("isn't told to take away what never got there", async (t) => {
    const { relay, a, ana, phone, read, chat } = await setting(t), p = await phone(ana)
    relay.how = { status: 503 }
    await a.send(ana, chat, "say One")
    await until("a second try", () => p.got().length >= 2)
    await read(chat)
    await until("nothing to be left", () => a.db(ana).prepare("SELECT 1 FROM notices_shown UNION ALL SELECT 1 FROM notices").get() === undefined)
    relay.how = { status: 201 } // not before, or a try that is on its way would arrive after all
    await pause(300)
    assert.ok(p.got().every((g) => !g.gone))
  })

  test("isn't kept waiting for an hour because the relay was down", async (t) => {
    const { relay, a, ana, phone, read, chat } = await setting(t), p = await phone(ana)
    await a.send(ana, chat, "say One")
    await until("it", () => p.got().length === 1)
    relay.how = { status: 503 }
    await read(chat)
    await until("a third try", () => p.got().filter((g) => g.gone).length >= 3)
    relay.how = { status: 201 }
    await until("nothing left", () => a.db(ana).prepare("SELECT 1 FROM notices_shown").get() === undefined)
  })

  test("that was removed leaves nothing behind", async (t) => {
    const { a, ana, phone, chat } = await setting(t), p = await phone(ana), shown = () => a.db(ana).prepare("SELECT 1 FROM notices_shown").get() !== undefined
    await a.send(ana, chat, "say One")
    await until("it", shown)
    await a.ok(ana, "DELETE", `/v1/notices/device/${p.id}`)
    await a.send(ana, await a.chat(ana), "say Two")
    await until("nothing left", () => !shown())
  })

  test("gets a whole question before what is to go, which then goes later", async (t) => {
    const { a, relay } = await setting(t), posted: string[] = [], address = JSON.stringify(relay.subscriber().subscription)
    const push = { post: async (_: string, text: string) => { posted.push(text); return "handed-over" } } as unknown as WebPush, phones = openPhones(a.server, push, { relayAt: [relay.origin] })
    const told: Told = { id: "n", chat: "c", slot: null, at: 1, bot: "Fenir", why: "question", preview: null }, q = { id: "q", of: "command", title: "t", sites: null, may: [] }
    const send = async (what: string) => { const gone = Array.from({ length: 10 }, () => randomUUID()); await phones.send({ id: "d", address }, told, 1, AbortSignal.timeout(1000), { asks: { ...q, what }, gone }); return [gone.length, JSON.parse(posted.at(-1)!).gone?.length, JSON.parse(posted.at(-1)!).asks.what.length] }
    assert.deepEqual(await send("ls"), [10, 10, 2])
    assert.deepEqual(await send("x".repeat(2450)), [0, undefined, 2450])
    assert.equal(phones.reaches!(address), true)
    // The option that allowed a relay without https is gone.
    assert.equal(openPhones(a.server, push).state().relay, null)
    assert.equal(openPhones(a.server, push).reaches!(address), false)
  })
})

test("the examples that the app is tested with are sealed as the server does it", { tags: ["notify.iphone"] }, () => {
  for (const x of examples.examples) assert.equal(seal(x.opens, examples.phone, examples.server).toString("base64"), x.sealed, x.name)
})

describe("the relay", () => {
  test("is the owner's choice, counts at once, and nothing goes anywhere else", { tags: ["notify.iphone"] }, async (t) => {
    const { relay, a, ana, phone, chat } = await setting(t), other = await pushService(), at = "/v1/notices/relay", ben = a.person("Ben", "member")
    t.after(() => other.close())
    const put = async (address: unknown) => (await a.call(ana, "PUT", "/v1/notices/device", { id: randomUUID(), transport: "iphone", address, preview: true })).status
    for (const bad of [other.subscriber().subscription, { ...relay.subscriber().subscription, endpoint: "https://fcm.googleapis.com/x" }, null, "x"]) assert.equal(await put(bad), 409)
    for (const bad of ["http://relay.example", "https://relay.example/x", "https://a:b@relay.example", "https://relay.example?x", other.origin, "nonsense"]) assert.equal((await a.call(ana, "PUT", at, { relay: bad })).status, 409, bad)
    assert.equal((await a.call(ben, "PUT", at, { relay: null })).status, 409)
    assert.equal((await a.ok(ben, "GET", at)).relay, relay.origin)
    const p = await phone(ana)
    assert.deepEqual(relay.got, [], "it hears of nobody before there is something to tell")
    assert.equal((await a.ok(ana, "PUT", at, { relay: null })).relay, null)
    await a.send(ana, chat, "say Nobody")
    await until("the address to be dropped", () => a.server.db.prepare("SELECT 1 FROM targets WHERE id = ?").get(p.id) === undefined)
    assert.deepEqual(relay.got, [])
    assert.equal(await put(relay.subscriber().subscription), 409)
    await a.stop()
    await a.start()
    assert.equal((await a.ok(ana, "GET", at)).relay, null)
  })

  test("nobody's phone hears of another person, also when both use the same one", { tags: ["notify.iphone", "household.isolation"] }, async (t) => {
    const { a, ana, phone, chat } = await setting(t), ben = a.person("Ben", "member"), id = randomUUID(), hers = await phone(ana, { id }), his = await phone(ben, { id }), theirs = await a.chat(ben)
    await a.send(ana, chat, "use try 1 {}")
    await a.send(ben, theirs, "say For Ben")
    await until("both", () => hers.got().length === 1 && his.got().length === 1)
    assert.equal(his.got()[0]!.preview, "For Ben")
    // Knowing the ID of her question is worth nothing to him.
    assert.equal((await answer(a, ben, hers.got()[0]!.asks.id, "once")).status, 404)
    assert.equal((await a.messages(ana, chat)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).find((d) => d.kind === "approval")!.answer, "open")
    // He reads his. Hers stays, and she hears nothing of it.
    const m = await a.answered(ben, theirs)
    await a.ok(ben, "PUT", `/v1/chats/${theirs}/read`, { message: m.id })
    await until("his to go", () => his.got().length === 2)
    await pause(200)
    assert.equal(hers.got().length, 1)
  })
})
