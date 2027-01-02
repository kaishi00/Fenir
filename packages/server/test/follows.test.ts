// What a bot means to come back to: when it is looked at, what closes it, and that nothing forgotten or deleted is left in it.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import { parseFollows, parseMemory, type Follow } from "@fenir/protocol"
import { firstLook, nextLook, timesOf } from "../src/follows/when.ts"
import { lookedAt, noteFollow, resolveFollow, saveFollow, type Looked, type NewFollow, type Noted } from "../src/follows/store.ts"
import { Refused } from "../src/commands.ts"
import { NotFound, transaction } from "../src/storage.ts"
import { app } from "./app.ts"

const ny = "America/New_York", hour = 3_600_000, day = 24 * hour, ms = (iso: string) => Date.parse(iso)
/** Monday, 10:00 in New York. */
const monday = ms("2027-01-04T15:00:00Z")

describe("when it is looked at", () => {
  const first = (t: { at?: string; until?: string }, now = monday) => new Date(firstLook(timesOf(t, ny, now), ny, now)).toISOString()
  test("an announced time is kept to the minute, at night too, and a day alone comes up at nine", () => {
    assert.equal(first({ at: "2027-01-08T15:00" }), "2027-01-08T20:00:00.000Z")
    assert.equal(first({ at: "2027-01-08T03:30" }), "2027-01-08T08:30:00.000Z")
    assert.equal(first({ at: "2027-01-08" }), "2027-01-08T14:00:00.000Z")
    assert.equal(first({ at: "2027-03-14" }), "2027-03-14T13:00:00.000Z") // summer time began that night
  })
  test("a day that is today comes up later, never after it stops to help, and a time that has passed at once", () => {
    assert.equal(first({ at: "2027-01-04" }), "2027-01-04T18:00:00.000Z")
    assert.equal(first({ at: "2027-01-04", until: "2027-01-04T11:00" }), "2027-01-04T16:00:00.000Z")
    assert.equal(first({ at: "2027-01-04T09:30" }), "2027-01-04T15:00:00.000Z")
  })
  test("without a date it rests for 3 days, a week and a month, and then for good", () => {
    let now = monday, all: string[] = []
    for (let looks = 0, next: number | null = firstLook(timesOf({}, ny, now), ny, now); next !== null; next = nextLook(null, ++looks, ny, now)) { now = next; all.push(new Date(next).toISOString().slice(0, 16)) }
    assert.deepEqual(all, ["2027-01-07T14:00", "2027-01-14T14:00", "2027-02-13T14:00"])
  })
  test("one that helps only until some day is looked at on its last morning, once", () => {
    const t = timesOf({ until: "2027-01-05" }, ny, monday)
    assert.equal(first({ until: "2027-01-05" }), "2027-01-05T14:00:00.000Z")
    assert.equal(nextLook(t.latest, 1, ny, ms("2027-01-05T14:00:00Z")), null)
    assert.equal(first({ until: "2027-01-04T14:00" }), "2027-01-04T17:00:00.000Z") // halfway, since its morning has passed
  })
  test("it never comes after its last moment, and days are counted as a calendar does", () => {
    assert.equal(first({ until: "2027-01-06T08:00" }), "2027-01-05T14:00:00.000Z") // the morning before
    assert.equal(first({ until: "2027-01-05T08:00" }), "2027-01-05T02:00:00.000Z") // halfway
    assert.equal(nextLook(timesOf({ until: "2027-01-06" }, ny, monday).latest, 1, ny, ms("2027-01-06T14:00:00Z")), null)
    assert.equal(first({}, ms("2027-11-05T04:30:00Z")), "2027-11-08T14:00:00.000Z") // winter time begins in between
  })
  test("what makes no sense is refused", () => {
    for (const t of [{ until: "2027-01-03" }, { at: "2027-01-09", until: "2027-01-08" }, { at: "2027-02-30" }, { until: "2027-02-30" }]) assert.throws(() => first(t), Refused, JSON.stringify(t))
  })
})

