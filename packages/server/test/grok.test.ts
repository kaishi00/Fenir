import assert from "node:assert/strict"
import { inspect } from "node:util"
import { test, type TestContext } from "node:test"
import type { AskRequest, Message, Reason } from "@fenir/engine"
import { provider } from "../../../e2e/provider.ts"
import { folder, until } from "../../runner/test/helpers.ts"
import { planAccounts } from "@fenir/protocol"
import { openPlan } from "../src/plans.ts"
import { openServer, type Access } from "../src/storage.ts"
import { app } from "./app.ts"
import { call, json, openai, says, thought, words } from "./openai.ts"

// What a Grok plan does differently from a ChatGPT plan. What they share is in chatgpt.test.ts.
const model = "grok-4.7"
const asks = (change: Partial<AskRequest> = {}): AskRequest =>
  ({ model, system: "Be brief.", messages: [{ from: "person", text: "Hi" }], tools: [], signal: AbortSignal.timeout(30_000), write() {}, heard() {}, ...change })
const because = (reason: Reason) => (e: any) => e.reason === reason
const soon = () => AbortSignal.timeout(30_000)
const given = (n: number) => json({ access_token: `grok-access-secret-${n}`, refresh_token: `grok-refresh-secret-${n}`, expires_in: 3600 })

function setup(t: TestContext, o: Parameters<typeof openPlan>[2] = {}) {
  const server = openServer(folder(t)), grok = openPlan("grok", server, o)
  t.after(() => { grok.close(); server.close() })
  const person = (name: string, role: "owner" | "member" | "guest") => { const id = server.addPerson(name, role); return server.access(id, server.personalSpace(id)) }
  const ana = person("Ana", "owner")
  return {
    server, grok, ana, ben: person("Ben", "member"), gia: person("Gia", "guest"),
    async signIn(a: Access = ana) { await (await grok.startSignIn(a)).done },
    saved: (a: Access) => server.space(a).prepare("SELECT provider, sealed FROM sign_ins").all(),
    expire() {
      const about = `sign-in/${ana.space}/xai`, now = JSON.parse(server.secrets.unseal(server.space(ana).prepare("SELECT sealed FROM sign_ins").get()!.sealed as string, about))
      server.space(ana).prepare("UPDATE sign_ins SET sealed = ?").run(server.secrets.seal(JSON.stringify({ ...now, expires: 1 }), about))
    },
  }
}

test("signing in on xAI's page with a code, asking, and signing out", { tags: ["grok.sign-in"] }, async (t) => {
  const { grok, ana, saved } = setup(t)
  let agreed = false
  const ai = openai(t, { xai: { token: (_, n) => (agreed ? given(n) : json({ error: "authorization_pending" }, 400)) } })
  await assert.rejects(grok.ask(ana, asks()), because("not-signed-in"))
  const s = await grok.startSignIn(ana)
  assert.deepEqual([s.url, s.code], ["https://accounts.x.ai/oauth2/device?user_code=CODE-1", "CODE-1"])
  await until("the first look", () => ai.sent.some((x) => x.url.endsWith("/token")))
  assert.deepEqual([grok.signedIn(ana), grok.nowSignIn(ana)], [false, { id: s.id, worked: false, problem: null }])
  agreed = true
  await s.done
  assert.deepEqual([grok.signedIn(ana), grok.nowSignIn(ana)], [true, { id: s.id, worked: true, problem: null }])

  const a = await grok.ask(ana, asks())
  assert.ok("text" in a)
  assert.deepEqual([a.text, a.tokens], ["Hello", { input: 30, output: 5, cached: 20 }])
  const asked = ai.asks()[0]!
  assert.deepEqual([asked.url, asked.body.store, asked.body.reasoning], ["https://api.x.ai/v1/responses", false, undefined]) // nobody chose an effort
  await grok.ask(ana, asks({ effort: "high" }))
  assert.equal(ai.asks()[1]!.body.reasoning.effort, "high")

  const { client_id } = ai.sent.find((x) => x.url.endsWith("/device/code"))!.body
  assert.deepEqual(await grok.signOut(ana), { revoked: true })
  assert.deepEqual(ai.sent.at(-1), { url: "https://auth.x.ai/oauth2/revoke", body: { token: ai.asks()[0]!.token!.replace("access", "refresh"), token_type_hint: "refresh_token", client_id } })
  assert.deepEqual(saved(ana), [])
})

