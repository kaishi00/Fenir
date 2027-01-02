import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { EngineError, openEndpoint, styles, tidyAddress, type AskRequest, type Reason } from "@fenir/engine"
import { parseAccounts, parseModels, type Account, type Models } from "@fenir/protocol"
import { provider } from "../../../e2e/provider.ts"
import { until } from "../../runner/test/helpers.ts"
import { app, follow, type App, type Device } from "./app.ts"

const key = "sk-secret-0123456789-abcd"
async function models(t: TestContext, o?: Parameters<typeof provider>[0]) {
  const p = await provider(o)
  t.after(() => p.close())
  return p
}
/** A server that isn't a model. */
async function other(t: TestContext, answer: http.RequestListener): Promise<string> {
  const s = http.createServer(answer)
  s.listen(0, "127.0.0.1")
  await once(s, "listening")
  t.after(() => { s.close(); s.closeAllConnections() })
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}/v1`
}
const add = async (a: App, d: Device, given: object): Promise<Account> => (await a.ok(d, "POST", "/v1/accounts", { id: randomUUID(), kind: "address", ...given })).account
const accounts = async (a: App, d: Device) => parseAccounts(await a.ok(d, "GET", "/v1/accounts"))
const list = async (a: App, d: Device): Promise<Models> => parseModels(await a.ok(d, "GET", "/v1/models"))
/** Without the stand-in's. */
const names = (m: Models) => m.models.filter((x) => x.ref.account !== "stand-in").map((x) => x.name)
async function chat(a: App, d: Device, account: string, model = "small"): Promise<string> {
  const id = await a.chat(d)
  await a.ok(d, "PATCH", `/v1/chats/${id}`, { model: { account, model } })
  return id
}
const request = (text: string, more: Partial<AskRequest> = {}): AskRequest => ({
  model: "small", system: "Be kind.", messages: [{ from: "person", text }], tools: [], signal: AbortSignal.timeout(20_000), write() {}, heard() {}, ...more,
})
const because = (reason: Reason, message?: RegExp) => (e: unknown) => {
  assert.ok(e instanceof EngineError, String(e))
  assert.equal(e.reason, reason, e.message)
  if (message) assert.match(e.message, message)
  assert.ok(!e.message.includes("secret"), e.message)
  return true
}

test("an address is taken as people write it", () => {
  for (const [typed, openai, anthropic] of [
    ["homeserver:11434", "http://homeserver:11434/v1", "http://homeserver:11434"],
    [" http://192.168.1.5:8080/v1/ ", "http://192.168.1.5:8080/v1", "http://192.168.1.5:8080"],
    ["192.168.1.5:8080", "http://192.168.1.5:8080/v1", "http://192.168.1.5:8080"],
    ["[::1]:8080", "http://[::1]:8080/v1", "http://[::1]:8080"],
    ["models.example.com", "https://models.example.com/v1", "https://models.example.com"],
    ["nas.local/v1/chat/completions", "http://nas.local/v1", "http://nas.local"],
    ["https://example.com/api/v1/models", "https://example.com/api/v1", "https://example.com/api"],
    ["https://example.com/v1/messages", "https://example.com/v1", "https://example.com"],
  ] as const) assert.deepEqual([tidyAddress(typed, "openai"), tidyAddress(typed, "anthropic")], [openai, anthropic], typed)
  for (const bad of ["", "   ", "file:///etc/passwd", "ftp://x", "http://", "https://ana:secret@example.com", "https://example.com/?key=1", "https://example.com/#x", "two words"]) assert.equal(tidyAddress(bad, "openai"), undefined, bad)
})

test("accounts stay in the order they were added, also when two came at the same moment", { tags: ["models.custom"] }, async (t) => {
  const a = await app(t), p = await models(t), ana = a.person("Ana", "owner")
  const ids = ["b0000000-0000-4000-8000-000000000000", "a0000000-0000-4000-8000-000000000000"]
  for (const id of ids) await add(a, ana, { id, address: p.address })
  a.server.space(a.server.access(ana.person, ana.space)).exec("UPDATE accounts SET created = 1")
  assert.deepEqual((await accounts(a, ana)).map((x) => x.id), ids)
  assert.deepEqual([...new Set((await list(a, ana)).models.map((x) => x.ref.account))].filter((x) => ids.includes(x)), ids)
})

for (const style of styles) describe(`an address in ${style}'s format`, { tags: ["models.custom"] }, () => {
  const at = (address: string, more: object = {}) => ({ id: "a1", name: "Home server", style, address: tidyAddress(address, style)!, key, ...more })

  test("answers in pieces and says its counts", async (t) => {
    const p = await models(t), pieces: string[] = [], heard: any[] = []
    const said = await openEndpoint(at(p.address)).ask(request("say Hello there, Ana", { write: (x) => pieces.push(x), heard: (h) => heard.push(h) }))
    assert.ok(!("wait" in said))
    assert.deepEqual([said.text, said.tokens, said.cut, pieces], ["Hello there, Ana", { input: 20, output: 4, cached: 5 }, false, ["Hello", " ther", "e, An", "a"]])
    assert.equal(heard.at(-1).id, "answer-1")
    assert.equal(p.asked.length, 1)
    const { body } = p.asked[0]!
    assert.deepEqual([p.asked[0]!.style, p.asked[0]!.key, body.model, body.stream], [style, key, "small", true])
    // Nothing that a small server may not know, and no limit of our own where none has to be named.
    assert.equal("max_completion_tokens" in body || "store" in body || "reasoning_effort" in body || "tools" in body, false)
    assert.equal(body.max_tokens, style === "openai" ? undefined : 8192)
  })

  test("goes on with what was said before", async (t) => {
    const p = await models(t), engine = openEndpoint(at(p.address)), first = await engine.ask(request("say One"))
    assert.ok(!("wait" in first))
    await engine.ask(request("", { messages: [{ from: "person", text: "say One" }, { from: "model", kept: first.kept }, { from: "person", text: "say Two" }] }))
    const said = p.asked[1]!.body.messages.filter((m: any) => m.role !== "system").map((m: any) => [m.role, typeof m.content === "string" ? m.content : m.content.map((c: any) => c.text).join("")])
    assert.deepEqual(said, [["user", "say One"], ["assistant", "One"], ["user", "say Two"]])
  })

  test("one without a key gets none", async (t) => {
    const p = await models(t), { key: _, ...free } = at(p.address)
    await openEndpoint(free).ask(request("say Hi"))
    await openEndpoint(free).models(AbortSignal.timeout(5000))
    assert.equal(p.asked[0]!.key, undefined)
  })

  test("a certificate that isn't trusted won't be by itself, and one that couldn't be reached can be", async (t) => {
    let code = ""
    t.mock.method(globalThis, "fetch", async () => { throw new TypeError("fetch failed", { cause: Object.assign(new Error("No"), { code }) }) })
    for (const [c, passes] of [["ERR_TLS_CERT_ALTNAME_INVALID", false], ["DEPTH_ZERO_SELF_SIGNED_CERT", false], ["CERT_HAS_EXPIRED", false], ["ECONNREFUSED", true], ["EAI_AGAIN", true]] as const) {
      code = c
      await assert.rejects(openEndpoint(at("http://127.0.0.1:9/v1")).ask(request("say Hi")), (e) => because("refused")(e) && (e as EngineError).passes === passes, c)
    }
  })

  test("a count that never came is null", async (t) => {
    const said = await openEndpoint(at((await models(t)).address)).ask(request("no count Hello"))
    assert.ok(!("wait" in said))
    assert.equal(said.tokens, null)
  })

  test("stops when it is told to", async (t) => {
    const p = await models(t), stop = new AbortController(), text = `slow ${"and so on ".repeat(100)}`
    await assert.rejects(openEndpoint(at(p.address)).ask(request(text, { signal: stop.signal, write: () => stop.abort(new Error("enough")) })), /enough/)
    await until("the provider to notice", () => p.writing === 0)
  })

  test("what goes wrong has a reason, is asked once and never shows the key", async (t) => {
    const p = await models(t), engine = openEndpoint(at(p.address))
    for (const [text, reason, message] of [
      ["fail", "failed", /^Home server answered with an error \(500\): Something broke for \[key\]$/],
      ["busy", "refused", /^Home server answered with an error \(429\): Too many requests$/],
      ["refuse", "refused", /\(401\): Incorrect API key provided: \[key\]$/],
      ["go away", "failed", /^The connection to Home server broke\.$/],
      ["end early", "failed", /^The connection to Home server broke\.$/],
      ["stop early", "failed", /^Home server ended the connection before the answer was finished\.$/],
    ] as const) {
      const before = p.asked.length
      await assert.rejects(engine.ask(request(text)), because(reason, message), text)
      assert.equal(p.asked.length, before + 1, text)
    }
    await p.close()
    await assert.rejects(engine.ask(request("say Hi")), because("refused", /^Home server can't be reached \(ECONNREFUSED\)\.$/))
  })

  test("a redirect, a web page, silence and an endless answer each end with a clear reason", async (t) => {
    const p = await models(t), none = AbortSignal.timeout(20_000)
    const cases: [http.RequestListener, Reason, RegExp][] = [
      [(_, res) => res.writeHead(307, { location: p.address }).end(), "refused", /sends every request on to another address/],
      [(_, res) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<h1>Hello</h1>"), "refused", /a web page, not a model/],
      [() => {}, "failed", /said nothing for 1 seconds/],
    ]
    for (const [answer, reason, why] of cases) {
      const engine = openEndpoint(at(await other(t, answer)), { quietMs: 600, listMs: 600 })
      await assert.rejects(engine.ask(request("say Hi")), because(reason, why))
      await assert.rejects(engine.models(none), because("refused", reason === "refused" ? why : /didn't answer within 1 seconds/))
    }
    assert.deepEqual([p.asked.length, p.looks], [0, 0])
    // Each of these goes on for as long as anyone listens.
    const drip = await other(t, (_, res) => { res.writeHead(200, { "content-type": "application/json" }); const more = setInterval(() => res.write(" "), 50); res.on("close", () => clearInterval(more)) })
    await assert.rejects(openEndpoint(at(drip), { listMs: 600 }).models(none), because("refused", /didn't answer within/))
    const flood = await other(t, (_, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" })
      const part = Buffer.alloc(1 << 20, "x"), more = () => { while (res.write(part)); }
      res.on("drain", more)
      more()
    })
    await assert.rejects(openEndpoint(at(flood)).ask(request("say Hi")), because("failed", /more than an answer can hold/))
    await assert.rejects(openEndpoint(at(flood)).models(none), because("failed", /more than an answer can hold/))
  })

  test("a clear no stays one when its reason breaks off", async (t) => {
    const address = await other(t, (req, res) => { req.resume(); res.writeHead(401, { "content-type": "application/json", "content-length": "500" }); res.write("{"); setTimeout(() => res.destroy(), 50) })
    await assert.rejects(openEndpoint(at(address)).ask(request("say Hi")), because("refused", /\(401\)/))
  })

  test("the list has names and sizes, and what isn't a list is said to be none", async (t) => {
    const p = await models(t)
    assert.deepEqual(await openEndpoint(at(p.address)).models(AbortSignal.timeout(5000)), [{ id: "small", name: "Small", context: 32_000 }, { id: "large", name: "Large", context: 200_000 }])
    for (const answer of [(_, res) => res.writeHead(404, { "content-type": "text/html" }).end("<h1>?</h1>"), (_, res) => res.end("{}"), (_, res) => res.end("hello")] as http.RequestListener[])
      await assert.rejects(openEndpoint(at(await other(t, answer))).models(AbortSignal.timeout(5000)), because("no-list", /Type in their names/))
  })
})

describe("accounts", { tags: ["models.custom"] }, () => {
  test("the owner adds an address, chats with it, changes it and removes it", async (t) => {
    const a = await app(t, { lookAgainMs: 0 }), ana = a.person("Ana", "owner"), p = await models(t, { key }), q = await models(t)
    const id = randomUUID(), given = { id, kind: "address", provider: "openai", name: "Home server", address: p.address.replace("http://", ""), key: ` ${key}\n` }
    const [one, two] = await Promise.all([a.ok(ana, "POST", "/v1/accounts", given), a.ok(ana, "POST", "/v1/accounts", given)]) // sent again, since no answer had come
    assert.deepEqual(one, two)
    assert.deepEqual(await accounts(a, ana), [{ id, kind: "address", provider: "openai", name: "Home server", address: p.address, key: "abcd", models: null, pending: null, share: null }])
    assert.deepEqual((await list(a, ana)).models.at(-1), { ref: { account: id, model: "large" }, name: "Large", accountName: "Home server", from: null, context: 200_000, efforts: ["off", "minimal", "low", "medium", "high", "xhigh", "max"], guessed: true, effort: null, fast: null, tools: true, sees: null })

    const c = await chat(a, ana, id)
    await a.send(ana, c, "say Hello")
    const said = await a.answered(ana, c)
    assert.deepEqual([said.text, said.state, said.count], ["Hello", "done", { kind: "final", tokens: { input: 20, output: 2, cached: 5 } }])

    const at = `/v1/accounts/${id}`, change = (x: object) => a.call(ana, "PUT", at, x)
    // A name needs nobody at the other end.
    const looks = p.looks
    assert.equal((await change({ name: "The big one" })).body.account.name, "The big one")
    assert.equal(p.looks, looks)
    // What doesn't work changes nothing.
    const closed = await models(t), nobody = closed.address
    await closed.close()
    for (const [x, why] of [[{ key: "wrong-secret-key-0000" }, /\(401\)/], [{ address: nobody }, /type in its key again/], [{ address: nobody, key }, /can't be reached/], [{ key: "two words" }, /isn't a key/], [{ key: "sk-ant-oat01-secret" }, /Claude plan/], [{ address: "" }, /isn't an address/]] as const) {
      const r = await change(x)
      assert.equal(r.status, 409, JSON.stringify(x))
      assert.match(r.body.error, why)
      assert.ok(!r.body.error.includes("secret"))
    }
    await a.send(ana, c, "say Still here")
    assert.equal((await a.answered(ana, c)).text, "Still here")
    // A field that was left empty takes no key away.
    assert.equal((await a.ok(ana, "PUT", at, { key: " " })).account.key, "abcd")
    // Two changes at once: one of them is told, and nothing is lost without a word.
    p.listMs = 300
    const both = await Promise.all([change({ models: ["one"] }), new Promise((r) => setTimeout(r, 100)).then(() => { p.listMs = 0; return change({ models: ["two"] }) })])
    assert.deepEqual(both.map((r) => r.status), [409, 200])
    assert.deepEqual((await accounts(a, ana))[0]!.models, ["two"])
    p.listMs = 300
    const typed = await Promise.all([change({ models: ["three"] }), new Promise((r) => setTimeout(r, 100)).then(() => { p.listMs = 0; return change({ models: ["four"] }) })])
    assert.deepEqual(typed.map((r) => r.status), [409, 200])
    await a.ok(ana, "PUT", at, { models: null })
    // Another place, in the other format and without a key.
    const moved = await a.ok(ana, "PUT", at, { address: q.address, provider: "anthropic", key: null })
    assert.deepEqual(moved.account, { id, kind: "address", provider: "anthropic", name: "The big one", address: q.address.replace("/v1", ""), key: null, models: null, pending: null, share: null })
    await a.send(ana, c, "say Moved")
    assert.equal((await a.answered(ana, c)).text, "Moved")
    assert.deepEqual([q.asked[0]!.style, q.asked[0]!.key], ["anthropic", undefined])

    // Taking it away ends what it is writing, and then it isn't there any more.
    await a.send(ana, c, `slow ${"on and on ".repeat(50)}`)
    await until("the first words", async () => (await a.messages(ana, c)).at(-1)!.text)
    await a.ok(ana, "DELETE", at)
    const cut = await a.answered(ana, c)
    assert.deepEqual([cut.state, cut.problem, cut.count?.kind], ["interrupted", "The big one was removed while this was being written.", "estimated"])
    await a.send(ana, c, "say Anyone?")
    const gone = await a.answered(ana, c)
    assert.deepEqual([gone.state, gone.problem, gone.count], ["failed", "This model isn't there any more. Choose another one.", undefined])
    assert.deepEqual([await accounts(a, ana), names(await list(a, ana))], [[], []])
    assert.equal((await a.call(ana, "DELETE", at)).status, 404)
  })

  test("names that are typed in need no list, and a short key isn't shown", async (t) => {
    const a = await app(t, { lookAgainMs: 0 }), ana = a.person("Ana", "owner"), p = await models(t)
    const quiet = await other(t, (_, res) => res.writeHead(404).end())
    assert.match((await a.call(ana, "POST", "/v1/accounts", { id: randomUUID(), kind: "address", address: quiet })).body.error, /Type in their names/)
    const typed = await add(a, ana, { address: quiet, key: "short", models: [" one ", "two", "one"] })
    assert.deepEqual([typed.name, typed.key, typed.models], [new URL(quiet).host, "", ["one", "two"]])
    // Where there is a list, it says more about them.
    const known = await add(a, ana, { name: "Known", address: p.address, models: ["large", "hidden"] })
    const { looks } = p, { models: all, problems, loading } = await list(a, ana)
    assert.deepEqual(all.filter((m) => m.ref.account === known.id).map((m) => [m.name, m.context]), [["Large", 200_000], ["hidden", null]])
    assert.deepEqual([problems, loading, p.looks], [[], [], looks])
    // From here on, it is asked.
    await a.ok(ana, "PUT", `/v1/accounts/${known.id}`, { models: null })
    assert.deepEqual(names(await list(a, ana)), ["one", "two", "Small", "Large"])
    for (const none of [[], [" "], ["x".repeat(201)]]) assert.equal((await a.call(ana, "PUT", `/v1/accounts/${known.id}`, { models: none })).status, 409)
  })

  test("a key that can't be opened any more is asked for again, and a name can still be changed", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), p = await models(t, { key }), { id } = await add(a, ana, { address: p.address, key }), at = `/v1/accounts/${id}`
    a.server.space(a.server.access(ana.person, ana.space)).prepare("UPDATE accounts SET sealed = 'damaged'").run()
    assert.equal((await a.ok(ana, "PUT", at, { name: "Cellar" })).account.name, "Cellar")
    assert.deepEqual(await a.call(ana, "PUT", at, { models: null }), { status: 409, body: { error: "The key of Cellar can't be opened any more. Type it in again." } })
    assert.equal((await a.ok(ana, "PUT", at, { key })).account.key, "abcd")
  })

  test("nobody else can add an address, and Fenir's own isn't one", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), p = await models(t)
    for (const role of ["member", "guest"] as const) {
      const r = await a.call(a.person(role, role), "POST", "/v1/accounts", { id: randomUUID(), kind: "address", address: p.address })
      assert.deepEqual(r, { status: 409, body: { error: "Only the owner can add an address." } })
    }
    assert.equal(p.looks, 0)
    for (const host of ["127.0.0.1", "localhost", "[::ffff:127.0.0.1]", "127.1.2.3"]) {
      const r = await a.call(ana, "POST", "/v1/accounts", { id: randomUUID(), kind: "address", address: `http://${host}:${new URL(a.base).port}`, models: ["x"] })
      assert.deepEqual(r, { status: 409, body: { error: "That is Fenir's own address. Use the one where the model runs." } }, host)
    }
    assert.equal((await a.call(ana, "POST", "/v1/accounts", { id: "chatgpt", kind: "address", address: p.address })).status, 409)
    for (const x of [{ kind: "other" }, { kind: "address", provider: "nobody", address: "x" }, { kind: "address", address: 7 }, { kind: "address", address: "x", models: "all" }])
      assert.equal((await a.call(ana, "POST", "/v1/accounts", { id: randomUUID(), ...x })).status, 400)
  })

  test("a key is nowhere in plain text", async (t) => {
    const a = await app(t), logs: string[] = []
    for (const kind of ["log", "error", "warn"] as const) t.mock.method(console, kind, (...x: unknown[]) => { logs.push(x.join(" ")) })
    const ana = a.person("Ana", "owner"), p = await models(t), { id } = await add(a, ana, { address: p.address, key }), c = await chat(a, ana, id)
    for (const text of ["fail", "refuse", "say Fine"]) { await a.send(ana, c, text); await a.troubled(ana, c) }
    const seen = JSON.stringify([await a.messages(ana, c), await accounts(a, ana), await list(a, ana), logs])
    assert.ok(!seen.includes(key), seen)
    assert.equal(p.asked.length, 3)
    for (const f of fs.readdirSync(a.dir, { recursive: true, withFileTypes: true })) if (f.isFile()) assert.ok(!fs.readFileSync(path.join(f.parentPath, f.name)).includes(key), f.name)
  })
})

describe("the list of models", { tags: ["models.custom", "app.saved-copy"] }, () => {
  /** Each of five has these models. How fast is the middle of them, since a busy computer can hold up any one for seconds. */
  async function atOnce(a: App, d: Device, expected: string[]): Promise<Models> {
    const took: number[] = []
    let all!: Models
    for (let i = 0; i < 5; i++) {
      const started = performance.now(), late = Promise.withResolvers<never>(), timer = setTimeout(() => late.reject(new Error("The list waits for something")), 20_000)
      try { all = await Promise.race([list(a, d), late.promise]) } finally { clearTimeout(timer) }
      took.push(performance.now() - started)
      assert.deepEqual(names(all), expected)
    }
    assert.ok(took.toSorted((x, y) => x - y)[2]! < 1000, `it took ${took.join(", ")} ms`)
    return all
  }

  test("comes at once from what was saved while a provider is slow or down, and apps hear when it differs", async (t) => {
    const a = await app(t, { lookAgainMs: 0 }), ana = a.person("Ana", "owner"), ben = a.person("Ben"), p = await models(t)
    const { id } = await add(a, ana, { name: "Home server", address: p.address })
    const mine = follow(a.base, ana), his = follow(a.base, ben), heard = () => mine.got.filter((u) => u.kind === "changed" && u.what === "models").length
    await mine.has("start")
    await his.has("start")
    // The same list again is nothing to tell.
    const { looks } = p
    await atOnce(a, ana, ["Small", "Large"])
    await until("the look", () => p.looks > looks)
    await new Promise((r) => setTimeout(r, 200))
    assert.equal(heard(), 0)

    // As slow as can be: it says nothing until all of these have their list.
    const answers = Promise.withResolvers<void>(), before = p.looks
    p.models = [{ id: "new" }]
    p.held = answers.promise
    await until("the next look", async () => { await atOnce(a, ana, ["Small", "Large"]); return p.looks > before })
    await atOnce(a, ana, ["Small", "Large"])
    assert.equal(p.looks, before + 1) // the others didn't ask as well
    p.held = undefined
    answers.resolve()
    await until("the new list", () => heard() === 1)
    await atOnce(a, ana, ["new"])

    // Down: the list stays, also over a restart, and says why it may be old.
    await p.close()
    await until("the problem", async () => /ECONNREFUSED/.test((await atOnce(a, ana, ["new"])).problems[0]?.why ?? ""))
    const down = await atOnce(a, ana, ["new"])
    assert.deepEqual([down.problems, down.loading], [[{ account: id, why: "Home server can't be reached (ECONNREFUSED)." }], []])
    await until("the news of it", () => heard() > 1)
    assert.deepEqual(his.got.filter((u) => !(u.kind === "changed" && u.what === "away")).map((u) => u.kind), ["start"]) // the server's own address can become known only now, and that is for everyone
    await mine.cut()
    await his.cut()
    await a.stop()
    await a.start()
    await atOnce(a, ana, ["new"])
  })
})
