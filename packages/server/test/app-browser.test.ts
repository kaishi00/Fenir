// A bot's browser in Fenir's app: who is asked, for whom, and when it moves there. The pages themselves are tested with the app.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { test, type TestContext } from "node:test"
import { openAsks, type Doing } from "../../runner/src/asks.ts"
import { folder, until } from "../../runner/test/helpers.ts"
import { openReaches } from "../src/browser-reach.ts"
import { openBrowser, type Done } from "../src/browser.ts"
import { openChats } from "../src/chats.ts"
import { Refused } from "../src/commands.ts"
import { openPeople } from "../src/people.ts"
import { serve } from "../src/routes.ts"
import { openAppAsks, OutcomeUnknown } from "../src/runner-asks.ts"
import { openServer } from "../src/storage.ts"
import { usualPortion } from "@fenir/protocol"

const password = "a password of Ana's", page = { number: 1, text: "Page 1" }

async function home(t: TestContext, aliveMs = 100) {
  const server = openServer(folder(t)), people = openPeople(server), appAsks = openAppAsks(server, people, { aliveMs }), web = serve(server, { people, appAsks }), owner = await people.setUp(people.setUpCode()!, "Ana", password, "The start")
  web.listen(0, "127.0.0.1")
  await once(web, "listening")
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
  const call = async (as: string | undefined, method: string, at: string, body?: unknown) => { const r = await fetch(base + at, { method, headers: as ? { authorization: `Bearer ${as}` } : {}, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: r.status, body: await r.json().catch(() => undefined) as any } }
  const closing: (() => Promise<void>)[] = []
  t.after(async () => { for (const c of closing) await c(); const gone = once(web, "close"); web.close(); web.closeAllConnections(); await gone; server.close() })
  /** An app that is signed in with this, and what it was asked. */
  async function app(secret: string, answer: Doing = async (_space, what) => (what as any).do === "kept" ? [] : (what as any).do === "act" ? { done: "yes", page } : null) {
    const asked: any[] = [], asks = openAsks({ address: base, secret, at: "/v1/app", can: { browser: async (space, what, how) => { asked.push({ space, ...(what as object) }); return answer(space, what, how) } } })
    closing.push(() => asks.close())
    return { asked, acts: () => asked.filter((x) => x.do === "act").length, close: asks.close }
  }
  async function signIn(name: string, device: string) { return (await people.signIn(name, name === "Ana" ? password : `${name}'s long password`, device)).secret }
  async function join(name: string) {
    const { code } = people.invite((await call(owner.secret, "GET", "/v1/me")).body.person, name, "member")
    return (await people.join(code, `${name}'s long password`, "The start")).secret
  }
  // Fenir's own computer, which notes what it is asked.
  const chats = openChats(server), clock = { now: Date.now(), system: "linux" }, own: any[] = []
  const runnerAsks = { connected: () => true, ask: async (_a: unknown, _r: string, _to: string, what: any, _how?: any): Promise<any> => { own.push(what); return what.do === "kept" ? [] : what.do === "act" ? { done: "yes", page } : null } }
  const far = openReaches(server, { saved: () => ({ home: "closed", administer: false }), port: () => undefined, doors: () => ["fenir.example.com"] })
  const browser = openBrowser(chats, { ready: () => "own", runnerOf: () => undefined, preparing: () => undefined, platform: () => clock.system, portion: () => usualPortion }, runnerAsks, () => [], far, appAsks, () => clock.now)
  async function of(secret: string) {
    const me = (await call(secret, "GET", "/v1/me")).body, a = server.access(me.person, me.space), bot = chats.makeBot(a, randomUUID(), { name: "Nova" }).id
    return { secret, me, a, bot, chat: chats.make(a, randomUUID(), bot).id, here: async (as = secret) => (await call(as, "PUT", `/v1/bots/${bot}/browser/here`)) }
  }
  return { server, people, base, call, app, signIn, join, chats, browser, clock, own, appAsks, runnerAsks, far, ana: await of(owner.secret), of }
}
const read = { do: "read" } as const
const acts = (all: any[]) => all.filter((x) => x.do === "act").length

test("a bot's browser comes to the app that asks for it, and is back on Fenir's own computer when the app is gone", { tags: ["browser.app"] }, async (t) => {
  const h = await home(t), { ana } = h, app = await h.app(ana.secret)
  await until("the app", () => h.appAsks.connected(ana.me.session))
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([acts(h.own), app.acts()], [1, 0], "an app that is only there changes nothing")
  // It may only be thinking about its next step.
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), false)
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([acts(h.own), app.acts()], [2, 0])
  h.clock.now += 61_000
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  assert.equal(h.own.at(-1).do, "rest", "there is never more than one")
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([acts(h.own), app.acts()], [2, 1])
  assert.deepEqual(app.asked.at(-1).doors, ["fenir.example.com"], "it opens Fenir to no bot either")
  await app.close()
  await until("it is gone", () => !h.appAsks.connected(ana.me.session))
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([acts(h.own), app.acts()], [3, 1])
})