async function home(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const clock = { now: monday }, a = await app(t, { memory: true, now: () => clock.now, ...o }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern"), at = `/v1/bots/${bot.id}`
  const run = <T>(f: (db: ReturnType<typeof a.db>) => T): T => { const db = a.db(ana); return transaction(db, () => f(db)) }
  const turn = (on: boolean) => a.ok(ana, "PUT", `${at}/follows`, { on })
  await turn(true)
  await a.ok(ana, "PUT", "/v1/zone", { zone: ny })
  const h = {
    a, ana, bot, at, clock, run, turn,
    /** Says it and has it answered. Gives the ID of the person's message, and of the answer. */
    async say(chat: string, text: string): Promise<{ asked: string; answer: string }> {
      clock.now += 1000
      await a.send(ana, chat, text)
      const answer = await a.answered(ana, chat)
      return { asked: (await a.messages(ana, chat)).findLast((m) => m.from === "person")!.id, answer: answer.id }
    },
    save: (f: Partial<NewFollow> & { message: string; quote: string }): string => run((db) => saveFollow(db, bot.id, { id: randomUUID(), made: randomUUID(), what: "The release", why: "They wait for it", look: "The project's page", ...f }, clock.now)),
    note: (id: string, n: Noted) => run((db) => noteFollow(db, id, n, clock.now)),
    looked: (id: string, l: Looked) => run((db) => lookedAt(db, id, l, clock.now)),
    resolve: (id: string) => run((db) => resolveFollow(db, id, clock.now)),
    list: async (all = false): Promise<Follow[]> => parseFollows(await a.ok(ana, "GET", `${at}/follows${all ? "?all=true" : ""}`)).follows,
    answer: (id: string, what: "dismiss" | "reopen", version?: number) => a.call(ana, "POST", `/v1/follows/${id}/answer`, { what, ...(version === undefined ? {} : { version }) }),
    /** Which of its tables have a word. */
    holds(word: string): string[] {
      const db = a.db(ana)
      return ["follows", "follow_sources"].filter((name) => db.prepare(`SELECT * FROM ${name}`).all().some((r) => JSON.stringify(r).toLowerCase().includes(word)))
    },
    remember: async (text: string) => parseMemory((await a.ok(ana, "POST", `${at}/memory`, { id: randomUUID(), text })).memory).id,
    forget: async (memory: string): Promise<string> => (await a.ok(ana, "DELETE", `${at}/memory/${memory}`)).forget,
    undo: (forget: string) => a.ok(ana, "POST", `${at}/forgets/${forget}/undo`),
    restart: async () => { await a.stop(); await a.start() },
  }
  return h
}

test("it says what matters, where that was said and when it is looked at, also after a restart", async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), { asked } = await h.say(chat, "say Noted. The release comes on Friday at three. I can't wait.")
  const id = h.save({ message: asked, quote: "the release comes on friday", at: "2027-01-08T15:00", until: "2027-01-10" })
  await h.restart()
  const [f, ...more] = await h.list()
  assert.deepEqual([f!.id, f!.chat, f!.message, f!.quote, f!.what, f!.why, f!.look, f!.state, f!.exact, f!.next, f!.latest, more], [id, chat, asked, "The release comes on Friday at three.", "The release", "They wait for it", "The project's page", "open", true, ms("2027-01-08T20:00:00Z"), ms("2027-01-11T05:00:00Z") - 1, []])
})

test("only what somebody said in this bot's chats can be one, and never the words of a page", async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), { asked, answer } = await h.say(chat, "say I'll look at the release on Friday")
  assert.throws(() => h.save({ message: asked, quote: "check it every day" }), /Nobody said that/)
  h.run((db) => db.prepare("UPDATE messages SET outside = 1 WHERE id = ?").run(answer))
  assert.throws(() => h.save({ message: answer, quote: "look at the release" }), /Nobody said that/)
  h.run((db) => db.prepare("UPDATE messages SET outside = 0 WHERE id = ?").run(answer))
  h.save({ message: answer, quote: "look at the release" })
  const other = h.a.bot(h.ana, "Moss")
  assert.throws(() => h.run((db) => saveFollow(db, other.id, { id: randomUUID(), made: "x", what: "x", why: "", message: asked, quote: "release" }, h.clock.now)), /follow-ups are off/)
  await h.a.ok(h.ana, "PUT", `/v1/bots/${other.id}/follows`, { on: true })
  assert.throws(() => h.run((db) => saveFollow(db, other.id, { id: randomUUID(), made: "x", what: "x", why: "", message: asked, quote: "release" }, h.clock.now)), NotFound)
  assert.throws(() => h.save({ message: asked, quote: "look at the release", what: "password: letmein" }), /password/)
  assert.equal((await h.list(true)).length, 1)
})

