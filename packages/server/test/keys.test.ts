import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { EngineError, openEndpoint, providerIds, type AskRequest, type Provider } from "@fenir/engine"
import { parseAccounts, parseModels, type Account } from "@fenir/protocol"
import { provider } from "../../../e2e/provider.ts"
import { until } from "../../runner/test/helpers.ts"
import { app, follow, type App, type Device } from "./app.ts"

const first = "sk-secret-first-0123456789-aaaa", second = "sk-secret-second-0123456789-bbbb", wrong = "sk-secret-wrong-0123456789-cccc"
/** One of each that the library knows, and one that nobody does. */
const known: Record<Provider, string> = { openai: "gpt-5.4", anthropic: "claude-sonnet-4-6", google: "gemini-pro-latest", openrouter: "z-ai/glm-5v-turbo" }
const model = known.anthropic

async function service(t: TestContext, key = first) {
  const p = await provider({ key })
  p.models = [...Object.values(known), "nobody-knows-this"].map((id) => ({ id }))
  t.after(() => p.close())
  return p
}
async function house(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const p = await service(t), a = await app(t, { providers: p.providers, lookAgainMs: 0, tryAgainMs: [3_600_000], ...o })
  return { p, a, ana: a.person("Ana", "owner"), ben: a.person("Ben") }
}
const give = (a: App, d: Device, key: string, more: object = {}) => a.call(d, "POST", "/v1/accounts", { id: randomUUID(), kind: "key", provider: "anthropic", key, ...more })
const only = async (a: App, d: Device): Promise<Account> => { const all = parseAccounts(await a.ok(d, "GET", "/v1/accounts")); assert.equal(all.length, 1); return all[0]! }
const names = async (a: App, d: Device) => parseModels(await a.ok(d, "GET", "/v1/models")).models.filter((m) => m.ref.account !== "stand-in").map((m) => m.ref.model)
async function chat(a: App, d: Device, account: string): Promise<string> {
  const id = await a.chat(d)
  await a.ok(d, "PATCH", `/v1/chats/${id}`, { model: { account, model } })
  return id
}
const request = (model: string, text: string): AskRequest => ({ model, system: "Be kind.", messages: [{ from: "person", text }], tools: [], signal: AbortSignal.timeout(20_000), write() {}, heard() {} })