test("whoever watches a browser sees it where it is now once it moved, and no old picture", { tags: ["browser.app"] }, async (t) => {
  const picture = { width: 1280, height: 800, address: "", tab: 1, tabs: 1, turn: "bot" }, until1 = (signal?: AbortSignal) => new Promise((_, no) => signal?.addEventListener("abort", () => no(new Error("over")), { once: true }))
  const h = await home(t), { ana } = h, ask = h.runnerAsks.ask, seen: string[] = [], sizes: string[] = [], size = { width: 900, height: 1100, sharp: 1.5 }
  await h.app(ana.secret, async (_s, what, { part, signal }) => { if ((what as any).do === "size") sizes.push(JSON.stringify((what as any).size)); if ((what as any).do === "watch") { await part({ ...picture, title: "In the app" }); return until1(signal) } return (what as any).do === "kept" ? [] : null })
  await until("the app", () => h.appAsks.connected(ana.me.session))
  h.runnerAsks.ask = async (...x) => { if (x[3].do !== "watch") return ask(...x); await x[4].part({ ...picture, title: "On Fenir's computer" }); return until1(x[4].signal) }
  const over = new AbortController(), watching = h.browser.watch(ana.a, ana.chat, (p) => { seen.push(p.title) }, over.signal)
  watching.catch(() => {})
  await until("the first", () => seen.length)
  await h.browser.size(ana.a, ana.chat, size)
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  await until("the one in the app", () => seen.length > 1)
  assert.deepEqual(seen, ["On Fenir's computer", "In the app"])
  await until("how large it is shown", () => sizes.length)
  assert.deepEqual(sizes, [JSON.stringify(size)])
  over.abort()
  await assert.rejects(watching)
})

test("what the person took stays theirs when the browser moves, so a bot that waits for them doesn't go on", { tags: ["browser.app", "browser.takeover"] }, async (t) => {
  const h = await home(t), { ana } = h, db = h.chats.open(ana.a), seen: string[] = []
  /** A place, and who has the browser there. */
  const place = (name: string) => {
    let turn = "bot"
    return async (what: any, how: any) => {
      if (what.do === "kept") return []
      if (what.do === "takeOver") turn = "person"
      if (what.do === "turn") return turn
      if (what.do === "act") return { done: "no", waits: true, page }
      if (what.do !== "watch") return null
      await how.part({ width: 1280, height: 800, address: "", title: "", tab: 1, tabs: 1, turn })
      seen.push(`${name} ${turn}`)
      return new Promise((_, no) => how.signal?.addEventListener("abort", () => no(new Error("over")), { once: true }))
    }
  }
  const inApp = place("app"), here = place("here"), app = await h.app(ana.secret, async (_s, what, how) => inApp(what, how))
  h.runnerAsks.ask = async (_a, _r, _to, what, how) => here(what, how)
  await until("the app", () => h.appAsks.connected(ana.me.session))
  await h.browser.takeOver(ana.a, ana.chat)
  assert.equal((await h.browser.act(ana.a, ana.chat, read)).waits, true)
  db.prepare("UPDATE chats SET waits = 1 WHERE id = ?").run(ana.chat) // as its tool notes it
  const over = new AbortController(), watching = h.browser.watch(ana.a, ana.chat, () => {}, over.signal).catch(() => {})
  await until("the first", () => seen.length === 1)
  h.clock.now += 61_000
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  assert.equal(await inApp({ do: "turn" }, {}), "person", "also for the app itself, which shows it without asking here")
  await until("the one in the app", () => seen.length === 2)
  over.abort()
  await watching
  // And back, when the app is gone. Nobody gave it back there either.
  const again = place("here again")
  h.runnerAsks.ask = async (_a, _r, _to, what, how) => again(what, how)
  await app.close()
  await until("it is gone", () => !h.appAsks.connected(ana.me.session))
  const end = new AbortController(), last = h.browser.watch(ana.a, ana.chat, () => {}, end.signal).catch(() => {})
  await until("the last", () => seen.length === 3)
  end.abort()
  await last
  assert.deepEqual(seen, ["here person", "app person", "here again person"])
})

