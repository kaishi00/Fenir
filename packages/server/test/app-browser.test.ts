// A bot's browser in Fenir's app: who is asked, for whom, and when it moves there. The pages themselves are tested with the app.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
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

/** Somewhere that a browser can be: what it holds, and which move brought it. */
function place(holds = "", typed: string[] = []) {
  const p = { holds, typed, epoch: 0, /** The newest is sent to Fenir. */ copy: undefined as undefined | (() => Promise<void>), fails: false, answer }
  async function answer(what: any, how: { signal?: AbortSignal | undefined; part?: ((x: unknown) => unknown) | undefined }): Promise<unknown> {
    const give = () => how.part!({ piece: Buffer.from(p.holds).toString("base64") })
    switch (what.do) {
      case "kept": return []
      case "act": return { done: "yes", page }
      case "epoch": return p.epoch
      case "leave": if (p.fails) throw new OutcomeUnknown(); await give(); return p.typed
      case "bring": assert.equal(what.size, Buffer.from(what.data, "base64").length); Object.assign(p, { holds: Buffer.from(what.data, "base64").toString(), typed: what.secrets, epoch: what.epoch }); return null
      case "follow": p.copy = async () => { await give(); await how.part!({ whole: true, secrets: p.typed }) }; await new Promise((r) => how.signal!.addEventListener("abort", r, { once: true })); return null
      default: return null
    }
  }
  return p
}

