import assert from "node:assert/strict"
import { once } from "node:events"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { inspect } from "node:util"
import { test, type TestContext } from "node:test"
import type { AskRequest, Message, Reason } from "@fenir/engine"
import type { AddressInfo } from "node:net"
import { folder, until } from "../../runner/test/helpers.ts"
import { openPeople } from "../src/people.ts"
import { openPlan } from "../src/plans.ts"
import { serve } from "../src/routes.ts"
import { openServer, type Access } from "../src/storage.ts"
import { signedIn } from "./session.ts"
import { agreed, call, json, offered, openai, says, streams, thought, words } from "./openai.ts"

const model = "gpt-5.4"
const asks = (change: Partial<AskRequest> = {}): AskRequest =>
  ({ model, system: "Be brief.", messages: [{ from: "person", text: "Hi" }], tools: [], signal: AbortSignal.timeout(30_000), write() {}, heard() {}, ...change })
const because = (reason: Reason, passes?: boolean) => (e: any) => e.reason === reason && (passes === undefined || e.passes === passes)

function setup(t: TestContext, o: { giveUpAfterMs?: number } = {}) {
  const dir = folder(t), server = openServer(dir), chatgpt = openPlan("chatgpt", server, o)
  t.after(() => { chatgpt.close(); server.close() })
  const person = (name: string, role: "owner" | "member" | "guest") => {
    const id = server.addPerson(name, role)
    return server.access(id, server.personalSpace(id))
  }
  const ana = person("Ana", "owner")
  return {
    dir, server, chatgpt, ana, ben: person("Ben", "member"), gia: person("Gia", "guest"),
    async signIn(a: Access = ana) {
      const s = await chatgpt.startSignIn(a)
      await s.finish(agreed(s.url))
    },
    saved: (a: Access) => server.space(a).prepare("SELECT provider, sealed FROM sign_ins").all(),
    /** Makes the saved token one that has ended. */
    expire() {
      const about = `sign-in/${ana.space}/openai`, row = server.space(ana).prepare("SELECT sealed FROM sign_ins").get()!
      const now = JSON.parse(server.secrets.unseal(row.sealed as string, about))
      server.space(ana).prepare("UPDATE sign_ins SET sealed = ?").run(server.secrets.seal(JSON.stringify({ ...now, expires: 1 }), about))
    },
  }
}

test("signing in with a pasted address, asking, and signing out", { tags: ["chatgpt.sign-in"] }, async (t) => {
  const { chatgpt, ana, signIn, saved, server } = setup(t), ai = openai(t)
  await assert.rejects(chatgpt.ask(ana, asks()), because("not-signed-in"))
  assert.equal(chatgpt.signedIn(ana), false)
  const s = await chatgpt.startSignIn(ana)
  const at = new URL(s.url).searchParams
  assert.equal(new URL(s.url).origin, "https://auth.openai.com")
  assert.equal(at.get("agent_name_hint"), "Fenir")
  assert.equal(at.get("ext_agent_host_id"), `urn:uuid:${server.setting("host", () => "")}`)
  await s.finish(agreed(s.url))
  assert.equal(chatgpt.signedIn(ana), true)

  const a = await chatgpt.ask(ana, asks())
  assert.ok("text" in a)
  assert.equal(a.text, "Hello")
  assert.deepEqual(a.tokens, { input: 30, output: 5, cached: 20 })
  assert.equal(ai.asks()[0]!.token, "access-secret-1")

  assert.deepEqual(await chatgpt.signOut(ana), { revoked: true })
  assert.deepEqual(ai.sent.at(-1), { url: "https://auth.openai.com/api/accounts/oauth/revoke", body: { token: "refresh-secret-1", token_type_hint: "refresh_token", client_id: "client-1" } })
  assert.deepEqual(saved(ana), [])
  await assert.rejects(chatgpt.ask(ana, asks()), because("not-signed-in"))
  await signIn()
  assert.equal(new URL(s.url).searchParams.get("ext_agent_host_id"), `urn:uuid:${server.setting("host", () => "")}`)
})