test("an app that couldn't be told yet that the person has the browser hears it before the browser counts as there", { tags: ["browser.app", "browser.takeover"] }, async (t) => {
  const h = await home(t), { ana } = h
  let turn = "bot", fails = true
  await h.app(ana.secret, async (_s, what: any) => {
    if (what.do === "takeOver") { if (fails) throw new Error("not now"); turn = "person" }
    return what.do === "kept" ? [] : what.do === "turn" ? turn : null
  })
  await until("the app", () => h.appAsks.connected(ana.me.session))
  h.chats.open(ana.a).prepare("UPDATE chats SET waits = 1 WHERE id = ?").run(ana.chat)
  const into = () => h.browser.into(ana.a, ana.bot, ana.me.session)
  for (let i = 0; i < 2; i++) await assert.rejects(into())
  assert.equal(turn, "bot")
  fails = false
  assert.equal(await into(), true)
  assert.equal(turn, "person")
})

/** A place where the person can have the browser, as packages/browser does it. */
function holds() {
  let turn = "bot", move: string | undefined, still = false
  return (what: any): unknown => {
    if (what.do === "takeOver") { if (what.move === undefined) still = false; else if (what.move === move) return null; else { move = what.move; still = true } turn = "person" }
    if (what.do === "input") still = false
    if (what.do === "handBack" && (what.move === undefined || (what.move === move && still))) turn = "bot"
    return what.do === "kept" ? [] : what.do === "turn" ? turn : what.do === "act" ? { done: "no", waits: true, page } : what.do === "input" ? true : null
  }
}
const theyHave = ["after the person went on with it there", "after they took it there first of all", "while they do something there, which Fenir hasn't heard yet"]
for (const late of ["before Fenir saw the browser move", "after that", "with its second try", "after the move was told twice", ...theyHave]) test(`what was given back in the app counts although the app is gone: it is heard ${late}`, { tags: ["browser.app", "browser.takeover"] }, async (t) => {
  const h = await home(t), { ana } = h, inApp = holds(), here = holds(), app = await h.app(ana.secret, async (_s, what) => inApp(what)), typed = Promise.withResolvers<void>()
  let fails = late === "with its second try" ? "handBack" : late === "after the move was told twice" ? "takeOver" : ""
  h.runnerAsks.ask = async (_a, _r, _to, what: any) => {
    if (what.do === fails && fails === "handBack") { fails = ""; throw new Error("not now") }
    const done = here(what)
    if (what.do === fails) { fails = ""; throw new Error("Its answer is lost") }
    if (what.do === "input" && late === theyHave[2]) await typed.promise
    return done
  }
  const text = { do: "text", text: "a" } as const, given = () => h.browser.given(ana.a, ana.chat, ana.me.session)
  await until("the app", () => h.appAsks.connected(ana.me.session))
  await h.browser.into(ana.a, ana.bot, ana.me.session)
  await h.browser.act(ana.a, ana.chat, read)
  h.chats.open(ana.a).prepare("UPDATE chats SET waits = 1 WHERE id = ?").run(ana.chat)
  await app.close()
  await until("it is gone", () => !h.appAsks.connected(ana.me.session))
  const went = theyHave.includes(late)
  if (late === theyHave[1]) await h.browser.takeOver(ana.a, ana.chat)
  else if (late === "after the move was told twice") await assert.rejects(h.browser.turn(ana.a, ana.chat))
  else if (late !== "before Fenir saw the browser move") assert.equal(await h.browser.turn(ana.a, ana.chat), "person")
  const typing = late === theyHave[0] || late === theyHave[2] ? h.browser.input(ana.a, ana.chat, text) : undefined
  if (late === theyHave[0]) assert.equal(await typing, true)
  if (late === "with its second try") await assert.rejects(given())
  assert.equal(await given(), went ? "person" : "bot")
  assert.equal(here({ do: "turn" }), went ? "person" : "bot")
  typed.resolve()
  await typing
})

