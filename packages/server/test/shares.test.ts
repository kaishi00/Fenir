import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import { parseAccounts, parseChat, parseModels, parseSpent, parseUses, type Limit } from "@fenir/protocol"
import { provider } from "../../../e2e/provider.ts"
import { until } from "../../runner/test/helpers.ts"
import { openShares } from "../src/shares.ts"
import { app, follow, type App, type Device } from "./app.ts"

const day = 86_400_000, gone = "This model isn't there any more. Choose another one.", unusable = "This shared model can't be used right now. Choose another one, or try again later."
const long = `slow ${"on and on ".repeat(60)}`

/** Ana's address, shared with everyone. Ben and Gia each have a chat that uses it. */
async function house(t: TestContext, limits: (ben: Device) => Limit[] = () => []) {
  const clock = { now: Date.UTC(2026, 0, 5, 9) }, p = await provider()
  t.after(() => p.close())
  const a = await app(t, { lookAgainMs: 0, now: () => clock.now }), ana = a.person("Ana", "owner"), ben = a.person("Ben"), gia = a.person("Gia", "guest")
  const id = randomUUID(), at = `/v1/accounts/${id}`
  await a.ok(ana, "POST", "/v1/accounts", { id, kind: "address", name: "Family", address: p.address, key: "sk-secret-0123456789-abcd" })
  await a.ok(ana, "PUT", `${at}/share`, { on: true, limits: limits(ben) })
  return { clock, p, a, ana, ben, gia, id, at, chats: { ana: await chat(a, ana, id), ben: await chat(a, ben, id), gia: await chat(a, gia, id) } }
}
async function chat(a: App, d: Device, account: string): Promise<string> {
  const id = await a.chat(d)
  await a.ok(d, "PATCH", `/v1/chats/${id}`, { model: { account, model: "small" } })
  return id
}
const said = async (a: App, d: Device, c: string, text: string) => { await a.send(d, c, text); return a.troubled(d, c) }
const shown = async (a: App, d: Device) => { const m = parseModels(await a.ok(d, "GET", "/v1/models")); return { ...m, models: m.models.filter((x) => x.ref.account !== "stand-in") } }