test("the same words bring nothing back that was dismissed or settled, and one message can have two", async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), { asked } = await h.say(chat, "Look at the release and at the visa"), quote = "the release and at the visa"
  const one = h.save({ message: asked, quote, made: "first" }), two = h.save({ message: asked, quote, made: "first", what: "The visa" })
  assert.notEqual(one, two)
  assert.equal((await h.answer(one, "dismiss")).status, 200)
  h.resolve(two)
  assert.equal(h.save({ message: asked, quote, made: "second" }), one)
  assert.deepEqual([(await h.list()).length, (await h.list(true)).map((f) => f.state).sort()], [0, ["dismissed", "resolved"]])
})

test("a look that finds nothing rests longer, a told one comes back only at a time that was named or on its last day", async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), { asked } = await h.say(chat, "I wait for the release"), id = h.save({ message: asked, quote: "wait for the release", until: "2027-01-31" })
  const at = async (iso: string, l: Looked) => { h.clock.now = ms(iso); h.looked(id, l); const [f] = await h.list(); return [f!.state, f!.next && new Date(f!.next).toISOString(), f!.told] }
  assert.deepEqual(await at("2027-01-07T14:00:00Z", { came: "waits", known: "Not out yet", from: [] }), ["open", "2027-01-14T14:00:00.000Z", ""])
  assert.deepEqual(await at("2027-01-14T14:00:00Z", { came: "waits", again: ms("2027-01-15T20:00:00Z"), from: [] }), ["open", "2027-01-15T20:00:00.000Z", ""])
  assert.deepEqual(await at("2027-01-15T20:00:00Z", { came: "told", told: "It is out", from: [] }), ["told", "2027-01-31T14:00:00.000Z", "It is out"])
  await h.answer(id, "dismiss")
  assert.equal((await h.answer(id, "reopen")).body.follow.state, "told")
  assert.deepEqual(await at("2027-01-31T14:00:00Z", { came: "waits", from: [] }), ["told", null, "It is out"])
  h.clock.now = ms("2027-02-02T00:00:00Z")
  assert.deepEqual([(await h.list()).length, (await h.list(true))[0]!.state], [0, "expired"])
  assert.throws(() => h.resolve(id), /isn't open/)
})

test("a new time takes the place of the old one", async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), { asked } = await h.say(chat, "The release is on Friday"), moved = await h.say(chat, "They moved it to Monday")
  const id = h.save({ message: asked, quote: "release is on Friday", at: "2027-01-08", until: "2027-01-08" })
  assert.throws(() => h.note(id, { at: "2027-01-11", from: [moved.asked] }), /only until before/)
  h.note(id, { at: "2027-01-11T12:00", until: null, known: "Moved to Monday", from: [moved.asked] })
  const [f] = await h.list()
  assert.deepEqual([f!.next, f!.exact, f!.latest, f!.known, f!.version], [ms("2027-01-11T17:00:00Z"), true, null, "Moved to Monday", 2])
})

test("a look that was set stays when only the last day moves, and one for the old last day moves with it", async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), { asked } = await h.say(chat, "I wait for the release, and for the visa"), again = ms("2027-01-06T20:00:00Z")
  const id = h.save({ message: asked, quote: "wait for the release", made: "a" }), last = h.save({ message: asked, quote: "wait for the release", made: "a", until: "2027-01-05" })
  h.looked(id, { came: "told", told: "Half of it is out", again, from: [] })
  h.note(id, { until: "2027-01-20", from: [] })
  h.note(last, { until: "2027-01-06", from: [] })
  const next = async (id: string) => (await h.list()).find((f) => f.id === id)!.next
  assert.deepEqual([await next(id), await next(last)], [again, ms("2027-01-06T14:00:00Z")])
  // Told once, a look that finds nothing new doesn't begin to rest and look again.
  h.clock.now = again
  h.looked(id, { came: "waits", from: [] })
  assert.equal(await next(id), ms("2027-01-20T14:00:00Z"))
})

test("one whose time is over takes no news any more, and words are found where they stand as whole words", async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), { asked } = await h.say(chat, "Teamwork is important. The team ships it on Friday."), id = h.save({ message: asked, quote: "team", until: "2027-01-05" })
  assert.equal((await h.list())[0]!.quote, "The team ships it on Friday.")
  h.clock.now += 3 * day
  for (const f of [() => h.resolve(id), () => h.note(id, { until: "2027-02-01", from: [] }), () => h.looked(id, { came: "waits", from: [] })]) assert.throws(f, /isn't open/)
})

