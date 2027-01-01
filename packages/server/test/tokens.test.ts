// What each request to a model took: the provider's count, an estimate, or not known.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import { openEndpoint, providers, type Asker, type Endpoint } from "@fenir/engine"
import { parseAsked, parseSpent, type Asked, type Part, type Tokens } from "@fenir/protocol"
import { provider } from "../../../e2e/provider.ts"
import { until } from "../../runner/test/helpers.ts"
import { spent } from "../src/tokens.ts"
import { app, type App, type Device } from "./app.ts"
import { json } from "./openai.ts"

const minute = 60_000, hour = 60 * minute
const asked = async (a: App, d: Device, chat: string): Promise<Asked[]> => parseAsked(await a.ok(d, "GET", `/v1/chats/${chat}/requests`))
const totals = async (a: App, d: Device, query = "since=0") => parseSpent(await a.ok(d, "GET", `/v1/tokens?${query}`))
const space = (a: App, d: Device) => a.server.space(a.server.access(d.person, d.space))
/** A request as it is saved, without one being sent. */
function row(a: App, d: Device, r: { started: number; account?: string; purpose?: string; counted?: string; tokens?: Tokens; estimate?: number; ended?: number | null; parts?: Partial<Record<Part, number>>; thought?: number; task?: boolean }): void {
  const { input = null, output = null, cached = null } = r.tokens ?? {}
  space(a, d).prepare("INSERT INTO requests (id, chat, message, account, model, purpose, state, counted, estimate, input, output, cached, started, ended, parts, thought, task) VALUES (?, 'gone', 'gone', ?, 'm', ?, 'done', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), r.account ?? "one", r.purpose ?? "chat", r.counted ?? "final", r.estimate ?? 7, input, output, cached, r.started, r.ended === undefined ? r.started + 1 : r.ended, r.parts ? JSON.stringify(r.parts) : null, r.thought ?? null, Number(r.task ?? false))
}

describe("counts", { tags: ["tokens.every-request"] }, () => {
  for (const style of ["openai", "anthropic"] as const)
    test(`each way an answer can end is counted as what it is, in ${style}'s format`, async (t) => {
      const p = await provider(), a = await app(t, { now: () => Date.UTC(2026, 5, 1, 12) }), ana = a.person("Ana", "owner"), chat = await a.chat(ana), account = randomUUID()
      t.after(() => p.close())
      await a.ok(ana, "POST", "/v1/accounts", { id: account, kind: "address", provider: style, name: "Home", address: p.address })
      await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: { account, model: "small" } })
      let sent = 0
      const last = async () => { const all = await asked(a, ana, chat); assert.equal(all.length, sent); return all[0]!.count }
      const ends = async (text: string) => { await a.send(ana, chat, text); const m = await a.troubled(ana, chat); sent++; const count = await last(); assert.deepEqual(m.count ?? null, count, text); return count }
      const long = "This is what arrived of it, and it is long enough to count."

      assert.deepEqual(await ends(`say ${long}`), { kind: "final", tokens: { input: 20, output: 15, cached: 5 } })
      for (const how of ["no count", "end early", "stop early"]) {
        const count = await ends(`${how} ${long}`)
        assert.ok(count?.kind === "estimated", `${how}: ${count?.kind}`)
        assert.ok(count.tokens.input > 0 && count.tokens.output >= 15, how)
        // Anthropic says the input at the start.
        if (style === "anthropic" && how !== "no count") assert.deepEqual([count.tokens.input, count.tokens.cached], [20, 5])
      }
      for (const how of ["fail", "go away"]) {
        const count = await ends(how)
        assert.ok(count?.kind === "unknown" && count.input > 0, how)
      }
      for (const how of ["refuse", "busy"]) assert.equal(await ends(how), null, how)

      await a.send(ana, chat, "hang")
      await until("the request", () => p.asked.length === sent + 1)
      assert.deepEqual([(await asked(a, ana, chat))[0]!.count, (await asked(a, ana, chat))[0]!.ended], [null, null])
      await a.ok(ana, "POST", `/v1/chats/${chat}/stop`, { message: (await a.messages(ana, chat)).at(-1)!.id })
      sent++
      assert.equal((await last())!.kind, "unknown")
      assert.equal(p.asked.length, sent, "each request has one row")

      await p.close()
      assert.equal(await ends("say Nobody is there"), null)

      // The three are apart, and what was refused is in none.
      const [day, ...more] = await totals(a, ana), all = await asked(a, ana, chat)
      assert.deepEqual([more, day!.account, day!.purpose, day!.totals.final], [[], account, "chat", { input: 20, output: 15, cached: 5 }])
      const kind = (k: string) => all.flatMap(({ count }) => (count?.kind === k ? [count] : []))
      const sum = (n: number[]) => n.reduce((x, y) => x + y, 0)
      assert.deepEqual([day!.totals.estimated.input, day!.totals.estimated.output], [sum(kind("estimated").map((c) => (c as { tokens: Tokens }).tokens.input)), sum(kind("estimated").map((c) => (c as { tokens: Tokens }).tokens.output))])
      assert.deepEqual(day!.totals.unknown, { requests: 3, input: sum(kind("unknown").map((c) => (c as { input: number }).input)) })
    })

  test("totals are by the person's own days, by account and by purpose", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), at = Date.UTC(2026, 0, 5, 23, 30)
    row(a, ana, { started: at, tokens: { input: 10, output: 1, cached: null } })
    row(a, ana, { started: at + hour, tokens: { input: 100, output: 2, cached: 50 } })
    row(a, ana, { started: at + hour, account: "two", tokens: { input: 1000, output: 3, cached: null } })
    row(a, ana, { started: at + hour, purpose: "title", counted: "estimated", tokens: { input: 5, output: 5, cached: null } })
    row(a, ana, { started: at + hour, counted: "unknown" })
    row(a, ana, { started: at + hour, counted: "none" })
    row(a, ana, { started: at + hour, counted: "unknown", ended: null })
    const none = { input: 0, output: 0, cached: null }, no = { requests: 0, input: 0 }
    assert.deepEqual((await totals(a, ana)).map(({ made: _, ...rest }) => rest), [
      { day: "2026-01-06", account: "one", purpose: "chat", totals: { final: { input: 100, output: 2, cached: 50 }, estimated: none, unknown: { requests: 1, input: 7 } } },
      { day: "2026-01-06", account: "one", purpose: "title", totals: { final: none, estimated: { input: 5, output: 5, cached: null }, unknown: no } },
      { day: "2026-01-06", account: "two", purpose: "chat", totals: { final: { input: 1000, output: 3, cached: null }, estimated: none, unknown: no } },
      { day: "2026-01-05", account: "one", purpose: "chat", totals: { final: { input: 10, output: 1, cached: null }, estimated: none, unknown: no } },
    ])
    // In Berlin it was after midnight both times, and in Kathmandu too, which is 5 hours and 45 minutes ahead.
    for (const zone of ["Europe/Berlin", "Asia/Kathmandu"]) {
      const days = await totals(a, ana, `since=0&zone=${zone}`)
      assert.deepEqual([[...new Set(days.map((d) => d.day))], days[0]!.totals.final], [["2026-01-06"], { input: 110, output: 3, cached: 50 }], zone)
    }
    assert.deepEqual([...new Set((await totals(a, ana, "since=0&zone=America/New_York")).map((d) => d.day))], ["2026-01-05"])
    assert.equal((await totals(a, ana, `since=${at + 1}`)).length, 3)
    assert.deepEqual(await totals(a, ana, ""), [], "the last 30 days")
    for (const wrong of ["since=soon", "since=-1", "since=", "since=0&zone=Mars/Base"]) assert.equal((await a.call(ana, "GET", `/v1/tokens?${wrong}`)).status, 400, wrong)
  })

  test("what was sent splits up by what it was, in shares of the provider's own count", { tags: ["tokens.where-they-went"] }, async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), at = Date.UTC(2026, 0, 5, 12)
    row(a, ana, { started: at, tokens: { input: 1000, output: 50, cached: 400 }, parts: { rules: 100, tools: 100, chat: 200 }, thought: 30 })
    row(a, ana, { started: at + hour, tokens: { input: 300, output: 5, cached: null }, parts: { rules: 100, chat: 50 } })
    row(a, ana, { started: at + hour, tokens: { input: 70, output: 5, cached: 0 } }) // from before the parts were saved
    row(a, ana, { started: at + hour, tokens: { input: 40, output: 5, cached: 0 }, parts: { rules: 1, chat: 1 }, task: true })
    // What nobody counted is in none of it.
    row(a, ana, { started: at + hour, counted: "estimated", tokens: { input: 500, output: 5, cached: 100 }, parts: { rules: 500 } })
    row(a, ana, { started: at + hour, counted: "unknown", parts: { rules: 500 } })
    assert.deepEqual((await totals(a, ana)).map((s) => [s.purpose, s.made]), [
      ["chat", { parts: { rules: 450, tools: 250, chat: 600 }, split: 1300, told: 1070, thought: 30 }],
      ["task", { parts: { rules: 20, chat: 20 }, split: 40, told: 40, thought: 0 }],
    ])
  })

  test("years of them come by the person's own months, and add up to what the days do", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), ben = a.person("Ben"), at = Date.UTC(2023, 11, 31, 23, 30)
    for (let i = 0; i < 60; i++) row(a, ana, { started: at + i * 20 * 24 * hour, tokens: { input: 100 + i, output: 1, cached: i }, parts: { rules: 1, chat: 2 } })
    const days = await totals(a, ana), months = await totals(a, ana, "since=0&by=month"), input = (all: typeof days) => all.reduce((n, d) => n + d.totals.final.input, 0)
    assert.equal(months.at(-1)!.day, "2023-12")
    assert.equal(new Set(months.map((m) => m.day)).size, months.length)
    assert.deepEqual(months.map((m) => m.day), months.map((m) => m.day).sort().reverse(), "the last one first")
    assert.ok(months.length < days.length && input(months) === input(days) && input(days) === 60 * 100 + 59 * 30)
    assert.equal(months.reduce((n, m) => n + m.made.split, 0), input(days))
    assert.equal((await totals(a, ana, "since=0&by=month&zone=Europe/Berlin")).at(-1)!.day, "2024-01", "it was the new year there")
    assert.deepEqual(await totals(a, ben, "since=0&by=month"), [], "another person's are theirs")
    assert.equal((await a.call(ana, "GET", "/v1/tokens?since=0&by=week")).status, 400)
  })

  test("adding up years of them lets everything else go on meanwhile", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner")
    for (let i = 0; i < 100; i++) row(a, ana, { started: Date.UTC(2024, 0, 1) + i * 7 * 24 * hour, tokens: { input: 1, output: 1, cached: null } })
    let turns = 0, done = false
    const count = () => { turns++; if (!done) setImmediate(count) }
    setImmediate(count)
    assert.equal((await spent(space(a, ana), 0, "UTC", "month")).reduce((n, m) => n + m.totals.final.input, 0), 100)
    done = true
    assert.ok(turns > 20, `${turns}`)
  })

  test("a chat's requests come a page at a time, and its totals stay when it is deleted", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    await a.send(ana, chat, "say Hello")
    await a.answered(ana, chat)
    const db = space(a, ana), add = db.prepare("INSERT INTO requests (id, chat, message, account, model, purpose, state, counted, estimate, input, output, started, ended) VALUES (?, ?, 'm', 'one', 'm', 'chat', 'done', 'final', 1, 1, 1, ?, 9)")
    for (let i = 0; i < 149; i++) add.run(`r${i}`, chat, 1000 + Math.floor(i / 2)) // two at a time
    const first = await a.ok(ana, "GET", `/v1/chats/${chat}/requests`), second = await a.ok(ana, "GET", `/v1/chats/${chat}/requests?before=${first.next}`)
    assert.deepEqual([first.requests.length, second.requests.length, second.next], [100, 50, null])
    assert.deepEqual([...first.requests, ...second.requests].slice(1).map((r: Asked) => r.id), Array.from({ length: 149 }, (_, i) => `r${148 - i}`))
    const before = await totals(a, ana)
    await a.ok(ana, "DELETE", `/v1/chats/${chat}`)
    assert.equal((await a.call(ana, "GET", `/v1/chats/${chat}/requests`)).status, 404)
    assert.deepEqual(await totals(a, ana), before)
  })
})