describe("a shared model", { tags: ["models.shared"] }, () => {
  test("is there for everyone in the house, and shows nothing of the account but its name and whose it is", async (t) => {
    const { p, a, ana, ben, gia, id, at, chats } = await house(t)
    for (const [d, c] of [[ben, chats.ben], [gia, chats.gia]] as const) {
      const { models } = await shown(a, d)
      assert.deepEqual(models[0], { ref: { account: id, model: "small" }, name: "Small", accountName: "Family", from: "Ana", context: 32_000, efforts: ["off", "minimal", "low", "medium", "high", "xhigh", "max"], guessed: true, effort: null, fast: null, tools: true, sees: null })
      assert.equal((await said(a, d, c, "say Hello")).text, "Hello")
      assert.deepEqual(parseAccounts(await a.ok(d, "GET", "/v1/accounts")), [])
      for (const [method, where, body] of [["PUT", at, { name: "Mine" }], ["DELETE", at], ["PUT", `${at}/share`, { on: false }], ["GET", `${at}/uses`]] as const) assert.equal((await a.call(d, method, where, body)).status, 404)
    }
    assert.equal((await shown(a, ana)).models[0]!.from, null)
    assert.equal(p.asked.length, 2)
    assert.deepEqual(parseAccounts(await a.ok(ana, "GET", "/v1/accounts"))[0]!.share, { limits: [], fast: false, kept: 20 })
  })

  test("a message that is too long for it says so, as with a model of their own", async (t) => {
    const { p, a, ben, chats } = await house(t) // it takes 32,000 tokens
    await said(a, ben, chats.ben, "say Hello")
    const no = await a.call(ben, "POST", `/v1/chats/${chats.ben}/messages`, { id: randomUUID(), text: "on and on ".repeat(12_000) })
    assert.deepEqual([no.status, no.body.error], [409, "This message is too long for Small. Make it shorter, or choose a model with more room."])
    assert.equal(p.asked.length, 1)
  })

  test("others can't ask for a model that isn't on the owner's list, and never see an address in place of a name", async (t) => {
    const { p, a, ana, ben, at, chats, id } = await house(t)
    await a.ok(ben, "PATCH", `/v1/chats/${chats.ben}`, { model: { account: id, model: "expensive" } })
    assert.equal((await said(a, ben, chats.ben, "say Hi")).problem, gone)
    assert.equal(p.asked.length, 0)
    assert.deepEqual(parseUses(await a.ok(ana, "GET", `${at}/uses`)), [])
    await a.ok(ana, "PUT", at, { name: "" })
    const host = new URL(p.address).host
    assert.equal((await shown(a, ana)).models[0]!.accountName, host)
    const his = await a.ok(ben, "GET", "/v1/models")
    assert.equal(parseModels(his).models.find((m) => m.from)!.accountName, "Ana's model")
    assert.ok(!JSON.stringify(his).includes(host))
  })

  test("a changed limit leaves what is known to be wrong with the account", async (t) => {
    const { p, a, ana, at } = await house(t)
    await p.close()
    await until("the problem", async () => (await shown(a, ana)).problems[0])
    await a.ok(ana, "PUT", `${at}/share`, { on: true, limits: [] })
    assert.match((await shown(a, ana)).problems[0]!.why, /can't be reached/)
  })

  test("only the owner shares, and only what can be shared", async (t) => {
    const { a, ana, ben, at } = await house(t), p = await provider()
    t.after(() => p.close())
    // A member's own key stays theirs. Nobody has set a stand-in for the providers here, so it waits.
    const db = a.server.space(a.server.access(ben.person, ben.space)), his = randomUUID()
    db.prepare("INSERT INTO accounts (id, kind, provider, name, created) VALUES (?, 'key', 'openai', 'His', 0)").run(his)
    assert.deepEqual(await a.call(ben, "PUT", `/v1/accounts/${his}/share`, { on: true }), { status: 409, body: { error: "Only the owner can share a model." } })
    assert.equal((await a.call(ana, "PUT", "/v1/accounts/chatgpt/share", { on: true })).status, 404)
    for (const [body, status] of [
      [{}, 400], [{ on: "yes" }, 400], [{ on: true, limits: [{ person: ben.person, tokens: 1.5, days: 1 }] }, 400], [{ on: true, limits: [{ person: ben.person, tokens: 0, days: 1 }] }, 409],
      [{ on: true, limits: [{ person: ben.person, tokens: 5, days: 0 }] }, 409], [{ on: true, limits: [{ person: ana.person, tokens: 5, days: 1 }] }, 409], [{ on: true, limits: [{ person: randomUUID(), tokens: 5, days: 1 }] }, 409],
      [{ on: false, limits: [] }, 409], [{ on: false, fast: true }, 409], [{ on: true, fast: "yes" }, 400], [{ on: false, kept: 0 }, 409], [{ kept: 100 }, 409], [{ kept: "none" }, 400], [{ on: true, limits: [1, 2].map((days) => ({ person: ben.person, tokens: 5, days })) }, 409],
    ] as const) assert.equal((await a.call(ana, "PUT", `${at}/share`, body)).status, status, JSON.stringify(body))
  })

  test("a limit lets the request that crosses it finish, refuses the next one with when it opens, and opens then", async (t) => {
    // Each answer here is 20 tokens in and 2 out.
    const { clock, p, a, ben, gia, ana, at, chats } = await house(t, (ben) => [{ person: ben.person, tokens: 30, days: 7 }])
    assert.equal((await said(a, ben, chats.ben, "say Hello")).state, "done")
    clock.now += day
    assert.equal((await said(a, ben, chats.ben, "say Again")).state, "done")
    clock.now += 60_000
    const no = await said(a, ben, chats.ben, "say More")
    assert.deepEqual([no.state, no.problem, no.count], ["failed", "You have reached the limit that Ana set for you on this model. It opens again in about 6 days.", undefined])
    assert.equal(p.asked.length, 2)
    // It is his alone.
    assert.equal((await said(a, gia, chats.gia, "say Hello")).state, "done")
    clock.now += 6 * day - 120_000
    assert.match((await said(a, ben, chats.ben, "say More")).problem!, /in about 1 minute\.$/)
    clock.now += 60_000
    assert.equal((await said(a, ben, chats.ben, "say More")).state, "done")
    // A changed limit counts from the next request on, without its own history lost.
    assert.match((await said(a, ben, chats.ben, "say More")).problem!, /limit/)
    await a.ok(ana, "PUT", `${at}/share`, { on: true, limits: [] })
    assert.equal((await said(a, ben, chats.ben, "say More")).state, "done")
  })

  test("a task at the limit waits until it opens, and isn't lost", { tags: ["task.wait"] }, async (t) => {
    const { clock, p, a, ben, chats, id } = await house(t, (ben) => [{ person: ben.person, tokens: 20, days: 1 }])
    await said(a, ben, chats.ben, "say Hello")
    const { chat } = await a.ok(ben, "POST", "/v1/tasks", { id: randomUUID(), from: chats.ben, goal: "say Done", model: { account: id, model: "small" } }), task = async () => parseChat((await a.ok(ben, "GET", `/v1/chats/${chat.id}`)).chat).task!
    await until("it to wait", async () => (await task()).state === "waiting")
    assert.deepEqual([(await task()).why, (await task()).until], ["model", clock.now + day])
    assert.equal(p.asked.length, 1)
    clock.now += day + 1000
    await a.stop(); await a.start()
    await until("it to ask", () => p.asked.length > 1)
  })

  test("the owner decides how much of a limit is kept from what Fenir does by itself, and nothing of it can be", async (t) => {
    const { a, ana, ben, at } = await house(t, (ben) => [{ person: ben.person, tokens: 100, days: 1 }]), shares = openShares(a.server)
    const [his] = shares.others(a.server.access(ben.person, ben.space))
    // By itself it would come to this much. Nothing is counted for a request that is taken back.
    const goes = (tokens: number, beside: boolean, work = "summary one") => { const id = randomUUID(); try { shares.begin(his!, ben.person, id, tokens, beside ? work : undefined).done(); shares.counted(id, undefined); return true } catch (e) { assert.match((e as Error).message, /kept for chats and tasks/); return false } }
    assert.deepEqual([goes(80, true), goes(81, true), goes(81, false)], [true, false, true])
    await a.ok(ana, "PUT", `${at}/share`, { kept: 50 })
    assert.deepEqual([goes(50, true), goes(51, true)], [true, false])
    await a.ok(ana, "PUT", `${at}/share`, { kept: 30, limits: [{ person: ben.person, tokens: 5130, days: 1 }] })
    a.server.db.prepare("DELETE FROM uses").run()
    assert.ok(!goes(3592, true) && goes(3591, true), "what fits exactly goes")
    shares.begin(his!, ben.person, randomUUID(), 1000).done()
    assert.ok(!goes(3591, true), "until something else was used")
    a.server.db.prepare("DELETE FROM uses").run()
    const stuck = async () => parseAccounts(await a.ok(ana, "GET", "/v1/accounts"))[0]!.share!.stuck
    assert.equal(await stuck(), undefined, "what only has to wait isn't stuck")
    assert.ok(!goes(3600, true))
    assert.deepEqual(await stuck(), [{ person: ben.person, needs: 3600 }], "the owner sees what never fits")
    await a.ok(ana, "PUT", `${at}/share`, { limits: [{ person: ben.person, tokens: 5200, days: 1 }] })
    assert.equal(await stuck(), undefined, "a higher limit has room for it")
    await a.ok(ana, "PUT", `${at}/share`, { kept: 99 })
    assert.deepEqual(await stuck(), [{ person: ben.person, needs: 3600 }], "and too much kept doesn't")
    a.server.db.prepare("DELETE FROM uses").run()
    assert.ok(goes(52, true, "notice another"))
    assert.deepEqual(await stuck(), [{ person: ben.person, needs: 3600 }], "other work that goes doesn't hide it")
    assert.ok(goes(52, true))
    assert.equal(await stuck(), undefined, "it went")
    assert.ok(!goes(3600, true))
    a.server.db.prepare("UPDATE stuck SET at = 0").run()
    assert.equal(await stuck(), undefined, "it isn't tried any more")
    await a.ok(ana, "PUT", `${at}/share`, { kept: 0, limits: [{ person: ben.person, tokens: 100, days: 1 }] })
    assert.deepEqual([goes(100, true), goes(101, true)], [true, true])
    assert.deepEqual(parseAccounts(await a.ok(ana, "GET", "/v1/accounts"))[0]!.share, { limits: [{ person: ben.person, tokens: 100, days: 1 }], fast: false, kept: 0 })
  })

  test("two requests at the limit at once: only those that were running already go over it", async (t) => {
    const { p, a, ben, gia, chats, id } = await house(t, (ben) => [{ person: ben.person, tokens: 25, days: 1 }]), more = [chats.ben, await chat(a, ben, id), await chat(a, ben, id), await chat(a, ben, id)]
    // What runs counts with our estimate, so not all of them get through.
    await Promise.all(more.map((c) => a.send(ben, c, "slow This goes on for a little while")))
    const all = await Promise.all(more.map((c) => a.answered(ben, c))), done = all.filter((m) => m.state === "done").length
    assert.equal(p.asked.length, done)
    assert.ok(done >= 1 && done < more.length, `${done} got through`)
    for (const m of all) if (m.state !== "done") assert.match(m.problem!, /limit/)
    const before = p.asked.length
    await Promise.all(more.map((c) => a.send(ben, c, "say Again")))
    for (const c of more) assert.match((await a.answered(ben, c)).problem!, /limit/)
    assert.equal(p.asked.length, before)
    assert.equal((await said(a, gia, chats.gia, "say Hello")).state, "done")
  })

  test("turning it off refuses new requests at once and ends the running ones, only for others", { tags: ["settings.live"] }, async (t) => {
    const { p, a, ana, ben, gia, at, chats } = await house(t), his = follow(a.base, ben)
    await his.has("start")
    for (const [d, c] of [[ana, chats.ana], [ben, chats.ben], [gia, chats.gia]] as const) await a.send(d, c, long)
    await until("all three", () => p.writing === 3)
    await until("their first words", async () => (await a.messages(ben, chats.ben)).at(-1)!.text && (await a.messages(gia, chats.gia)).at(-1)!.text)
    assert.equal((await a.ok(ana, "PUT", `${at}/share`, { on: false })).account.share, null)
    for (const [d, c] of [[ben, chats.ben], [gia, chats.gia]] as const) {
      const cut = await a.answered(d, c)
      assert.deepEqual([cut.state, cut.problem, cut.count?.kind], ["interrupted", "This model stopped being shared while this was being written.", "estimated"])
      assert.deepEqual([(await shown(a, d)).models, (await said(a, d, c, "say Hi")).problem], [[], gone])
    }
    await until("the provider to notice", () => p.writing === 1)
    assert.equal((await a.answered(ana, chats.ana)).state, "done")
    assert.equal(p.asked.length, 3)
    await until("the news", () => his.got.some((u) => u.kind === "changed" && u.what === "models"))
    // On again, with what was used and the limits still there.
    await a.ok(ana, "PUT", `${at}/share`, { on: true })
    assert.equal((await said(a, ben, chats.ben, "say Back")).text, "Back")
    assert.equal(parseUses(await a.ok(ana, "GET", `${at}/uses`)).length, 2)
  })

  test("someone else's account that doesn't work never says why, and the owner sees it", async (t) => {
    const { p, a, ana, ben, chats, id } = await house(t)
    for (const how of ["fail", "refuse", "busy"]) assert.deepEqual([(await said(a, ben, chats.ben, how)).problem, how], [unusable, how])
    assert.match((await said(a, ana, chats.ana, "refuse")).problem!, /^Family answered with an error \(401\)/)
    await p.close()
    await until("the problem", async () => (await shown(a, ana)).problems[0])
    assert.deepEqual((await shown(a, ben)).problems, [{ account: id, why: unusable }])
    assert.match((await shown(a, ana)).problems[0]!.why, /Family can't be reached/)
    assert.equal((await said(a, ben, chats.ben, "say Hi")).problem, unusable)
  })

  test("the owner sees how much by person and day, counted, estimated and unknown apart, and what was refused isn't in it", async (t) => {
    const { clock, a, ana, ben, gia, at, chats } = await house(t), uses = async (query = "?zone=UTC") => parseUses(await a.ok(ana, "GET", `${at}/uses${query}`))
    await said(a, ben, chats.ben, "say Hello")
    await said(a, ben, chats.ben, "end early This breaks off")
    await said(a, ben, chats.ben, "fail")
    await said(a, ben, chats.ben, "busy")
    await said(a, ana, chats.ana, "say Mine")
    clock.now += day
    await said(a, ben, chats.ben, "say Hello")
    await said(a, gia, chats.gia, "say Hello")
    const all = await uses(), [first] = all
    assert.deepEqual(all.map((u) => [u.name, u.day, u.totals.unknown.requests]), [["Ben", "2026-01-05", 1], ["Ben", "2026-01-06", 0], ["Gia", "2026-01-06", 0]])
    assert.deepEqual(first!.totals.final, { input: 20, output: 2, cached: 5 })
    assert.ok(first!.totals.estimated.output > 0 && first!.totals.unknown.input > 0)
    assert.deepEqual((await uses(`?zone=UTC&since=${clock.now}`)).length, 2)
    assert.equal(parseSpent(await a.ok(ben, "GET", "/v1/tokens")).length, 2, "his own, in the last 30 days by the server's clock")
    // 9:00 in London is late in the evening in Auckland and the night before in Honolulu.
    assert.equal((await uses("?zone=Pacific/Honolulu"))[0]!.day, "2026-01-04")
    for (const bad of ["?zone=Nowhere", "?since=x", "?since=-1"]) assert.equal((await a.call(ana, "GET", `${at}/uses${bad}`)).status, 400, bad)
    // Removing the account takes it all away.
    await a.ok(ana, "DELETE", at)
    assert.equal((await a.call(ana, "GET", `${at}/uses`)).status, 404)
    for (const table of ["shares", "limits", "uses"]) assert.equal(a.server.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n, 0, table)
  })

  test("a count that OpenRouter gives later corrects what the person used, with the owner's key", async (t) => {
    const clock = { now: Date.now() }, p = await provider({ key: "sk-or-secret-0123456789" }), id = randomUUID(), at = `/v1/accounts/${id}`, model = "z-ai/glm-5v-turbo"
    t.after(() => p.close())
    p.models = [{ id: model, name: "GLM" }]
    const a = await app(t, { providers: p.providers, lookAgainMs: 0, lookUpEveryMs: 10, now: () => clock.now }), ana = a.person("Ana", "owner"), ben = a.person("Ben")
    await a.ok(ana, "POST", "/v1/accounts", { id, kind: "key", provider: "openrouter", key: p.key })
    await a.ok(ana, "PUT", `${at}/share`, { on: true })
    await until("the list", async () => (await shown(a, ben)).models.length)
    const c = await a.chat(ben)
    await a.ok(ben, "PATCH", `/v1/chats/${c}`, { model: { account: id, model } })
    assert.equal((await said(a, ben, c, "end early This breaks off")).count!.kind, "estimated")
    const used = async () => parseUses(await a.ok(ana, "GET", `${at}/uses`))[0]!.totals
    assert.deepEqual((await used()).final, { input: 0, output: 0, cached: null })
    clock.now += 61_000
    await until("the count", async () => (await used()).final.input > 0)
    assert.deepEqual(await used(), { final: { input: 20, output: 7, cached: 5 }, estimated: { input: 0, output: 0, cached: null }, unknown: { requests: 0, input: 0 } })
    assert.equal((await a.answered(ben, c)).count!.kind, "final")
    assert.equal(p.asked.length, 1)
  })

  test("a use is saved before its request is sent, and stays over a stop of the server", async (t) => {
    const { p, a, ana, ben, at, chats } = await house(t)
    await a.send(ben, chats.ben, "hang")
    await until("the request", () => p.asked.length === 1)
    const waiting = parseUses(await a.ok(ana, "GET", `${at}/uses`))
    assert.deepEqual([waiting.length, waiting[0]!.totals.unknown.requests, waiting[0]!.totals.unknown.input > 0], [1, 1, true])
    a.db(ben).prepare("UPDATE messages SET began = NULL WHERE state = 'writing'").run() // as one of an older Fenir, which doesn't go on by itself
    await a.stop()
    await a.start()
    await a.answered(ben, chats.ben)
    assert.deepEqual(parseUses(await a.ok(ana, "GET", `${at}/uses`)), waiting)
    assert.equal(p.asked.length, 1)
  })

  test("an account of one's own with the same ID goes first", async (t) => {
    const { p, a, ben, id, chats } = await house(t), db = a.server.space(a.server.access(ben.person, ben.space))
    db.prepare("INSERT INTO accounts (id, kind, provider, name, address, created, typed) VALUES (?, 'address', 'openai', 'His', 'http://127.0.0.1:9', 0, 1)").run(id)
    db.prepare("INSERT INTO lists (account, models) VALUES (?, ?)").run(id, JSON.stringify([{ id: "small", name: "small" }]))
    assert.deepEqual((await shown(a, ben)).models.map((m) => [m.accountName, m.from]), [["His", null]])
    assert.match((await said(a, ben, chats.ben, "say Hi")).problem!, /His /)
    assert.equal(p.asked.length, 0)
  })
})