test("a person dismisses one and changes their mind, unless it changed since they looked", async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), { asked } = await h.say(chat, "I wait for the release"), id = h.save({ message: asked, quote: "the release", until: "2027-01-08" }), [f] = await h.list()
  h.note(id, { known: "Delayed", from: [] })
  assert.equal((await h.answer(id, "dismiss", f!.version)).status, 409)
  assert.deepEqual((await h.answer(id, "dismiss", f!.version + 1)).body.follow.next, null)
  assert.equal((await h.answer(id, "dismiss")).body.follow.state, "dismissed")
  assert.throws(() => h.looked(id, { came: "told", told: "It is out", from: [] }), /isn't open/)
  const back = (await h.answer(id, "reopen")).body.follow
  assert.deepEqual([back.state, back.next, back.closed], ["open", f!.next, null])
  await h.answer(id, "dismiss")
  h.clock.now += 7 * day
  assert.equal((await h.answer(id, "reopen")).status, 409)
})

test("off, nothing is saved and all waits. On again, only what is too old is closed", async (t) => {
  const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), { asked } = await h.say(chat, "The release, the visa and the plumber")
  const all = { old: h.save({ message: asked, quote: "The release", made: "a", at: "2027-01-05" }), recent: h.save({ message: asked, quote: "The release", made: "a", at: "2027-01-12" }), over: h.save({ message: asked, quote: "The release", made: "a", until: "2027-01-10" }) }
  await h.turn(false)
  assert.throws(() => h.save({ message: asked, quote: "The release" }), /follow-ups are off/)
  h.clock.now = monday + 10 * day
  await h.turn(true)
  assert.deepEqual((await h.list()).map((f) => f.id), [all.recent])
  assert.equal((await h.list(true)).length, 3)
})