test("everyone may use a plan of their own until the owner turns it off, and several can sign in at once", { tags: ["grok.sign-in"] }, async (t) => {
  const { grok, ana, ben, gia, signIn } = setup(t), token = (a: Access) => grok.ask(a, asks()).then(() => ai.asks().at(-1)!.token)
  const ai = openai(t)
  assert.deepEqual([ana, ben, gia].map((a) => grok.allowed(a)), [true, true, true])
  await Promise.all([signIn(ana), signIn(ben)])
  assert.notEqual(await token(ana), await token(ben))
  await assert.rejects(grok.ask(gia, asks()), because("not-signed-in"))

  const gias = await grok.startSignIn(gia), ended = assert.rejects(gias.done, /turned off/)
  assert.throws(() => grok.allowOthers(ben, false), /Only the owner/)
  grok.allowOthers(ana, false)
  await ended
  assert.match(grok.nowSignIn(gia)!.problem!, /The owner turned off Grok plans for others/)
  for (const a of [ben, gia]) {
    await assert.rejects(grok.ask(a, asks()), /turned off/)
    await assert.rejects(grok.startSignIn(a), /turned off/)
  }
  await token(ana)
  assert.deepEqual(await grok.signOut(ben), { revoked: true }) // that works either way
})

test("a sign-in that ends without working says why, and a new one ends the one before", async (t) => {
  const { grok, ana, saved } = setup(t)
  let error = "access_denied"
  openai(t, { xai: { token: () => json({ error, error_description: "device-secret" }, 400) } })
  for (const [said, why] of [["access_denied", /refused on Grok's page/], ["expired_token", /took too long/], ["server_error", /answered with an error \(400\)/]] as const) {
    error = said
    const s = await grok.startSignIn(ana)
    await assert.rejects(s.done, (e: any) => e.reason === "sign-in-failed" && why.test(e.message) && !e.message.includes("secret"))
    assert.match(grok.nowSignIn(ana)!.problem!, why)
  }
  error = "authorization_pending"
  const one = await grok.startSignIn(ana), gone = assert.rejects(one.done, /cancelled/), two = await grok.startSignIn(ana)
  await gone
  assert.deepEqual([grok.nowSignIn(ana), saved(ana)], [{ id: two.id, worked: false, problem: null }, []])
  two.cancel()
  await assert.rejects(two.done, /cancelled/)
})

test("xAI can't be asked for a code", async (t) => {
  const { grok, ana } = setup(t)
  openai(t, { xai: { code: () => json({ error: "slow" }, 503) } })
  await assert.rejects(grok.startSignIn(ana), { message: "Grok doesn't answer right now.", passes: true })
})

test("a connection that breaks or stands still doesn't end a sign-in while its code is good, and never holds it up for longer", { tags: ["grok.sign-in"] }, async (t) => {
  const { grok, ana } = setup(t, { withinMs: 1000 }), never = () => new Promise<Response>(() => {}) as any
  let codes = 0, asked = 0, lasts = 1800, broken: (() => any)[] = [() => json({}, 503)]
  openai(t, { xai: {
    code: () => (++codes % 2 ? never() : json({ device_code: "d", user_code: "CODE", verification_uri: "https://accounts.x.ai/oauth2/device", expires_in: lasts, interval: 1 })),
    token: (_, n) => broken[asked++]?.() ?? given(n),
  } })
  await assert.rejects(grok.startSignIn(ana), { passes: true })
  await (await grok.startSignIn(ana)).done
  assert.deepEqual([codes, asked, grok.signedIn(ana)], [2, 2, true])

  // The answer that got lost was the sign-in, and the code works only once.
  const pending = () => json({ error: "authorization_pending" }, 400), no = (error: string) => () => json({ error }, 400)
  for (const [answers, why] of [[[never, no("invalid_grant")], /may have worked there/], [[never, () => json({}, 403)], /may have worked there/], [[never, () => json({ access_token: "secret" })], /may have worked there/], [[() => json({ access_token: "secret" })], /may have worked there/], [[never, no("expired_token")], /may have worked there/], [[never, pending, no("expired_token")], /took too long/], [[never, no("access_denied")], /refused on Grok's page/]] as const) {
    asked = 0
    broken = [...answers]
    await assert.rejects(grok.startSignIn(ana))
    await assert.rejects((await grok.startSignIn(ana)).done, why)
  }
  asked = 0

  lasts = 1.3
  broken = Array(20).fill(never)
  await assert.rejects(grok.startSignIn(ana))
  const s = await grok.startSignIn(ana)
  await assert.rejects(s.done)
  // On a computer that is very busy, the code can end before xAI was asked about it at all.
  assert.match(grok.nowSignIn(ana)!.problem!, asked ? /may have worked there without Fenir hearing of it/ : /took too long/)
})

test("an ended token is renewed once, also when xAI gives no new one to renew with, and a sign-in that xAI ended says so", { tags: ["grok.sign-in"] }, async (t) => {
  const { grok, ana, signIn, expire } = setup(t)
  let status = 200
  const ai = openai(t, { xai: { token: (b, n) => (b.grant_type !== "refresh_token" ? given(n) : status === 200 ? json({ access_token: `grok-access-secret-${n}`, expires_in: 3600 }) : json({ error: "invalid_grant" }, status)) } })
  await signIn()
  expire()
  await Promise.all([grok.ask(ana, asks()), grok.ask(ana, asks())])
  assert.deepEqual([ai.renewals, ai.asks().map((s) => s.token)], [["grok-refresh-secret-1"], Array(2).fill("grok-access-secret-2")])
  expire()
  status = 503
  await assert.rejects(grok.ask(ana, asks()), (e: any) => e.reason === "refused" && e.passes && /503/.test(e.message))
  status = 400
  await assert.rejects(grok.ask(ana, asks()), because("sign-in-ended"))
})

test("the models are those that xAI lists and that can chat", async (t) => {
  const { grok, ana, signIn } = setup(t)
  openai(t)
  await signIn()
  assert.deepEqual(await grok.models(ana, soon()), [
    { id: "grok-4.7", name: "Grok 4.7", context: 500_000, sees: true, efforts: ["low", "medium", "high", "xhigh"] },
    { id: "grok-4.3", name: "Grok 4.3", context: 1_000_000, sees: true, efforts: ["off", "low", "medium", "high", "xhigh"] },
  ])
})

test("a used-up plan is a wait, and other errors are told in xAI's words without the token", async (t) => {
  const { grok, ana, signIn } = setup(t)
  let answer = () => json({ code: "personal-team-blocked:spending-limit", error: "You have run out of credits or need a Grok subscription." }, 402)
  openai(t, { xai: { model: () => answer() } })
  await signIn()
  assert.deepEqual(await grok.ask(ana, asks()), { wait: "grok-limit" })
  answer = () => json({ code: "forbidden", error: "No grok-access-secret-1" }, 403)
  await assert.rejects(grok.ask(ana, asks()), (e: any) => e.reason === "refused" && !e.passes && /403|No \[token\]/.test(e.message) && !inspect(e).includes("secret"))
})

test("a full round trip with a tool gives its reasoning back", async (t) => {
  const { grok, ana, signIn } = setup(t), ai = openai(t, { xai: { model: (body) => says(body.input.some((i: any) => i.type === "function_call_output") ? [words("Noon.")] : [thought, call("time", {})]) } })
  await signIn()
  const tools = [{ name: "time", description: "The time", input: { type: "object", properties: {} } }], messages: Message[] = [{ from: "person", text: "What time is it?" }]
  const first = await grok.ask(ana, asks({ messages, tools }))
  assert.ok("calls" in first)
  messages.push({ from: "model", kept: first.kept }, { from: "tool", call: first.calls[0]!.id, name: "time", text: "12:00" })
  const second = await grok.ask(ana, asks({ messages, tools }))
  assert.ok("text" in second)
  assert.equal(second.text, "Noon.")
  assert.ok((ai.asks()[1]!.body.input as any[]).some((i) => i.type === "reasoning" && i.encrypted_content === "sealed-thought"))
})

test("signing in through the app puts its models on the person's list, and a used-up plan is said in the chat", { tags: ["grok.sign-in"] }, async (t) => {
  let empty = false
  openai(t, { xai: { model: () => (empty ? json({ code: "personal-team-blocked:spending-limit", error: "You have run out of credits or need a Grok subscription." }, 402) : says([words("Hello")])) } })
  const a = await app(t), ana = a.person("Ana", "owner"), ben = a.person("Ben")
  const { id, code } = await a.ok(ben, "POST", "/v1/grok/sign-in")
  assert.match(code, /^CODE-/)
  assert.equal((await a.ok(ben, "GET", "/v1/grok/sign-in")).now.id, id)
  const grokOf = async (d: typeof ana) => (await a.ok(d, "GET", "/v1/models")).models.filter((m: any) => m.ref.account === planAccounts.grok).map((m: any) => m.accountName)
  await until("the list", async () => (await grokOf(ben)).length === 2)
  assert.deepEqual([await grokOf(ben), await grokOf(ana)], [["Grok plan", "Grok plan"], []])
  const chat = await a.chat(ben)
  await a.ok(ben, "PATCH", `/v1/chats/${chat}`, { model: { account: planAccounts.grok, model } })
  await a.send(ben, chat, "Hi")
  assert.equal((await a.answered(ben, chat)).text, "Hello")
  empty = true
  await a.send(ben, chat, "Again")
  assert.match((await a.answered(ben, chat)).problem!, /your Grok plan is used up/)
  await a.ok(ben, "DELETE", "/v1/grok")
  assert.deepEqual(await grokOf(ben), [])
})

test("an account that was called grok before there were Grok plans is another one, and nothing of a plan's chat ever goes there", { tags: ["grok.sign-in"] }, async (t) => {
  const ai = openai(t), p = await provider()
  t.after(() => p.close())
  p.models = [{ id: model }]
  const a = await app(t), ana = a.person("Ana", "owner"), ben = a.person("Ben")
  const refs = async (d: typeof ana) => [...new Set((await a.ok(d, "GET", "/v1/models")).models.map((m: any) => m.ref.account))].filter((x) => x === "grok" || x === planAccounts.grok)
  await a.ok(ben, "POST", "/v1/grok/sign-in")
  await until("the list", async () => (await refs(ben)).length === 1)
  const chat = await a.chat(ben)
  await a.ok(ben, "PATCH", `/v1/chats/${chat}`, { model: { account: planAccounts.grok, model } })
  await a.send(ben, chat, "Only for xAI")
  await a.answered(ben, chat)

  // The same model in an account with that name, shared with Ben later.
  await a.ok(ana, "POST", "/v1/accounts", { id: "grok", kind: "address", address: p.address })
  await a.ok(ana, "PUT", "/v1/accounts/grok/share", { on: true })
  await until("both", async () => (await refs(ben)).length === 2)
  const other = await a.chat(ben)
  await a.ok(ben, "PATCH", `/v1/chats/${other}`, { model: { account: "grok", model } })
  await a.send(ben, other, "Hi")
  assert.equal((await a.answered(ben, other)).state, "done")
  const before = p.asked.length
  assert.ok(before)

  await a.ok(ben, "DELETE", "/v1/grok")
  await a.send(ben, chat, "And this")
  assert.equal((await a.answered(ben, chat)).state, "failed")
  assert.deepEqual([p.asked.length, await refs(ben), ai.asks().length], [before, ["grok"], 1])
  // The one who has the other account can sign in to a plan too.
  await a.ok(ana, "POST", "/v1/grok/sign-in")
  await until("both for Ana", async () => (await refs(ana)).length === 2)
  assert.equal((await a.call(ana, "POST", "/v1/accounts", { id: planAccounts.grok, kind: "address", address: p.address })).status, 409)
})