test("a browser on the server's own computer finishes it without pasting", { tags: ["chatgpt.sign-in", "chatgpt.by-itself"] }, async (t) => {
  const { chatgpt, ana } = setup(t)
  openai(t)
  const s = await chatgpt.startSignIn(ana)
  assert.equal((await fetch(agreed(s.url), { headers: { connection: "close" } })).status, 200)
  await s.done
  assert.equal(chatgpt.signedIn(ana), true)
})

test("a wrong address saves nothing", async (t) => {
  const { chatgpt, ana, saved } = setup(t), ai = openai(t)
  const old = await chatgpt.startSignIn(ana), s = await chatgpt.startSignIn(ana)
  await old.done.catch(() => {})
  for (const address of [agreed(old.url), agreed(s.url).replace("http://127.0.0.1:1455", "https://example.com"), "not an address"]) {
    await assert.rejects(chatgpt.finishSignIn(ana, address), /isn't from this sign-in/)
    assert.deepEqual(saved(ana), [])
  }
  assert.deepEqual(ai.sent, [])
  await chatgpt.finishSignIn(ana, agreed(s.url)) // it was still going
  assert.equal(chatgpt.signedIn(ana), true)
  await assert.rejects(chatgpt.finishSignIn(ana, "x"), /No sign-in is running/)
})

test("a sign-in the person refused at ChatGPT saves nothing", async (t) => {
  const { chatgpt, ana, saved } = setup(t), ai = openai(t)
  const s = await chatgpt.startSignIn(ana), at = new URL(s.url).searchParams
  await assert.rejects(s.finish(`${at.get("redirect_uri")}?error=access_denied&state=${at.get("state")}`), because("sign-in-failed"))
  assert.deepEqual([saved(ana), ai.sent], [[], []])
})

test("a sign-in that runs out of time while ChatGPT answers says so", async (t) => {
  const { chatgpt, ana, saved } = setup(t, { giveUpAfterMs: 1000 }), never = Promise.withResolvers<Response>()
  openai(t, { token: () => never.promise })
  const s = await chatgpt.startSignIn(ana)
  await assert.rejects(chatgpt.finishSignIn(ana, agreed(s.url)), /took too long/)
  never.resolve(json({}, 500))
  assert.deepEqual(saved(ana), [])
})

test("a saved sign-in that can't be opened counts as none, and signing out doesn't claim ChatGPT was told", async (t) => {
  const { chatgpt, server, ana, signIn, saved } = setup(t), ai = openai(t)
  await signIn()
  server.space(ana).prepare("UPDATE sign_ins SET sealed = 'damaged'").run()
  assert.equal(chatgpt.signedIn(ana), false)
  await assert.rejects(chatgpt.ask(ana, asks()), because("not-signed-in"))
  assert.deepEqual(await chatgpt.signOut(ana), { revoked: false })
  assert.deepEqual(saved(ana), [])
  assert.ok(!ai.sent.some((s) => s.url.endsWith("/revoke")))
  assert.deepEqual(await chatgpt.signOut(ana), { revoked: true }) // there was nothing left
})

test("until the owner turns it on, only they can use a plan, and nobody uses one outside their own space", async (t) => {
  const { chatgpt, server, ana, ben, gia, signIn } = setup(t)
  openai(t)
  await signIn()
  for (const a of [ben, gia]) {
    assert.throws(() => chatgpt.allowOthers(a, true), /Only the owner/)
    assert.equal(chatgpt.allowed(a), false)
    assert.equal(chatgpt.signedIn(a), false)
    await assert.rejects(chatgpt.startSignIn(a), /hasn't turned on/)
    await assert.rejects(chatgpt.finishSignIn(a, "x"), /hasn't turned on/)
    await assert.rejects(chatgpt.ask(a, asks()), /hasn't turned on/)
    await assert.rejects(chatgpt.check(a, model, AbortSignal.timeout(30_000)), /hasn't turned on/)
  }
  chatgpt.allowOthers(ana, true)
  const project = server.addProject("Garden", [ana.person, ben.person])
  for (const a of [server.access(ana.person, project), server.access(ben.person, project)]) {
    assert.throws(() => chatgpt.allowOthers(a, true), /own space/)
    await assert.rejects(chatgpt.startSignIn(a), /own space/)
    await assert.rejects(chatgpt.finishSignIn(a, "x"), /own space/)
    await assert.rejects(chatgpt.signOut(a), /own space/)
    await assert.rejects(chatgpt.ask(a, asks()), /own space/)
    assert.throws(() => chatgpt.signedIn(a), /own space/)
  }
  assert.equal(chatgpt.signedIn(ana), true)
})

test("each person's plan answers only them, and signing out ends only theirs", async (t) => {
  const { chatgpt, ana, ben, gia, signIn, saved } = setup(t), ai = openai(t)
  chatgpt.allowOthers(ana, true)
  await signIn(ana)
  const bens = await chatgpt.startSignIn(ben)
  for (const a of [ana, gia]) {
    await assert.rejects(chatgpt.startSignIn(a), /Someone else/)
    await assert.rejects(chatgpt.finishSignIn(a, agreed(bens.url)), /No sign-in is running/)
  }
  await bens.finish(agreed(bens.url))
  const tokens = async (a: Access) => { await chatgpt.ask(a, asks()); return ai.asks().at(-1)!.token }
  assert.deepEqual([await tokens(ana), await tokens(ben)], ["access-secret-1", "access-secret-2"])
  await assert.rejects(chatgpt.ask(gia, asks()), because("not-signed-in"))
  assert.equal(ai.asks().length, 2)

  assert.deepEqual(await chatgpt.signOut(gia), { revoked: true }) // there was nothing
  assert.ok(!ai.sent.some((s) => s.url.endsWith("/revoke")))
  await chatgpt.signOut(ben)
  assert.equal(ai.sent.at(-1)!.body.token, "refresh-secret-2")
  assert.deepEqual([saved(ana).length, saved(ben).length], [1, 0])
  assert.equal(await tokens(ana), "access-secret-1")
})

test("what was caught for one person finishes nothing for another, who gets nothing of it, and still finishes theirs", { tags: ["chatgpt.by-itself"] }, async (t) => {
  const { server, chatgpt, ana, ben, gia, saved } = setup(t), ai = openai(t), web = serve(server, { people: openPeople(server) })
  web.listen(0, "127.0.0.1")
  await once(web, "listening")
  t.after(() => { web.closeAllConnections(); web.close() })
  chatgpt.allowOthers(ana, true)
  const post = (a: Access) => {
    const { secret } = signedIn(server, a.person)
    return async (path: string, body?: object) => {
      const r = await fetch(`http://127.0.0.1:${(web.address() as AddressInfo).port}/v1/chatgpt/${path}`, { method: "POST", headers: { authorization: `Bearer ${secret}`, connection: "close" }, ...(body && { body: JSON.stringify(body) }) })
      return { status: r.status, body: await r.json() as any }
    }
  }
  const [bens, gias, anas] = [post(ben), post(gia), post(ana)], started = await bens("sign-in")
  assert.equal(started.status, 200)
  const address = agreed(started.body.url)
  for (const other of [gias, anas]) assert.deepEqual(await other("sign-in/finish", { address }), { status: 409, body: { error: "No sign-in is running. Start again." } })
  assert.equal(ai.sent.length, 0) // nobody asked OpenAI about it
  // The app sends it again if an answer was lost, and OpenAI takes each only once. One that comes after the end hears that nothing runs.
  assert.ok((await Promise.all([bens("sign-in/finish", { address }), bens("sign-in/finish", { address })])).some((r) => r.status === 200))
  assert.equal(ai.sent.filter((s) => s.url.endsWith("/token")).length, 1)
  assert.deepEqual([ana, ben, gia].map((a) => saved(a).length), [0, 1, 0])
  // Gia's own try doesn't take Ben's either.
  const own = await gias("sign-in")
  assert.notEqual((await gias("sign-in/finish", { address })).status, 200)
  assert.deepEqual([ana, ben, gia].map((a) => saved(a).length), [0, 1, 0])
  assert.equal((await gias("sign-in/finish", { address: agreed(own.body.url) })).status, 200)
  assert.deepEqual([ana, ben, gia].map((a) => saved(a).length), [0, 1, 1])
})

test("turning it off ends what others are asking and signing in to, and leaves the owner's going", async (t) => {
  const { dir, chatgpt, ana, ben, gia, signIn, saved } = setup(t)
  const waiting: ((r: Response) => void)[] = [], two = Promise.withResolvers<void>()
  const list = Promise.withResolvers<void>()
  const ai = openai(t, {
    model: (_, n) => n > 2 ? says([words("Hello")]) : new Promise((r) => { if (waiting.push(r) === 2) two.resolve() }),
    models: () => { list.resolve(); return new Promise(() => {}) },
  })
  chatgpt.allowOthers(ana, true)
  await signIn(ana)
  await signIn(ben)
  const anas = chatgpt.ask(ana, asks())
  anas.catch(() => {}) // it is looked at further down
  const bens = assert.rejects(chatgpt.ask(ben, asks()), /hasn't turned on/)
  const bensList = assert.rejects(chatgpt.models(ben, AbortSignal.timeout(30_000)), /hasn't turned on/)
  const gias = await chatgpt.startSignIn(gia), given = assert.rejects(gias.done, /hasn't turned on/)
  await Promise.all([two.promise, list.promise])
  chatgpt.allowOthers(ana, false)
  const next = await chatgpt.startSignIn(ana), ended = assert.rejects(next.done, /cancelled/) // Gia's no longer holds it up
  next.cancel()
  await Promise.all([given, ended])
  await Promise.all([bens, bensList]) // while their answers are still to come
  for (const answer of waiting) answer(says([words("Hello")]))
  assert.equal(((await anas) as any).text, "Hello")
  await assert.rejects(chatgpt.ask(ben, asks()), /hasn't turned on/)
  assert.equal(ai.asks().length, 2)

  // It stays off in a server that starts again, and works at once when it is turned on.
  const again = openServer(dir), later = openPlan("chatgpt", again)
  t.after(() => { later.close(); again.close() })
  assert.equal(later.others(), false)
  chatgpt.allowOthers(ana, true)
  assert.equal(later.others(), true)
  assert.equal(((await chatgpt.ask(ben, asks())) as any).text, "Hello")

  // Someone it is off for can still get their sign-in out of Fenir.
  chatgpt.allowOthers(ana, false)
  assert.equal(chatgpt.signedIn(ben), true)
  assert.deepEqual(await chatgpt.signOut(ben), { revoked: true })
  assert.deepEqual([saved(ana).length, saved(ben).length], [1, 0])
})

test("a new sign-in ends the person's earlier one, another person waits, and one left open is given up", async (t) => {
  const { chatgpt, server, ana, saved } = setup(t, { giveUpAfterMs: 1500 })
  openai(t)
  const first = await chatgpt.startSignIn(ana), second = await chatgpt.startSignIn(ana)
  await assert.rejects(first.done, /cancelled/)
  const id = server.addPerson("Olga", "member"), olga = server.access(id, server.personalSpace(id))
  chatgpt.allowOthers(ana, true)
  await assert.rejects(chatgpt.startSignIn(olga), /Someone else/)
  await assert.rejects(chatgpt.finishSignIn(olga, agreed(second.url)), /No sign-in is running/)
  second.cancel()
  await assert.rejects(second.done, /cancelled/)
  const third = await chatgpt.startSignIn(olga)
  await assert.rejects(third.done, /took too long/)
  assert.deepEqual([...saved(ana), ...saved(olga)], [])
  await (await chatgpt.startSignIn(ana)).done.catch(() => {}) // the port is free again
})

test("another program on the sign-in's port is said", async (t) => {
  const { chatgpt, ana } = setup(t)
  openai(t)
  const other = http.createServer().listen(1455, "127.0.0.1")
  await once(other, "listening")
  try { await assert.rejects(chatgpt.startSignIn(ana), because("port-busy")) } finally { other.close(); await once(other, "close") }
})

test("two requests at once with an ended token renew it once", { tags: ["chatgpt.sign-in"] }, async (t) => {
  const { chatgpt, ana, signIn, expire } = setup(t)
  const ai = openai(t)
  await signIn()
  expire()
  await Promise.all([chatgpt.ask(ana, asks()), chatgpt.ask(ana, asks()), chatgpt.ask(ana, asks())])
  assert.deepEqual(ai.renewals, ["refresh-secret-1"])
  assert.deepEqual(ai.asks().map((s) => s.token), Array(3).fill("access-secret-2"))
})

test("a request given up while the token is renewed doesn't lose the new token", async (t) => {
  const { chatgpt, ana, signIn, expire } = setup(t)
  const started = Promise.withResolvers<void>(), go = Promise.withResolvers<void>()
  const ai = openai(t, {
    token: async (_, n) => {
      if (n === 2) { started.resolve(); await go.promise }
      return json({ access_token: `access-secret-${n}`, refresh_token: `refresh-secret-${n}`, id_token: "id-secret", expires_in: 3600, scope: "chatgpt.tokens.use.direct" })
    },
  })
  await signIn()
  expire()
  const stop = new AbortController(), given = chatgpt.ask(ana, asks({ signal: stop.signal }))
  await started.promise
  stop.abort()
  await assert.rejects(given, { name: "AbortError" })
  go.resolve()
  await chatgpt.ask(ana, asks())
  assert.deepEqual(ai.renewals, ["refresh-secret-1"])
  assert.equal(ai.asks().at(-1)!.token, "access-secret-2")
})

test("a sign-in that ended says so, and one that can't be renewed now is kept", async (t) => {
  let status = 503
  const { chatgpt, ana, signIn, expire } = setup(t)
  openai(t, { token: (b, n) => b.get("grant_type") === "refresh_token" ? json({ error: "invalid_grant", echo: b.get("refresh_token") }, status)
    : json({ access_token: `access-secret-${n}`, refresh_token: "refresh-secret", id_token: "id-secret", expires_in: 3600, scope: "chatgpt.tokens.use.direct" }) })
  await signIn()
  expire()
  await assert.rejects(chatgpt.ask(ana, asks()), (e: any) => e.reason === "refused" && e.passes && /503/.test(e.message)) // no model was asked
  assert.equal(chatgpt.signedIn(ana), true)
  status = 400
  await assert.rejects(chatgpt.ask(ana, asks()), because("sign-in-ended"))
  await signIn()
  await chatgpt.ask(ana, asks())
})

test("a full round trip with a tool", async (t) => {
  const { chatgpt, ana, signIn } = setup(t)
  const ai = openai(t, { model: (_, n) => says(n === 1 ? [thought, call("time", { city: "Oslo" })] : [words("It is noon in Oslo.")]) })
  await signIn()
  const tools = [{ name: "time", description: "The time in a city", input: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } }]
  const messages: Message[] = [{ from: "person", text: "What time is it in Oslo?" }]
  const first = await chatgpt.ask(ana, asks({ messages, tools }))
  assert.ok("calls" in first)
  assert.equal(first.calls.length, 1)
  const [c] = first.calls
  assert.deepEqual([c!.name, c!.input, c!.problem], ["time", { city: "Oslo" }, undefined])
  messages.push({ from: "model", kept: first.kept }, { from: "tool", call: c!.id, name: c!.name, text: "12:00" })
  const second = await chatgpt.ask(ana, asks({ messages, tools }))
  assert.ok("text" in second)
  assert.equal(second.text, "It is noon in Oslo.")
  assert.deepEqual(second.calls, [])

  const input = ai.asks()[1]!.body.input as any[]
  assert.equal(ai.asks()[0]!.body.tools[0].name, "time")
  assert.ok(input.some((i) => i.type === "function_call" && i.call_id === "call1"))
  assert.ok(input.some((i) => i.type === "function_call_output" && i.call_id === "call1" && JSON.stringify(i.output).includes("12:00")))
  assert.ok(input.some((i) => i.type === "reasoning" && i.encrypted_content === "sealed-thought"), "its reasoning goes back to it")
})

test("the check says whether the tool was used", async (t) => {
  const { chatgpt, ana, signIn } = setup(t)
  let uses = true
  openai(t, { model: (body) => {
    const given = body.input.find((i: any) => i.type === "function_call_output")
    return says([given ? words(uses ? [given.output].flat().map((o: any) => o.text ?? o).join("") : "banana") : call("word", {})])
  } })
  await signIn()
  const check = () => chatgpt.check(ana, model, AbortSignal.timeout(30_000))
  assert.equal(((await check()) as any).usedTool, true)
  uses = false
  assert.deepEqual(await check(), { text: "banana", usedTool: false })
})

test("the plan's limit is a wait, other errors are not", async (t) => {
  const { chatgpt, ana, signIn } = setup(t)
  let code = ""
  openai(t, { model: () => json({ error: { message: "Bad access-secret-1", code, type: code } }, 429) })
  await signIn()
  code = "subscription_sharing_usage_limit_exceeded"
  assert.deepEqual(await chatgpt.ask(ana, asks()), { wait: "plan-limit" })
  code = "subscription_sharing_usage_unavailable"
  assert.deepEqual(await chatgpt.ask(ana, asks()), { wait: "plan-unavailable" })
  code = "something_else"
  await assert.rejects(chatgpt.ask(ana, asks()), (e: any) => e.reason === "refused" && e.message === "ChatGPT answered with an error: Bad [token]")
  code = "model_not_found"
  await assert.rejects(chatgpt.ask(ana, asks()), (e: any) => e.reason === "unknown-model" && e.message.includes(`doesn't offer ${model}`))
  await assert.rejects(chatgpt.ask(ana, asks({ model: "gpt-none" })), because("unknown-model"))
})

test("an error is told in ChatGPT's words, wherever it puts them", async (t) => {
  const { chatgpt, ana, signIn } = setup(t)
  let body: object = {}
  openai(t, { model: () => json(body, 400) })
  await signIn()
  for (body of [{ message: "No." }, { detail: "No." }, { error: { message: "No." } }, { error: { detail: "No." } }, { error: { error: { message: "No." } } }])
    await assert.rejects(chatgpt.ask(ana, asks()), { message: "ChatGPT answered with an error: No." }, JSON.stringify(body))
  body = { detail: [{ loc: "input" }] } // no words, so all of it, once
  await assert.rejects(chatgpt.ask(ana, asks()), (e: any) => /^OpenAI API error \(400\).*"loc":"input"/.test(e.message))
})

test("the models are those the person's plan offers", async (t) => {
  const { chatgpt, ana, signIn } = setup(t), soon = () => AbortSignal.timeout(30_000), cache = { cache: { seconds: 1800, cost: 0.05 } }
  let models = json({ models: offered })
  const ai = openai(t, { models: () => models })
  await assert.rejects(chatgpt.models(ana, soon()), because("not-signed-in"))
  await signIn()
  assert.deepEqual(await chatgpt.models(ana, soon()), ["gpt-6.3-astra", "gpt-6.2-sol"].map((id) => ({ id, name: id.toUpperCase(), context: 272_000, sees: true, ...cache, efforts: ["low", "medium", "high", "xhigh", "max"] })))
  assert.equal(ai.sent.at(-1)!.token, "access-secret-1")
  models = json({ error: "access-secret-1" }, 503)
  await assert.rejects(chatgpt.models(ana, soon()), { message: "ChatGPT didn't say which models the plan offers (503). Try again later." })
  for (const other of ["not JSON", "null", "{}", `{"data":[]}`, `{"models":[null]}`]) {
    models = new Response(other)
    await assert.rejects(chatgpt.models(ana, soon()), { message: "ChatGPT didn't say which models the plan offers. Try again later." }, other)
  }
  models = json({ models: [{ slug: "gpt-6.2-sol", visibility: "list" }] })
  assert.deepEqual(await chatgpt.models(ana, soon()), [{ id: "gpt-6.2-sol", name: "gpt-6.2-sol", context: 272_000, sees: true, ...cache, efforts: ["low", "medium", "high", "xhigh", "max"] }])
})

test("a key in the server's environment is never used", async (t) => {
  const { chatgpt, ana } = setup(t), ai = openai(t), before = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = "sk-secret"
  try { await assert.rejects(chatgpt.ask(ana, asks()), because("not-signed-in")) } finally {
    if (before === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = before
  }
  assert.deepEqual(ai.sent, [])
})

test("signing out works when ChatGPT can't be told, and sends the token nowhere else", async (t) => {
  for (const change of [{ revoke: () => json({}, 500) }, { endpoint: "https://example.com/revoke" }]) {
    const { chatgpt, ana, signIn, saved } = setup(t), ai = openai(t, change)
    await signIn()
    assert.deepEqual(await chatgpt.signOut(ana), { revoked: false })
    assert.deepEqual(saved(ana), [])
    assert.ok(ai.sent.every((s) => new URL(s.url).hostname === "auth.openai.com"))
    t.mock.restoreAll()
  }
})

test("no token is in a file, the logs or an error", async (t) => {
  const seen: string[] = []
  for (const kind of ["log", "error", "warn", "info", "debug"] as const) t.mock.method(console, kind, (...x: unknown[]) => { seen.push(inspect(x)) })
  const { dir, chatgpt, ana, signIn, expire } = setup(t)
  let broken = false
  openai(t, {
    token: (b, n) => broken ? json({ echo: [...b.values()] }, 400)
      : json({ access_token: `access-secret-${n}`, refresh_token: `refresh-secret-${n}`, id_token: "id-secret", expires_in: 3600, scope: "chatgpt.tokens.use.direct" }),
    model: () => json({ error: { message: "Bad access-secret-1" } }, 401),
  })
  const failed = async (p: Promise<unknown>) => seen.push(inspect(await p.then(() => assert.fail("worked"), (e) => e), { depth: 9 }))
  await signIn()
  await failed(chatgpt.ask(ana, asks()))
  broken = true
  expire()
  await failed(chatgpt.ask(ana, asks()))
  const s = await chatgpt.startSignIn(ana)
  await failed(s.finish(agreed(s.url)))
  assert.equal(seen.length, 3)
  assert.deepEqual(seen.filter((x) => x.includes("secret-") || x.includes("code-secret")), [])
  const files = fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile())
  assert.ok(files.some((f) => f.endsWith("space.db")))
  for (const f of files) for (const word of ["access-secret", "refresh-secret", "id-secret", "code-secret"]) assert.ok(!fs.readFileSync(f).includes(word), `${word} in ${f}`)
})

test("a sign-in copied into another person's space doesn't work there", async (t) => {
  const { chatgpt, server, ana, signIn, saved } = setup(t), ai = openai(t)
  await signIn()
  const id = server.addPerson("Olga", "member"), olga = server.access(id, server.personalSpace(id))
  chatgpt.allowOthers(ana, true)
  server.space(olga).prepare("INSERT INTO sign_ins (provider, sealed) VALUES (?, ?)").run("openai", saved(ana)[0]!.sealed as string)
  await assert.rejects(chatgpt.ask(olga, asks()), because("not-signed-in"))
  assert.deepEqual(ai.asks(), [])
})

test("an answer arrives in pieces, with the provider's id and counts as soon as it says them", async (t) => {
  const { chatgpt, ana, signIn } = setup(t)
  openai(t, { model: () => streams(["Hel", "lo ", "Ana"]) })
  await signIn()
  const got: unknown[] = []
  const a = await chatgpt.ask(ana, asks({ write: (text) => got.push(text), heard: (h) => got.push(h) }))
  assert.ok("text" in a)
  assert.equal(a.text, "Hello Ana")
  assert.deepEqual(got, [{ id: "r1" }, "Hel", "lo ", "Ana", { id: "r1", tokens: { input: 30, cached: 20, output: 5 } }])
})

test("counts that never came are null, not zero", async (t) => {
  const { chatgpt, ana, signIn } = setup(t)
  openai(t, { model: () => says([words("Hello")], null as never) })
  await signIn()
  const heard: unknown[] = [], a = await chatgpt.ask(ana, asks({ heard: (h) => heard.push(h) }))
  assert.ok("text" in a)
  assert.deepEqual([a.text, a.tokens, heard], ["Hello", null, [{ id: "r1" }]])
  // Of the input alone, it isn't the final count.
  openai(t, { model: () => says([words("Hello")], { input_tokens: 30, output_tokens: 0, total_tokens: 30, input_tokens_details: { cached_tokens: 20 } }) })
  const half = await chatgpt.ask(ana, asks())
  assert.ok("text" in half)
  assert.equal(half.tokens, null)
  // The library says 0 cached tokens too when the provider said nothing of them.
  openai(t, { model: () => says([words("Hello")], { input_tokens: 30, output_tokens: 5, total_tokens: 35 } as never) })
  const most = await chatgpt.ask(ana, asks())
  assert.ok("text" in most)
  assert.deepEqual(most.tokens, { input: 30, output: 5, cached: null })
})

test("whatever goes wrong, the provider is asked exactly once", async (t) => {
  const ways: Record<string, [() => Response | Promise<Response>, string]> = {
    "a refused connection": [() => Promise.reject(new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) })), ""],
    "a 429": [() => new Response("{}", { status: 429, headers: { "content-type": "application/json", "retry-after": "0" } }), ""],
    "a 500": [() => json({ error: { message: "broken" } }, 500), ""],
    "a connection that closed before the answer": [() => Promise.reject(new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })), ""],
    "a connection that broke halfway": [() => streams(["Hel", "lo"], "error"), "Hello"],
    "a connection that ended halfway without an error": [() => streams(["Hel", "lo"], "quietly"), "Hello"],
  }
  let way!: () => Response | Promise<Response>
  const { chatgpt, ana, signIn } = setup(t), ai = openai(t, { model: () => way() })
  await signIn()
  for (const [name, [what, wrote]] of Object.entries(ways)) {
    way = what
    const before = ai.asks().length
    let text = ""
    await assert.rejects(chatgpt.ask(ana, asks({ write: (piece) => { text += piece } })), because(/refused|429/.test(name) ? "refused" : "failed", true), name) // a clear no costs nothing, and after the rest nobody knows. All of it can pass
    assert.equal(ai.asks().length - before, 1, name)
    assert.equal(text, wrote, name)
  }
})

test("a device that is signed out while its request waits gets no answer", { tags: ["account.end-session"] }, async (t) => {
  const { server, ana, signIn } = setup(t), waiting: ((r: Response) => void)[] = []
  openai(t, { models: () => new Promise((go) => waiting.push(go)) })
  await signIn()
  const people = openPeople(server), web = serve(server, { people })
  web.listen(0, "127.0.0.1")
  await once(web, "listening")
  t.after(() => { web.closeAllConnections(); web.close() })
  const phone = signedIn(server, ana.person), pc = signedIn(server, ana.person)
  const ask = async ({ secret }: typeof pc) => {
    const r = await fetch(`http://127.0.0.1:${(web.address() as AddressInfo).port}/v1/chatgpt/models`, { headers: { authorization: `Bearer ${secret}`, connection: "close" } })
    return [r.status, (await r.json() as { models?: unknown[] }).models?.length]
  }
  const asked = [ask(phone), ask(pc)]
  await until("both requests", () => waiting.length === 2)
  people.end(ana.person, phone.id)
  assert.deepEqual(await asked[0], [401, undefined])
  for (const go of waiting) go(json({ models: offered }))
  assert.deepEqual(await asked[1], [200, 2])
})