async function home(t: TestContext, aliveMs = 100) {
  const server = openServer(folder(t)), people = openPeople(server), appAsks = openAppAsks(server, people, { aliveMs }), web = serve(server, { people, appAsks }), owner = await people.setUp(people.setUpCode()!, "Ana", password, "The start")
  web.listen(0, "127.0.0.1")
  await once(web, "listening")
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
  const call = async (as: string | undefined, method: string, at: string, body?: unknown) => { const r = await fetch(base + at, { method, headers: as ? { authorization: `Bearer ${as}` } : {}, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: r.status, body: await r.json().catch(() => undefined) as any } }
  const closing: (() => Promise<void>)[] = []
  t.after(async () => { for (const c of closing) await c(); const gone = once(web, "close"); web.close(); web.closeAllConnections(); await gone; server.close() })
  /** An app that is signed in with this, and what it was asked. */
  async function app(secret: string, answer: Doing = (_space, what, how) => place().answer(what, how)) {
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
  const chats = openChats(server), clock = { now: Date.now(), system: "linux" }, own: any[] = [], fenirs = place()
  const runnerAsks = { connected: () => true, ask: async (_a: unknown, _r: string, _to: string, what: any, how: any = {}): Promise<any> => { own.push(what); return fenirs.answer(what, how) } }
  const far = openReaches(server, { saved: () => ({ home: "closed", administer: false }), port: () => undefined, doors: () => ["fenir.example.com"] })
  /** As after a restart, it knows only what was written down. */
  const again = () => openBrowser(chats, { ready: () => "own", runnerOf: () => undefined, preparing: () => undefined, platform: () => clock.system, portion: () => usualPortion }, runnerAsks, server.secrets, () => [], far, appAsks, () => clock.now), browser = again()
  async function of(secret: string) {
    const me = (await call(secret, "GET", "/v1/me")).body, a = server.access(me.person, me.space), bot = chats.makeBot(a, randomUUID(), { name: "Nova" }).id
    return { secret, me, a, bot, chat: chats.make(a, randomUUID(), bot).id, here: async (as = secret) => (await call(as, "PUT", `/v1/bots/${bot}/browser/here`)) }
  }
  return { server, people, base, call, app, signIn, join, chats, browser, again, fenirs, clock, own, appAsks, runnerAsks, ana: await of(owner.secret), of }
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
  assert.equal(h.own.at(-1).do, "leave", "there is never more than one")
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

const theyHave = ["after the person went on with it there", "after they took it there first of all", "while they do something there, which Fenir hasn't heard yet"]
/** What the person gave back in an app that lost Fenir just before. It had sent that they have it. */
for (const late of ["before Fenir saw the browser move", "after that", "with its second try", "after it came back to the app", "after it came to another app", ...theyHave]) test(`what was given back in the app counts although the app was gone: it is heard ${late}`, { tags: ["browser.app", "browser.takeover"] }, async (t) => {
  const h = await home(t), { ana } = h, there = place(), typed = Promise.withResolvers<void>()
  const text = { do: "text", text: "a" } as const, given = () => h.browser.given(ana.a, ana.chat, ana.me.session)
  let fails = late === "with its second try"
  /** Here what a place holds is only whose turn it is, and where they had it if they did nothing since, as packages/browser keeps it. */
  const turns = (p: ReturnType<typeof place>) => async (what: any, how: any) => {
    if (what.do === "takeOver" || what.do === "input") p.holds = "person"
    if (what.do === "input") { if (late === theyHave[2]) await typed.promise; return true }
    if (what.do === "handBack") { if (fails) { fails = false; throw new Error("not now") } if (what.from === undefined || p.holds === `person ${what.from}`) p.holds = "bot" }
    if (what.do === "turn") return p.holds.split(" ")[0] || "bot"
    const done = await p.answer(what, how)
    if (what.do === "bring" && what.gone !== undefined && p.holds.startsWith("person")) p.holds = `person ${what.gone}`
    return done
  }
  h.runnerAsks.ask = async (_a, _r, _to, what, how) => turns(h.fenirs)(what, how)
  const app = await h.app(ana.secret, async (_s, what, how) => turns(there)(what, how))
  await until("the app", () => h.appAsks.connected(ana.me.session))
  await h.browser.into(ana.a, ana.bot, ana.me.session)
  await h.browser.takeOver(ana.a, ana.chat)
  await until("it is followed", () => there.copy)
  await there.copy!()
  await app.close()
  await until("it is gone", () => !h.appAsks.connected(ana.me.session))
  there.holds = "bot" // given back there, which nobody hears
  if (late === theyHave[1]) await h.browser.takeOver(ana.a, ana.chat)
  else if (late !== "before Fenir saw the browser move") assert.equal(await h.browser.turn(ana.a, ana.chat), "person")
  if (/came/.test(late)) {
    const to = late === "after it came back to the app" ? there : place(), secret = to === there ? ana.secret : await h.signIn("Ana", "Another computer"), { session } = (await h.call(secret, "GET", "/v1/me")).body
    await h.app(secret, async (_s, what, how) => turns(to)(what, how))
    await until("the app", () => h.appAsks.connected(session))
    assert.equal(await h.browser.into(ana.a, ana.bot, session), true)
    assert.equal(to.holds, `person ${ana.me.session}`)
  }
  const went = theyHave.includes(late), typing = late === theyHave[0] || late === theyHave[2] ? h.browser.input(ana.a, ana.chat, text) : undefined
  if (late === theyHave[0]) assert.equal(await typing, true)
  if (late === "with its second try") await assert.rejects(given())
  assert.equal(await given(), went ? "person" : "bot")
  assert.equal(await h.browser.turn(ana.a, ana.chat), went ? "person" : "bot")
  typed.resolve()
  await typing
})

test("it stays where it was if nobody knows whether it ended there, and can be asked for again", { tags: ["browser.app"] }, async (t) => {
  const h = await home(t), { ana } = h, app = await h.app(ana.secret), ask = h.runnerAsks.ask
  await until("the app", () => h.appAsks.connected(ana.me.session))
  await h.browser.act(ana.a, ana.chat, read)
  h.clock.now += 61_000
  h.runnerAsks.ask = async (...x) => { if (x[3].do === "leave") throw new OutcomeUnknown(); return ask(...x) }
  await assert.rejects(h.browser.into(ana.a, ana.bot, ana.me.session), /still where it was/)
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
  const h = await home(t), { ana } = h, held = Promise.withResolvers<void>(), first = await h.app(ana.secret, async (_s, what) => { if ((what as any).do === "act") { await held.promise; return { done: "yes", page } } return (what as any).do === "kept" || (what as any).do === "leave" ? [] : null })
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
  assert.equal(first.asked.at(-1).do, "leave")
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
  const answer = (n: number, result: unknown) => h.call(ana.secret, "POST", "/v1/app/answers", { asks, n, result })
  void (async () => {
    for (let rest = ""; ;) {
      const { value, done } = await lines.read()
      if (done) return held.resolve()
      const all = (rest + value).split("\n")
      rest = all.pop()!
      for (const l of all.filter(Boolean).map((l) => JSON.parse(l))) {
        asks = l.asks ?? asks
        if (l.what?.do === "act") n = l.n
        else if (l.what && l.what.do !== "follow") void answer(l.n, l.what.do === "kept" ? [] : null)
      }
    }
  })().catch(() => held.resolve())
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
  const again = h.again()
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

const moves = { tags: ["browser.moves"] }
test("all that the browser holds goes along, sealed while Fenir keeps it, and comes back when the app is suddenly gone", moves, async (t) => {
  const h = await home(t), { ana } = h, hers = place(), app = await h.app(ana.secret, (_s, what, how) => hers.answer(what, how))
  await until("the app", () => h.appAsks.connected(ana.me.session))
  Object.assign(h.fenirs, { holds: "cookies of the shop", typed: ["walnut-42"] })
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  assert.deepEqual([hers.holds, hers.typed, hers.epoch], ["cookies of the shop", ["walnut-42"], 1])
  await until("the app's copies", () => hers.copy)
  Object.assign(hers, { holds: "cookies of the shop and the bank", typed: ["walnut-42", "hazel-7"] })
  await hers.copy!()
  const kept = JSON.stringify(h.chats.open(ana.a).prepare("SELECT * FROM browsers").all())
  for (const x of ["bank", "walnut", "hazel", Buffer.from("bank").toString("base64").slice(0, 4)]) assert.ok(!kept.includes(x), x)
  // What it holds since the last copy is lost with it, and nothing else.
  hers.holds = "something newer"
  await app.close()
  await until("that it is gone", () => !h.appAsks.connected(ana.me.session))
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([h.fenirs.holds, h.fenirs.typed, h.fenirs.epoch], ["cookies of the shop and the bank", ["walnut-42", "hazel-7"], 2])
  // The app comes back with something old, which never counts again.
  h.fenirs.holds = "and a new order"
  h.clock.now += 61_000
  await h.app(ana.secret, (_s, what, how) => hers.answer(what, how))
  await until("the app again", () => h.appAsks.connected(ana.me.session))
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  assert.deepEqual([hers.holds, hers.epoch], ["and a new order", 3])
})

test("an app that is back at once keeps its browser, also when Fenir was started again meanwhile", moves, async (t) => {
  const h = await home(t), { ana } = h, hers = place(), answer: Doing = (_s, what, how) => hers.answer(what, how), first = await h.app(ana.secret, answer)
  h.fenirs.holds = "a sign-in"
  await until("the app", () => h.appAsks.connected(ana.me.session))
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  await first.close()
  await until("that it is gone", () => !h.appAsks.connected(ana.me.session))
  const was = h.own.length, next = h.again(), acting = next.act(ana.a, ana.chat, read), second = await h.app(ana.secret, answer)
  await acting
  assert.deepEqual([second.acts(), h.own.length, hers.epoch], [1, was, 1])
  assert.ok(!second.asked.some((x) => x.do === "bring"), "it has the newest")
  // One that lost what it had gets it again.
  await until("its copies", () => hers.copy)
  hers.holds = "the newest"
  await hers.copy!()
  hers.epoch = 0
  hers.holds = ""
  await h.again().act(ana.a, ana.chat, read)
  assert.deepEqual([hers.holds, hers.epoch], ["the newest", 1])
})

test("a move that didn't arrive is made good, and nothing older takes its place", moves, async (t) => {
  const h = await home(t), { ana } = h, first = place(), second = place("something old"), secret = await h.signIn("Ana", "Another computer"), other = (await h.call(secret, "GET", "/v1/me")).body.session
  await h.app(ana.secret, (_s, what, how) => first.answer(what, how))
  await h.app(secret, (_s, what: any, how) => { if (what.do === "bring") throw new Error("It broke off"); return second.answer(what, how) })
  await until("the apps", () => h.appAsks.connected(ana.me.session) && h.appAsks.connected(other))
  h.fenirs.holds = "a sign-in"
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  await assert.rejects(h.browser.into(ana.a, ana.bot, other))
  first.holds = ""
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([first.holds, first.epoch], ["a sign-in", 3])
})

test("a copy that broke off in the middle leaves nothing in the next", moves, async (t) => {
  const h = await home(t), { ana } = h, hers = place(), { answer } = hers
  let sent = false
  hers.answer = async (what: any, how) => {
    if (what.do !== "follow") return answer(what, how)
    const part = (x: string, more = {}) => how.part!({ piece: Buffer.from(x).toString("base64"), ...more })
    await part("half of an old one", { first: true })
    await part("all of a new one", { first: true })
    await how.part!({ whole: true, secrets: [] })
    sent = true
    return new Promise((r) => how.signal!.addEventListener("abort", () => r(null), { once: true }))
  }
  const app = await h.app(ana.secret, (_s, what, how) => hers.answer(what, how))
  await until("the app", () => h.appAsks.connected(ana.me.session))
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  await until("the copy", () => sent)
  await app.close()
  await until("that it is gone", () => !h.appAsks.connected(ana.me.session))
  await h.browser.act(ana.a, ana.chat, read)
  assert.equal(h.fenirs.holds, "all of a new one")
})

test("copies go on after one failed, also if nobody asks for anything", moves, async (t) => {
  const h = await home(t), { ana } = h, hers = place()
  let follows = 0
  await h.app(ana.secret, (_s, what: any, how) => { if (what.do === "follow" && ++follows === 1) throw new Error("It was too much"); return hers.answer(what, how) })
  await until("the app", () => h.appAsks.connected(ana.me.session))
  h.fenirs.holds = "a sign-in"
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  await until("its copies", () => hers.copy)
  assert.equal(follows, 2)
})

test("what an app can't give now stays there, and no older copy goes on elsewhere while it can be reached", moves, async (t) => {
  const h = await home(t), { ana } = h, hers = place(), secret = await h.signIn("Ana", "Another computer"), second = place(), other = (await h.call(secret, "GET", "/v1/me")).body.session
  await h.app(ana.secret, (_s, what, how) => hers.answer(what, how))
  await h.app(secret, (_s, what, how) => second.answer(what, how))
  await until("the apps", () => h.appAsks.connected(ana.me.session) && h.appAsks.connected(other))
  h.fenirs.holds = "a sign-in"
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  await until("its copies", () => hers.copy)
  hers.holds = "a new sign-in"
  const full = t.mock.method(fs, "statfsSync", (() => ({ bavail: 1, bsize: 4096 })) as never)
  await assert.rejects(h.browser.into(ana.a, ana.bot, other), /still where it was/)
  full.mock.restore()
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([second.epoch, hers.epoch], [0, 1])
  h.clock.now += 61_000
  assert.equal(await h.browser.into(ana.a, ana.bot, other), true)
  assert.equal(second.holds, "a new sign-in")
})

test("a browser that can't be taken out stays where it is, and is used there", moves, async (t) => {
  const h = await home(t), { ana } = h, app = await h.app(ana.secret)
  await until("the app", () => h.appAsks.connected(ana.me.session))
  h.fenirs.fails = true
  await assert.rejects(h.browser.into(ana.a, ana.bot, ana.me.session), /still where it was/)
  await h.browser.act(ana.a, ana.chat, read)
  assert.deepEqual([acts(h.own), app.acts()], [1, 0])
  h.fenirs.fails = false
  h.clock.now += 61_000
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
})

test("a bot that waits for its person goes on waiting where the browser goes on, and nothing that it was about to do is done", { tags: ["browser.moves", "browser.waits"] }, async (t) => {
  const h = await home(t), { ana } = h, hers = place(), back = Promise.withResolvers<void>(), did: string[] = []
  const waits = (who: ReturnType<typeof place>, name: string) => { const { answer } = who; who.answer = async (what: any, how) => {
    if (what.do !== "act") return answer(what, how)
    did.push(`${name} ${what.act.do}`)
    await how.part!({ waits: "person" })
    const stopped = await Promise.race([back.promise, new Promise<true>((r) => how.signal!.addEventListener("abort", () => r(true), { once: true }))])
    await how.part!({ waits: null })
    if (stopped) return { done: "no", why: "The person took over the browser. They still have it.", waits: true }
    return answer(what, how)
  } }
  waits(h.fenirs, "here")
  waits(hers, "app")
  await h.app(ana.secret, (_s, what, how) => hers.answer(what, how))
  await until("the app", () => h.appAsks.connected(ana.me.session))
  const heard: unknown[] = [], acting = h.browser.act(ana.a, ana.chat, { do: "click", ref: "e1", page: 1 }, undefined, (on) => { heard.push(on) })
  await until("that it waits", () => h.browser.waited(ana.a, ana.chat))
  assert.equal(await h.browser.into(ana.a, ana.bot, ana.me.session), true)
  await until("it there", () => did.length === 2)
  assert.ok(h.browser.waited(ana.a, ana.chat))
  back.resolve()
  const d = await acting
  assert.deepEqual([did, d.done, d.page?.number], [["here click", "app read"], "no", 1])
  assert.match(d.why!, /moved[^]*Decide again/)
  assert.deepEqual([heard[0], heard.at(-1)], ["person", null])
})