test("what was given back in one app takes the browser from nobody who had it somewhere else since", { tags: ["browser.app", "browser.takeover"] }, async (t) => {
  const h = await home(t), { ana } = h, other = await h.signIn("Ana", "Another computer"), session = (await h.call(other, "GET", "/v1/me")).body.session, there = holds()
  await h.app(other, async (_s, what) => there(what))
  await until("the app", () => h.appAsks.connected(session))
  h.chats.open(ana.a).prepare("UPDATE chats SET waits = 1 WHERE id = ?").run(ana.chat)
  assert.equal(await h.browser.into(ana.a, ana.bot, session), true)
  for (const from of [ana.me.session, session]) assert.equal(await h.browser.given(ana.a, ana.chat, from), "person", "it came from Fenir's own computer")
  assert.equal(there({ do: "turn" }), "person")
})

test("it stays where it was if nobody knows whether it ended there, and can be asked for again", { tags: ["browser.app"] }, async (t) => {
  const h = await home(t), { ana } = h, app = await h.app(ana.secret), ask = h.runnerAsks.ask
  await until("the app", () => h.appAsks.connected(ana.me.session))
  await h.browser.act(ana.a, ana.chat, read)
  h.clock.now += 61_000
  h.runnerAsks.ask = async (...x) => { if (x[3].do === "rest") throw new OutcomeUnknown(); return ask(...x) }
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), false)
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([acts(h.own), app.acts()], [2, 0])
  h.runnerAsks.ask = ask
  h.clock.now += 61_000
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([acts(h.own), app.acts()], [2, 1])
})

test("a browser can be given back also to a bot whose model is gone", { tags: ["browser.takeover"] }, async (t) => {
  const h = await home(t), { ana } = h, db = h.chats.open(ana.a)
  await h.app(ana.secret, async (_s, what) => (what as any).do === "turn" ? "bot" : (what as any).do === "kept" ? [] : null)
  await until("the app", () => h.appAsks.connected(ana.me.session))
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  h.clock.system = "darwin"
  db.prepare("UPDATE bots SET browser = 1 WHERE id = ?").run(ana.bot)
  db.prepare("UPDATE chats SET waits = 1 WHERE id = ?").run(ana.chat)
  await ana.here() // the web server's own browser, which goes there too
  assert.deepEqual(await h.call(ana.secret, "PUT", `/v1/chats/${ana.chat}/browser/turn`, { turn: "bot", given: true }), { status: 200, body: { turn: "bot" } })
  assert.equal(db.prepare("SELECT waits FROM chats WHERE id = ?").get(ana.chat)!.waits, 0)
})

test("it doesn't move while the bot does something in it", { tags: ["browser.app"] }, async (t) => {
  const h = await home(t), { ana } = h, held = Promise.withResolvers<void>(), first = await h.app(ana.secret, async (_s, what) => { if ((what as any).do === "act") { await held.promise; return { done: "yes", page } } return (what as any).do === "kept" ? [] : null })
  await until("the app", () => h.appAsks.connected(ana.me.session))
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  const acting = h.browser.act(ana.a, ana.chat, read), other = await h.signIn("Ana", "Another computer"), second = await h.app(other), session = (await h.call(other, "GET", "/v1/me")).body.session
  await until("the other app, and the bot", () => h.appAsks.connected(session) && first.acts())
  h.clock.now += 3_600_000
  assert.equal(await h.browser.into(ana.a, ana.bot, session), false)
  held.resolve()
  assert.equal((await acting as Done).done, "yes")
  h.clock.now += 61_000
  assert.equal(await h.browser.into(ana.a, ana.bot, session), true)
  assert.equal(first.asked.at(-1).do, "rest")
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([first.acts(), second.acts()], [1, 1])
})