describe("looking a count up later", { tags: ["tokens.every-request"] }, () => {
  /** A server with a clock of its own, whose stand-in can say what a request took. */
  async function later(t: TestContext, lookUp: NonNullable<Asker["lookUp"]>) {
    const clock = { ahead: 0 }, looks: string[] = []
    const a = await app(t, { now: () => Date.now() + clock.ahead, lookUpEveryMs: 10, lookUp: (id, signal) => { looks.push(id); return lookUp(id, signal) } })
    const ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    await a.send(ana, chat, "end early Half an answer")
    assert.equal((await a.answered(ana, chat)).count!.kind, "estimated")
    const pause = () => new Promise((r) => setTimeout(r, 100))
    /** It asks once at that time after the answer, and not before. */
    async function asksAt(ms: number, times: number): Promise<void> {
      clock.ahead = ms - 5000
      await pause()
      assert.equal(looks.length, times - 1, `before ${ms}`)
      clock.ahead = ms + 1000
      await until("the question", () => looks.length === times)
      await pause()
      assert.equal(looks.length, times, `after ${ms}`)
    }
    return { a, ana, chat, clock, looks, asksAt }
  }

  test("a provider that says 'not yet' twice is asked again, also after a restart, and the request was sent once", async (t) => {
    const found = { input: 31, output: 12, cached: 4 }
    let times = 0
    const { a, ana, chat, clock, looks, asksAt } = await later(t, async () => (++times < 3 ? undefined : found))
    await asksAt(minute, 1)
    await asksAt(10 * minute, 2)
    await a.stop()
    await a.start()
    const open = a.follow(ana)
    await open.has("start")
    await asksAt(hour, 3)
    const count = { kind: "final", tokens: found }
    await until("the update", () => open.got.some((u) => u.kind === "message" && u.message.from === "model" && u.message.count?.kind === "final"))
    await open.cut()
    assert.deepEqual((await a.answered(ana, chat)).count, count)
    assert.deepEqual((await asked(a, ana, chat)).map((r) => r.count), [count])
    assert.deepEqual((await totals(a, ana)).map((d) => [d.totals.final, d.totals.estimated.input]), [[found, 0]])
    assert.deepEqual([a.ai.asked.length, new Set(looks)], [1, new Set(["standin-1"])])
    clock.ahead = 48 * hour
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(looks.length, 3)
  })

  test("one that never knows is asked four times, and the estimate stays one", async (t) => {
    let times = 0
    const { a, ana, chat, clock, looks, asksAt } = await later(t, async () => { if (++times % 2) throw new Error("no connection"); return undefined })
    for (const [i, ms] of [minute, 10 * minute, hour, 24 * hour].entries()) await asksAt(ms, i + 1)
    clock.ahead = 20 * 24 * hour
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(looks.length, 4)
    assert.deepEqual([(await a.answered(ana, chat)).count!.kind, a.ai.asked.length], ["estimated", 1])
  })

  test("one person's slow provider doesn't hold up another person's count", async (t) => {
    const found = { input: 31, output: 12, cached: null }
    const { a, ana, chat, clock, looks } = await later(t, (id, signal) => (id === "standin-1" ? new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason))) : Promise.resolve(found)))
    const ben = a.person("Ben"), his = await a.chat(ben)
    await a.send(ben, his, "end early Half of Ben's")
    await a.answered(ben, his)
    clock.ahead = 2 * minute
    await until("Ben's count", async () => (await asked(a, ben, his))[0]!.count?.kind === "final", 5000)
    assert.deepEqual([looks.toSorted(), (await asked(a, ana, chat))[0]!.count?.kind], [["standin-1", "standin-2"], "estimated"])
  })

  test("a count that came with the answer is never looked up", async (t) => {
    const { a, ana, chat, clock, looks } = await later(t, async () => ({ input: 1, output: 1, cached: null }))
    await a.send(ana, chat, "say All of it")
    await a.answered(ana, chat)
    clock.ahead = 2 * minute
    await until("the first one's count", async () => (await asked(a, ana, chat)).every((r) => r.count?.kind === "final"))
    assert.deepEqual(looks, ["standin-1"])
  })

  test("OpenRouter is asked with the person's own key, and only it is", async (t) => {
    const to = (address: string, style: Endpoint["style"] = "openai"): Endpoint => ({ id: "one", style, name: "OpenRouter", address, key: "sk-or-secret" })
    for (const other of [to("https://api.openai.com/v1"), to("http://homeserver:11434/v1"), to("https://openrouter.ai.example.com/api/v1"), to("https://api.anthropic.com", "anthropic")]) assert.equal(openEndpoint(other).lookUp, undefined, other.address)
    for (const provider of ["openai", "anthropic", "google"] as const) assert.equal(openEndpoint({ id: "one", provider, name: provider, address: providers[provider].address, key: "sk-secret" }).lookUp, undefined, provider)
    const got: string[][] = [], answers = [json({ error: { message: "not found" } }, 404), json({ data: { native_tokens_prompt: null, native_tokens_completion: null } }), json({ data: { native_tokens_prompt: 194, native_tokens_completion: 0 } }), json({ data: { tokens_prompt: 1, tokens_completion: 1, native_tokens_prompt: 194, native_tokens_completion: 25, native_tokens_cached: 3 } }), json({ error: { message: "no" } }, 500)]
    t.mock.method(globalThis, "fetch", async (r: Request) => { got.push([r.method, r.url, r.headers.get("authorization")!]); return answers.shift()! })
    // Added with a key, or as an address of someone's own.
    const { style: _, ...sold } = to(providers.openrouter.address), one = openEndpoint({ ...sold, provider: "openrouter" }), typed = openEndpoint(to("https://openrouter.ai/api/v1"))
    let times = 0
    const look = () => (times++ % 2 ? typed : one).lookUp!("gen-1/2", AbortSignal.timeout(5000))
    assert.deepEqual([await look(), await look(), await look(), await look()], [undefined, undefined, undefined, { input: 194, output: 25, cached: 3 }])
    await assert.rejects(look())
    assert.deepEqual(got, Array(5).fill(["GET", "https://openrouter.ai/api/v1/generation?id=gen-1%2F2", "Bearer sk-or-secret"]))
  })
})