describe("nothing of it is left once it is forgotten or deleted", { tags: ["memory.forget"] }, () => {
  for (const restart of [false, true]) test(`by the words that it is from, by what it says itself, and by the answer that saved it${restart ? ", also after a restart" : ""}`, async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id)
    const said = await h.say(chat, "say Good luck with your walnut allergy test. My walnut allergy test is on Friday. The release is on Monday."), other = await h.say(chat, "say Water the garden, then the hedge, then the lawn. Call the plumber. Ask about the visa.")
    const from = h.save({ message: said.asked, quote: "walnut allergy test is on Friday", what: "The result from the doctor", look: "Ask how it went" }) // in other words
    const says = h.save({ message: other.asked, quote: "Water the garden", what: "Whether the walnut allergy is gone" })
    const made = h.save({ message: other.asked, quote: "Call the plumber", what: "How they feel on Friday", made: said.answer })
    const stays = h.save({ message: other.asked, quote: "about the visa" })
    const memory = await h.remember("Has a walnut allergy test")
    if (restart) await h.restart()
    const forget = await h.forget(memory)
    assert.deepEqual((await h.list(true)).map((f) => f.id), [stays])
    for (const word of ["walnut", "doctor", "how they feel"]) assert.deepEqual(h.holds(word), [])
    assert.throws(() => h.save({ message: said.asked, quote: "walnut allergy test is on Friday" }), /Nobody said that/)
    await h.undo(forget)
    assert.deepEqual((await h.list()).map((f) => f.id).sort(), [from, says, made, stays].sort())
  })

  test("only what was noted later goes, if only that comes from there", async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), one = await h.say(chat, "The release is on Friday"), two = await h.say(chat, "My knee surgery is on the same day")
    const id = h.save({ message: one.asked, quote: "The release", at: "2027-01-08T15:00" })
    h.note(id, { known: "They are in hospital then", look: "Tell them in the evening", from: [two.asked] })
    const forget = await h.forget(await h.remember("Has a knee surgery"))
    const [f] = await h.list()
    assert.deepEqual([f!.what, f!.known, f!.look, f!.next, h.holds("hospital")], ["The release", "", "", ms("2027-01-08T20:00:00Z"), []])
    await h.undo(forget)
    assert.equal((await h.list())[0]!.known, "They are in hospital then")
  })

  test("a day and words that came later go too, and it is as it was at the beginning", async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), one = await h.say(chat, "The release is on Friday"), two = await h.say(chat, "Because of my knee surgery it moves to Monday")
    const id = h.save({ message: one.asked, quote: "The release", at: "2027-01-08" }), before = (await h.list())[0]!
    h.note(id, { what: "The release after the hospital", at: "2027-01-11", until: "2027-01-12", from: [two.asked] })
    const moved = (await h.list())[0]!, forget = await h.forget(await h.remember("Has a knee surgery"))
    assert.deepEqual({ ...(await h.list())[0]!, version: 0 }, { ...before, look: "", version: 0 })
    assert.deepEqual(h.holds("hospital"), [])
    await h.undo(forget)
    assert.deepEqual({ ...(await h.list())[0]!, version: 0 }, { ...moved, version: 0 })
  })

  test("one that has another name since then goes by the words that it began with", async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), one = await h.say(chat, "Ask me on Friday how it went"), two = await h.say(chat, "The doctor calls on that day")
    const id = h.save({ message: one.asked, quote: "Ask me on Friday", what: "The walnut allergy test" })
    h.note(id, { what: "The result", from: [two.asked] })
    const walnut = await h.remember("Has a walnut allergy"), garden = await h.remember("Has a greenhouse full of orchids"), first = await h.forget(walnut)
    assert.deepEqual([await h.list(true), h.holds("walnut")], [[], []])
    await h.undo(first)
    assert.equal((await h.list())[0]!.what, "The result")
    // What it is called since then is forgotten while it has its first name.
    h.note(id, { what: "The orchids in the greenhouse", from: [two.asked] })
    const doctor = await h.forget(await h.remember("The doctor calls"))
    assert.equal((await h.list())[0]!.what, "The walnut allergy test")
    await h.forget(garden)
    await h.undo(doctor)
    assert.deepEqual([(await h.list())[0]!.what, h.holds("orchids")], ["The walnut allergy test", []])
  })

  test("without its notes it is due as if they had never been, and what was looked at isn't due again at once", async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), other = await h.a.chat(h.ana, h.bot.id), one = await h.say(chat, "I wait for the release"), two = await h.say(other, "The plumber said so"), f = { message: one.asked, quote: "wait for the release", made: "a" }
    const told = h.save({ ...f, until: "2027-01-31" }), waits = h.save(f), early = h.save({ ...f, at: "2027-01-08T15:00" }), done = h.save(f)
    h.note(early, { at: "2027-01-07", from: [two.asked] })
    h.note(done, { known: "Soon", from: [two.asked] })
    h.clock.now = ms("2027-01-07T14:00:00Z")
    h.looked(told, { came: "told", told: "Half of it is out", again: ms("2027-01-09T14:00:00Z"), from: [two.asked] })
    for (const id of [waits, early]) h.looked(id, { came: "waits", known: "Not yet", again: ms("2027-01-09T14:00:00Z"), from: [two.asked] })
    h.resolve(done)
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${other}`)
    const next = new Map((await h.list()).map((f) => [f.id, f.next]))
    assert.deepEqual([told, waits, early].map((id) => new Date(next.get(id)!).toISOString()), ["2027-01-31T14:00:00.000Z", "2027-01-14T14:00:00.000Z", "2027-01-08T20:00:00.000Z"])
    assert.equal(h.a.db(h.ana).prepare("SELECT next FROM follows WHERE id = ?").get(done)!.next, null)
  })

  test("one doesn't come back if the answer that saved it was deleted since", async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), other = await h.a.chat(h.ana, h.bot.id), one = await h.say(chat, "My walnut allergy test is on Friday"), two = await h.say(other, "say Noted"), f = { message: one.asked, quote: "walnut allergy test" }
    h.save({ ...f, made: two.answer })
    const forget = await h.forget(await h.remember("Has a walnut allergy"))
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${other}`)
    await h.undo(forget)
    assert.deepEqual(await h.list(true), [])
  })

  test("notes that are newer than a forget stay when it is taken back, and another sentence of the same message counts too", async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), one = await h.say(chat, "The release is on Friday. My knee surgery is that day."), two = await h.say(chat, "The plumber comes too")
    const id = h.save({ message: one.asked, quote: "The release is on Friday" })
    h.note(id, { known: "They are in hospital then", from: [one.asked] })
    const forget = await h.forget(await h.remember("Has a knee surgery"))
    assert.equal((await h.list())[0]!.known, "")
    h.note(id, { known: "They are home", from: [two.asked] })
    await h.undo(forget)
    assert.equal((await h.list())[0]!.known, "They are home")
  })

  test("one comes back without its notes if only those are forgotten since, or if what they are from was deleted", async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), other = await h.a.chat(h.ana, h.bot.id), one = await h.say(chat, "My walnut allergy test is on Friday"), two = await h.say(other, "The plumber comes on that day")
    const a = h.save({ message: one.asked, quote: "walnut allergy test", what: "The result", made: "a" }), b = h.save({ message: one.asked, quote: "walnut allergy test", what: "The bill", made: "a" })
    h.note(a, { known: "They go by bike to the harbor clinic", from: [] })
    h.note(b, { known: "Somebody else is there then", from: [two.asked] })
    const first = await h.forget(await h.remember("Has a walnut allergy")), second = await h.a.call(h.ana, "DELETE", `${h.at}/memory/${await h.remember("Goes to the harbor clinic by bike")}`)
    assert.equal(second.status, 200)
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${other}`)
    await h.undo(first)
    assert.deepEqual(new Map((await h.list()).map((f) => [f.id, f.known])), new Map([[a, ""], [b, ""]]))
    assert.deepEqual([h.holds("clinic"), h.holds("somebody")], [[], []])
    await h.undo(second.body.forget)
    assert.equal((await h.list()).find((f) => f.id === a)!.known, "They go by bike to the harbor clinic")
  })

  test("an answer that is still being written doesn't keep it away when it has nothing to do with it", async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), other = await h.a.chat(h.ana, h.bot.id), { asked } = await h.say(other, "say Water the garden."), walnut = await h.remember("Has a walnut allergy"), bike = await h.remember("Owns a red bicycle")
    await h.a.send(h.ana, chat, "slow one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty")
    const writing = (await h.a.messages(h.ana, chat)).at(-1)!
    const id = h.save({ message: asked, quote: "Water the garden", what: "Whether the walnut allergy is gone", made: writing.id }), first = await h.forget(walnut)
    await h.forget(bike)
    await h.undo(first)
    assert.deepEqual((await h.list()).map((f) => f.id), [id])
    await h.a.answered(h.ana, chat)
    assert.deepEqual((await h.list()).map((f) => f.id), [id])
  })

  test("an answer that is deleted takes what it saved about another chat", async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), other = await h.a.chat(h.ana, h.bot.id), one = await h.say(chat, "The release"), two = await h.say(other, "say Noted")
    h.save({ message: one.asked, quote: "The release", made: two.answer })
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${other}`)
    assert.deepEqual(await h.list(true), [])
  })

  test("what a later forget is about too stays gone when the first is taken back", async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), { asked } = await h.say(chat, "My walnut allergy test at the Harbor clinic is on Friday")
    h.save({ message: asked, quote: "walnut allergy test at the Harbor clinic", what: "The result" })
    const walnut = await h.remember("Has a walnut allergy"), clinic = await h.remember("Goes to the Harbor clinic")
    const first = await h.forget(walnut), second = await h.forget(clinic)
    await h.undo(first)
    assert.deepEqual(await h.list(true), [])
    await h.undo(second)
    assert.equal((await h.list()).length, 1)
  })

  test("while the answer that saved it is being written, and once it has ended", async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), other = await h.a.chat(h.ana, h.bot.id), { asked } = await h.say(other, "say Water the garden. Call the plumber."), memory = await h.remember("Has a walnut allergy")
    await h.a.send(h.ana, chat, "slow Your walnut allergy again")
    const writing = (await h.a.messages(h.ana, chat)).at(-1)!
    assert.equal(writing.from === "model" && writing.state, "writing")
    h.save({ message: asked, quote: "the garden", what: "How the test went", made: writing.id })
    h.save({ message: asked, quote: "Call the plumber", made: "x" })
    await h.forget(memory)
    await h.a.answered(h.ana, chat)
    assert.deepEqual((await h.list(true)).map((f) => f.what), ["The release"])
  })

  test("a chat that is deleted takes what is from it", async (t) => {
    const h = await home(t), chat = await h.a.chat(h.ana, h.bot.id), other = await h.a.chat(h.ana, h.bot.id), one = await h.say(chat, "The visa is on Friday"), two = await h.say(other, "The release is on Friday")
    h.save({ message: one.asked, quote: "The visa", what: "The visa" })
    const id = h.save({ message: two.asked, quote: "The release" })
    h.note(id, { known: "The visa is the same day", from: [one.asked] })
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${chat}`)
    assert.deepEqual([(await h.list(true)).map((f) => [f.id, f.known]), h.holds("visa")], [[[id, ""]], []])
  })
})