test("it doesn't move while the person is asked something for the bot, such as whether a page may have a file", { tags: ["browser.app"] }, async (t) => {
  const h = await home(t), { ana } = h, over = new AbortController()
  let held = false
  await h.app(ana.secret)
  await until("the app", () => h.appAsks.connected(ana.me.session))
  // Fenir's own computer holds it until the person has answered.
  const ask = h.runnerAsks.ask
  h.runnerAsks.ask = async (...x: [unknown, string, string, any, any?]) => { if (x[3].do === "hold") { held = true; await once(x[4].signal, "abort"); return null } return ask(...(x as Parameters<typeof ask>)) }
  h.browser.hold(ana.a, ana.chat, over.signal)
  await until("the hold", () => held)
  h.clock.now += 3_600_000
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), false)
  over.abort()
  await until("the answer", async () => { h.clock.now += 61_000; return h.browser.into(ana.a, ana.bot, ana.me.session) })
})

test("an app at home needs no HTTPS, since the person uses their Fenir there without it, and a paired computer does", { tags: ["browser.app"] }, async () => {
  const asked: string[] = [], fetch = (async (to: URL) => { asked.push(String(to)); throw new Error("nobody is there") }) as unknown as typeof globalThis.fetch
  const a = openAsks({ address: "http://fenir.home:7420", at: "/v1/app", fetch, can: {} })
  await until("the first try", () => asked.length)
  await a.close()
  assert.equal(asked[0], "http://fenir.home:7420/v1/app/asks")
  assert.throws(() => openAsks({ address: "http://fenir.home:7420", secret: "s", can: {} }), /https/)
})

test("an app is asked only about its own person's browsers", { tags: ["browser.app", "household.isolation"] }, async (t) => {
  const h = await home(t), { ana } = h, ben = await h.of(await h.join("Ben")), his = await h.app(ben.secret), hers = await h.app(ana.secret)
  await until("both", () => h.appAsks.connected(ana.me.session) && h.appAsks.connected(ben.me.session))
  assert.deepEqual(await ana.here(ben.secret), { status: 404, body: { error: "not found" } })
  assert.equal((await ana.here()).body.here, true)
  await assert.rejects(h.browser.into(ben.a, ana.bot, ben.me.session), /not found/i)
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([hers.acts(), his.asked], [1, []])
  assert.ok(hers.asked.every((x) => x.space === ana.me.space))
  await assert.rejects(h.appAsks.ask(ana.a, ben.me.session, "browser", read))
  assert.deepEqual(his.asked, [])
})