describe("a key at a provider", { tags: ["models.keys"] }, () => {
  for (const id of providerIds) test(`${id}: lists, answers and counts, and is asked once`, async (t) => {
    const p = await service(t), pieces: string[] = [], engine = openEndpoint({ id: "a1", name: "Mine", provider: id, address: p.providers[id], key: first })
    const all = await engine.models(AbortSignal.timeout(5000))
    // What the library doesn't know isn't offered.
    assert.ok(all.some((m) => m.id === known[id] && m.context! > 1000 && m.name !== m.id), JSON.stringify(all))
    assert.ok(!all.some((m) => m.id === "nobody-knows-this"))

    // The smallest size that anybody names counts.
    p.models = [{ id: known[id], context_length: 9000, top_provider: { context_length: 5000 } }]
    assert.equal((await engine.models(AbortSignal.timeout(5000)))[0]!.context, id === "google" ? 9000 : 5000)
    // Nobody can type in the names here, so it doesn't ask for them.
    await assert.rejects(openEndpoint({ id: "a1", name: "Mine", provider: id, address: `${p.providers[id]}/nowhere`, key: first }).models(AbortSignal.timeout(5000)), (e) => e instanceof EngineError && e.status === 404 && !/Type in/.test(e.message))

    const said = await engine.ask({ ...request(known[id], "say Hello there"), write: (x) => pieces.push(x) })
    assert.ok(!("wait" in said))
    assert.deepEqual([said.text, said.tokens, pieces.filter(Boolean)], ["Hello there", { input: 20, output: 3, cached: 5 }, ["Hello", " ther", "e"]])
    assert.equal(p.asked[0]!.style, { openai: "responses", anthropic: "anthropic", google: "google", openrouter: "openai" }[id])
    assert.equal(p.asked[0]!.key, first)
    // Nothing of a chat stays there.
    assert.ok(![p.asked[0]!.body.store, p.asked[0]!.body.previous_response_id].some(Boolean))
    // So its reasoning has to come back whole, for the next request.
    if (id === "openai") assert.deepEqual([p.asked[0]!.body.store, p.asked[0]!.body.include], [false, ["reasoning.encrypted_content"]])

    const uncounted = await engine.ask(request(known[id], "no count Hello"))
    assert.equal("wait" in uncounted ? "" : uncounted.tokens, null)
    for (const [how, reason] of [["fail", "failed"], ["busy", "refused"], ["refuse", "refused"], ["go away", "failed"], ["end early", "failed"], ["stop early", "failed"]] as const) {
      const before = p.asked.length
      await assert.rejects(engine.ask(request(known[id], how)), (e) => e instanceof EngineError && e.reason === reason && e.passes === (how !== "refuse") && !e.message.includes("secret"), how)
      assert.equal(p.asked.length, before + 1, how)
    }
    const { length } = p.asked
    await assert.rejects(engine.ask(request("nobody-knows-this", "say Hi")), (e) => e instanceof EngineError && e.reason === "unknown-model")
    assert.equal(p.asked.length, length)
  })

  test("one that works is saved, for anyone in the house, and shows only its end", async (t) => {
    const { p, a, ana, ben } = await house(t), gia = a.person("Gia", "guest")
    for (const d of [ana, ben, gia]) {
      // As it is pasted from an email.
      const { status, body } = await give(a, d, ` \n${first}\r\n `)
      assert.equal(status, 200, JSON.stringify(body))
      assert.deepEqual(await only(a, d), { id: body.account.id, kind: "key", provider: "anthropic", name: "Anthropic", address: null, key: "aaaa", models: null, pending: null, share: null })
      assert.deepEqual(await names(a, d), [model])
      const c = await chat(a, d, body.account.id)
      await a.send(d, c, "say Hello")
      assert.equal((await a.answered(d, c)).text, "Hello")
    }
    assert.deepEqual(p.asked.map((x) => x.key), [first, first, first])
    assert.equal((await a.ok(ana, "PUT", `/v1/accounts/${(await only(a, ana)).id}`, { name: "Work" })).account.name, "Work")
  })

  test("a list from before efforts were always said doesn't count as unknown", { tags: ["models.effort"] }, async (t) => {
    const { p, a, ana } = await house(t), { id } = (await give(a, ana, first)).body.account
    await names(a, ana)
    p.down = true
    assert.equal(a.db(ana).prepare("UPDATE lists SET models = ? WHERE account = ?").run(JSON.stringify([{ id: model, name: "Saved" }]), id).changes, 1)
    await a.stop()
    await a.start()
    const saved = parseModels(await a.ok(ana, "GET", "/v1/models")).models.find((m) => m.ref.account === id)!
    assert.deepEqual([saved.name, saved.efforts, saved.guessed], ["Saved", [], false])
  })

  test("one that is refused isn't saved, and the one in use stays", async (t) => {
    const { a, ana } = await house(t), why = "Anthropic answered with an error (401): Incorrect API key provided: [key]"
    assert.deepEqual(await give(a, ana, wrong), { status: 409, body: { error: why } })
    // A very short one can't be blanked out without garbling the rest.
    assert.deepEqual(await give(a, ana, "ey"), { status: 409, body: { error: "Anthropic answered with an error (401)." } })
    assert.deepEqual(parseAccounts(await a.ok(ana, "GET", "/v1/accounts")), [])
    const { id } = (await give(a, ana, first)).body.account, before = await only(a, ana)
    for (const [change, error] of [
      [{ key: wrong }, why], [{ key: null }, "Type in the key."], [{ key: "two words" }, "That isn't a key. Check that you copied only the key."],
      [{ key: "sk-ant-oat01-secret" }, "That is the sign-in of a Claude plan, not a key."],
      ...[{ address: "http://example.com" }, { provider: "openai" }, { models: ["x"] }].map((x) => [x, "Only the name and the key of this can be changed."]),
    ] as const) assert.deepEqual(await a.call(ana, "PUT", `/v1/accounts/${id}`, change), { status: 409, body: { error } })
    // A field that was left empty changes nothing.
    await a.ok(ana, "PUT", `/v1/accounts/${id}`, { key: "  " })
    assert.deepEqual(await only(a, ana), before)
    assert.deepEqual(await give(a, ana, "  "), { status: 409, body: { error: "Type in the key." } })
    const c = await chat(a, ana, id)
    await a.send(ana, c, "say Still here")
    assert.equal((await a.answered(ana, c)).text, "Still here")
    assert.equal((await give(a, ana, first, { provider: undefined })).status, 409)
    assert.equal((await give(a, ana, first, { provider: "nobody" })).status, 400)
    assert.equal((await a.call(ana, "PUT", `/v1/accounts/${id}`, { pending: "x" })).status, 400)
  })

  test("a new one waits while the provider is down, and takes over once it works", { tags: ["settings.live"] }, async (t) => {
    const { p, a, ana, ben } = await house(t, { tryAgainMs: [400] }), { id } = (await give(a, ana, first)).body.account, c = await chat(a, ana, id)
    const mine = follow(a.base, ana), his = follow(a.base, ben)
    await mine.has("start")
    await his.has("start")
    p.down = true
    const { account } = await a.ok(ana, "PUT", `/v1/accounts/${id}`, { key: second })
    assert.deepEqual([account.key, account.pending.key, account.pending.why], ["aaaa", "bbbb", "Anthropic answered with an error (503): Down for repairs"])
    assert.ok(account.pending.again > Date.now() - 1000 && account.pending.again < Date.now() + 1000)
    // It is tried more than once, and the old one answers meanwhile.
    const { looks } = p
    await until("two more tries", () => p.looks >= looks + 2)
    assert.equal((await only(a, ana)).key, "aaaa")
    // The provider takes both for a while, as it does until the old one is withdrawn.
    p.key = undefined
    let go!: () => void
    p.held = new Promise((r) => { go = r })
    p.down = false
    await a.send(ana, c, `slow ${"on and on ".repeat(30)}`)
    await until("the first words", async () => (await a.messages(ana, c)).at(-1)!.text)
    go()
    await until("the new key", async () => (await only(a, ana)).key === "bbbb")
    assert.equal((await only(a, ana)).pending, null)
    // What was running finishes with the old one.
    const long = await a.answered(ana, c)
    assert.deepEqual([long.state, long.text.length], ["done", 300])
    await a.send(ana, c, "say Hello")
    await a.answered(ana, c)
    assert.deepEqual(p.asked.map((x) => x.key), [first, second])
    assert.ok(mine.got.filter((u) => u.kind === "changed" && u.what === "models").length >= 2)
    assert.deepEqual(his.got.filter((u) => !(u.kind === "changed" && u.what === "away")).map((u) => u.kind), ["start"]) // the server's own address can become known only now, and that is for everyone
  })

  test("one that is refused after a wait is forgotten, and the one in use stays", async (t) => {
    const { p, a, ana } = await house(t, { tryAgainMs: [300] }), { id } = (await give(a, ana, first)).body.account
    p.down = true
    p.key = undefined
    await a.ok(ana, "PUT", `/v1/accounts/${id}`, { key: wrong })
    p.key = first
    p.down = false
    await until("the refusal", async () => (await only(a, ana)).pending?.again === null)
    const now = await only(a, ana)
    assert.deepEqual([now.key, now.pending], ["aaaa", { key: "cccc", why: "Anthropic answered with an error (401): Incorrect API key provided: [key]", again: null }])
    const { looks } = p
    await new Promise((r) => setTimeout(r, 700))
    assert.equal(p.looks, looks)
    const row = a.server.space(a.server.access(ana.person, ana.space)).prepare("SELECT pending FROM accounts").get()
    assert.equal(row!.pending, null)
    // Read and put away.
    assert.equal((await a.ok(ana, "PUT", `/v1/accounts/${id}`, { pending: null })).account.pending, null)
    const c = await chat(a, ana, id)
    await a.send(ana, c, "say Hello")
    assert.equal((await a.answered(ana, c)).text, "Hello")
  })

  test("the first one can wait as well, over a restart, and only what changed is said", async (t) => {
    const { p, a, ana } = await house(t, { tryAgainMs: [1500] })
    p.down = true
    const { id } = (await give(a, ana, first)).body.account
    const waiting = await only(a, ana)
    assert.deepEqual([waiting.key, waiting.pending!.key], [null, "aaaa"])
    const all = parseModels(await a.ok(ana, "GET", "/v1/models"))
    assert.deepEqual([all.problems, all.loading], [[], []])
    const c = await chat(a, ana, id)
    await a.send(ana, c, "say Hello")
    const no = await a.answered(ana, c)
    assert.deepEqual([no.state, no.problem, no.count], ["failed", "The key of Anthropic hasn't worked yet.", undefined])
    assert.equal(p.asked.length, 0)
    assert.equal((await a.call(ana, "PUT", `/v1/accounts/${id}`, { pending: null })).status, 409)
    // A new name leaves the try as it is.
    assert.deepEqual((await a.ok(ana, "PUT", `/v1/accounts/${id}`, { name: "Work" })).account.pending?.key, "aaaa")

    await a.stop()
    p.down = false
    await a.start()
    await until("the key", async () => (await only(a, ana)).key === "aaaa")
    assert.deepEqual(await names(a, ana), [model])
  })

  test("a new name while a key is being tried doesn't try it twice, and a refusal of the only key can be put away", async (t) => {
    const { p, a, ana } = await house(t, { tryAgainMs: [200] })
    p.down = true
    const { id } = (await give(a, ana, wrong)).body.account, at = `/v1/accounts/${id}`
    p.down = false
    let go!: () => void
    p.held = new Promise((r) => { go = r })
    const { looks } = p
    await until("a try", () => p.looks > looks)
    await a.ok(ana, "PUT", at, { name: "Work" })
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(p.looks, looks + 1)
    go()
    p.held = undefined
    await until("the refusal", async () => (await only(a, ana)).pending?.again === null)
    assert.equal((await a.ok(ana, "PUT", at, { pending: null })).account.pending, null)
  })

  test("the times between tries grow, and are kept", async (t) => {
    let now = Date.UTC(2026, 0, 5, 9)
    const { p, a, ana } = await house(t, { tryAgainMs: [500, 700, 900, 3600], now: () => now })
    p.down = true
    const { id } = (await give(a, ana, first)).body.account, gaps: number[] = []
    let last = -1
    // The clock stands still, so each time says how long the wait is.
    await until("five tries", async () => {
      const again = (await only(a, ana)).pending!.again! - now
      if (again !== last) gaps.push(last = again)
      return gaps.length === 4
    })
    assert.deepEqual(gaps, [500, 700, 900, 3600])
    await a.ok(ana, "DELETE", `/v1/accounts/${id}`)
  })

  test("a newer key takes the place of one that waits, and giving up ends the tries", async (t) => {
    const { p, a, ana } = await house(t, { tryAgainMs: [300] }), { id } = (await give(a, ana, first)).body.account, at = `/v1/accounts/${id}`
    p.down = true
    await a.ok(ana, "PUT", at, { key: wrong })
    assert.equal((await a.ok(ana, "PUT", at, { key: second })).account.pending.key, "bbbb")
    // It is being tried when she gives up.
    p.key = second
    p.down = false
    let go!: () => void
    p.held = new Promise((r) => { go = r })
    const { looks } = p
    await until("a try", () => p.looks > looks)
    assert.deepEqual((await a.ok(ana, "PUT", at, { pending: null })).account.pending, null)
    go()
    p.held = undefined
    await new Promise((r) => setTimeout(r, 700))
    assert.equal(p.looks, looks + 1)
    assert.deepEqual([(await only(a, ana)).key, (await only(a, ana)).pending], ["aaaa", null])
    // One that works at once needs no wait.
    assert.equal((await a.ok(ana, "PUT", at, { key: second })).account.key, "bbbb")
  })

  test("removing one ends its own answers and refuses new ones, and nobody else's", async (t) => {
    const { p, a, ana, ben } = await house(t), [hers, his] = [(await give(a, ana, first)).body.account.id, (await give(a, ben, first)).body.account.id]
    const c = await chat(a, ana, hers), d = await chat(a, ben, his), text = "on and on ".repeat(30)
    await a.send(ana, c, `slow ${text}`)
    await a.send(ben, d, `slow ${text}`)
    await until("both", async () => (await a.messages(ana, c)).at(-1)!.text && (await a.messages(ben, d)).at(-1)!.text)
    await a.ok(ana, "DELETE", `/v1/accounts/${hers}`)
    const cut = await a.answered(ana, c)
    assert.deepEqual([cut.state, cut.problem, cut.count?.kind], ["interrupted", "Anthropic was removed while this was being written.", "estimated"])
    await until("the provider to notice", () => p.writing === 1)
    await a.send(ana, c, "say Anyone?")
    assert.equal((await a.answered(ana, c)).state, "failed")
    assert.equal(p.asked.length, 2)
    const whole = await a.answered(ben, d)
    assert.deepEqual([whole.state, whole.text], ["done", text])
  })

  test("a key is nowhere in plain text, also while it waits and when the provider repeats it", async (t) => {
    const { p, a, ana } = await house(t), logs: string[] = [], seen: unknown[] = []
    for (const kind of ["log", "error", "warn"] as const) t.mock.method(console, kind, (...x: unknown[]) => { logs.push(x.join(" ")) })
    const { id } = (await give(a, ana, first)).body.account, c = await chat(a, ana, id)
    for (const text of ["fail", "refuse", "say Fine"]) { await a.send(ana, c, text); await a.troubled(ana, c) }
    seen.push(await a.call(ana, "PUT", `/v1/accounts/${id}`, { key: wrong }))
    p.down = true
    p.key = undefined
    seen.push(await a.call(ana, "PUT", `/v1/accounts/${id}`, { key: second }), await a.messages(ana, c), await a.call(ana, "GET", "/v1/accounts"), await a.call(ana, "GET", "/v1/models"), logs)
    assert.ok(!JSON.stringify(seen).includes("secret"), JSON.stringify(seen))
    for (const f of fs.readdirSync(a.dir, { recursive: true, withFileTypes: true })) if (f.isFile()) {
      const data = fs.readFileSync(path.join(f.parentPath, f.name))
      for (const key of [first, second, wrong]) assert.ok(!data.includes(key), f.name)
    }
  })
})