test("only the device that was asked can answer", { tags: ["browser.app", "household.isolation"] }, async (t) => {
  const h = await home(t), { ana } = h, ben = await h.join("Ben"), held = Promise.withResolvers<void>()
  let asks = "", n = 0
  const res = await fetch(`${h.base}/v1/app/asks`, { headers: { authorization: `Bearer ${ana.secret}` } }), lines = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  void (async () => { let all = ""; for (;;) { const { value, done } = await lines.read(); if (done) return held.resolve(); all += value; asks = /"asks":"([^"]+)"/.exec(all)?.[1] ?? asks; n = Number(/"n":(\d+)[^\n]*"act"/.exec(all)?.[1] ?? n) } })().catch(() => held.resolve())
  await until("the connection", () => asks)
  const other = await h.signIn("Ana", "Another computer")
  h.server.db.prepare("SELECT 1").get()
  const into = h.browser.into(ana.a, ana.bot, ana.me.session), acting = h.browser.act(ana.a, ana.chat, read).catch((e) => e)
  await into
  await until("the question", () => n)
  for (const as of [other, ben]) assert.equal((await h.call(as, "POST", "/v1/app/answers", { asks, n, result: { done: "yes", page } })).status, 404)
  // Signing out ends it, and what was asked then is unknown.
  await h.call(ana.secret, "DELETE", `/v1/devices/${ana.me.session}`)
  assert.ok(await acting instanceof OutcomeUnknown)
  await held.promise
  assert.equal((await h.call(ana.secret, "POST", "/v1/app/answers", { asks, n, result: { done: "yes", page } })).status, 401)
})

test("signing out ends an app at once, also right after it came", { tags: ["browser.app", "household.isolation"] }, async (t) => {
  const h = await home(t, 3_600_000), { ana } = h // nobody looks at its session before the test is over
  await h.app(ana.secret)
  await until("the app", () => h.appAsks.connected(ana.me.session))
  await h.call(ana.secret, "DELETE", `/v1/devices/${ana.me.session}`)
  await until("the end of it", () => !h.appAsks.connected(ana.me.session))
})

test("a new password ends the other devices' apps, and a paired computer's secret opens none", { tags: ["browser.app"] }, async (t) => {
  const h = await home(t), { ana } = h, other = await h.signIn("Ana", "Another computer"), session = (await h.call(other, "GET", "/v1/me")).body.session
  await h.app(other)
  await until("the app", () => h.appAsks.connected(session))
  await h.people.changePassword(h.people.check(ana.secret)!, password, "another long password")
  await until("the end of it", () => !h.appAsks.connected(session))
  const { openPairing } = await import("../src/pairing.ts"), { secret } = openPairing(h.server).local(ana.me.person, "here", "linux")
  assert.equal((await h.call(secret!, "GET", "/v1/app/asks")).status, 401)
  assert.equal((await h.call(ana.secret, "GET", "/v1/runner/asks")).status, 401)
  await assert.rejects(h.browser.into(ana.a, ana.bot, session), Refused)
})

test("what a deleted bot had in the app goes too", { tags: ["browser.app"] }, async (t) => {
  const h = await home(t), { ana } = h, gone = randomUUID(), app = await h.app(ana.secret, async (_s, what) => (what as any).do === "kept" ? [{ bot: ana.bot, chats: [ana.chat, gone] }, { bot: gone, chats: [] }] : null)
  await until("the app", () => h.appAsks.connected(ana.me.session))
  assert.equal((await ana.here()).body.here, true)
  await until("both", () => app.asked.some((x) => x.do === "dropBot"))
  assert.deepEqual(app.asked.filter((x) => /drop/.test(x.do)).map(({ do: what, bot, chat }) => ({ what, bot, chat })), [{ what: "dropChat", bot: ana.bot, chat: gone }, { what: "dropBot", bot: gone, chat: undefined }])
})

test("a deleted bot's sign-ins go from the app too if only the person used its browser, and after Fenir was started again", { tags: ["browser.app"] }, async (t) => {
  const h = await home(t), { ana } = h, other = h.chats.makeBot(ana.a, randomUUID(), { name: "Remy" }).id, app = await h.app(ana.secret, async (_s, what) => (what as any).do === "kept" ? [{ bot: other, chats: [] }] : null), dropped = () => app.asked.some((x) => x.do === "dropBot" && x.bot === other)
  await until("the app", () => h.appAsks.connected(ana.me.session))
  assert.equal(await h.browser.into(ana.a, other, ana.me.session), true)
  assert.equal(h.chats.open(ana.a).prepare("SELECT browsed FROM bots WHERE id = ?").get(other)!.browsed, 1)
  // This one never brought anything to the app since it started.
  const again = openBrowser(h.chats, { ready: () => "own", runnerOf: () => undefined, preparing: () => undefined, platform: () => "linux", portion: () => usualPortion }, h.runnerAsks, () => [], h.far, h.appAsks)
  h.chats.removeBot(ana.a, other, "Remy")
  again.gone(ana.a)
  await until("its end", dropped)
})

test("a Fenir that has no browser of its own uses the one in the person's app, without being told to", { tags: ["browser.app"] }, async (t) => {
  const h = await home(t), { ana } = h, ben = await h.of(await h.join("Ben"))
  h.clock.system = "win32"
  assert.equal(h.browser.there(ana.a), false)
  const app = await h.app(ana.secret)
  await until("the app", () => h.appAsks.connected(ana.me.session))
  assert.deepEqual([h.browser.there(ana.a), h.browser.there(ben.a)], [true, false])
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([acts(h.own), app.acts()], [0, 1])
})
