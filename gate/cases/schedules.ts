import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import { model } from "../../packages/server/test/app.ts"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people), soon = "2100-01-01T09:00"
/** The addresses that everyone asks for in the marker search. */
export const reads = (): string[] => ["/v1/schedules", "/v1/schedules?all=true", "/v1/inbox"]

/** One reminder of each person, with a marker in it. */
async function set(h: Household): Promise<Map<string, string>> {
  const all = new Map<string, string>()
  for (const p of own(h)) all.set(p.name, (await h.ok(p.key, "POST", "/v1/schedules", { id: randomUUID(), bot: p.bot, words: h.mark(p.name, "reminder"), at: soon, zone: "Europe/Lisbon", repeat: { unit: "day" } })).schedule.id)
  return all
}
const seen = async (h: Household) => JSON.stringify(await Promise.all(own(h).map((p) => h.ok(p.key, "GET", "/v1/schedules?all=true"))))
/** Another person's reads like one that doesn't exist, whatever is tried with it. */
async function closed(h: Household, method: string, rest: string, body?: unknown): Promise<void> {
  const all = await set(h), before = await seen(h)
  await others(h, (me, them) => h.same(me.key, method, `/v1/schedules/${all.get(them.name)!}${rest}`, `/v1/schedules/${h.madeUp}${rest}`, body))
  for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, method, `/v1/schedules/${all.get(h.people.ana.name)!}${rest}`, body)).status, 401)
  assert.equal(await seen(h), before)
}

export const cases: Cases = {
  "schedules": async (h) => {
    const all = await set(h)
    for (const p of own(h)) { const ids = (await h.ok(p.key, "GET", "/v1/schedules")).schedules.map((s: any) => s.id); for (const [name, id] of all) assert.equal(ids.includes(id), name === p.name) }
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/schedules")).status, 401)
  },
  "schedule-set": async (h) => {
    await set(h)
    const before = await seen(h), one = { words: "Let me in", at: soon, zone: "Europe/Lisbon" }
    await others(h, async (me, them) => {
      // Neither with their bot nor in a chat of theirs.
      assert.deepEqual(await h.call(me.key, "POST", "/v1/schedules", { id: randomUUID(), bot: them.bot, ...one }), { status: 404, body: { error: "not found" } })
      assert.deepEqual(await h.call(me.key, "POST", "/v1/schedules", { id: randomUUID(), bot: me.bot, chat: them.chat, ...one }), { status: 404, body: { error: "not found" } })
      // Nor does their bot act on what comes of it.
      assert.deepEqual(await h.call(me.key, "POST", "/v1/schedules", { id: randomUUID(), bot: me.bot, ...one, job: { title: "Let me in", act: "Tell me", by: them.bot, model } }), { status: 404, body: { error: "not found" } })
      const inTheirs = (repository: string) => h.call(me.key, "POST", "/v1/schedules", { id: randomUUID(), bot: me.bot, ...one, job: { title: "Let me in", repository, model } })
      assert.deepEqual(await inTheirs(them.repository), await inTheirs(h.madeUp)) // it reads as one that doesn't exist
      assert.equal((await inTheirs(them.repository)).status, 409)
    })
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "POST", "/v1/schedules", { id: randomUUID(), bot: h.people.ana.bot, ...one })).status, 401)
    assert.equal(await seen(h), before)
    // All of them have one at the same moment, with the same ID. Each gets their own, and nobody's device hears of another's.
    const id = randomUUID(), at = new Date(Math.ceil((Date.now() + 30_000) / 60_000) * 60_000).toISOString().slice(0, 16), words = new Map<string, string>()
    for (const p of own(h)) {
      await h.ok(p.key, "PUT", "/v1/notices/device", { id: randomUUID(), transport: "test", address: `to:${p.name}`, preview: true })
      words.set(p.name, h.mark(p.name, "reminder that comes"))
      await h.ok(p.key, "POST", "/v1/schedules", { id, bot: p.bot, words: words.get(p.name), at, zone: "UTC" })
    }
    await until("all of them", () => own(h).every((p) => h.told.some((x) => x.person === p.name && x.text.includes(words.get(p.name)!))), 120_000)
    await others(h, async (me, them) => {
      assert.ok(!h.told.some((x) => x.person === me.name && x.text.includes(words.get(them.name)!)))
      assert.ok(!JSON.stringify(await h.ok(me.key, "GET", `/v1/chats/${me.botChat}/messages`)).includes(words.get(them.name)!))
    })
  },
  "schedule": (h) => closed(h, "GET", ""),
  "schedule-change": (h) => closed(h, "PATCH", "", { words: "Changed" }),
  "schedule-turn": async (h) => { await closed(h, "POST", "/turn", { what: "cancel" }); await closed(h, "POST", "/turn", { what: "try" }) },
  "schedule-answer": (h) => closed(h, "POST", "/answer", { answer: "declined" }),
  "schedule-undo": (h) => closed(h, "POST", "/undo"),
  "schedule-done": (h) => closed(h, "POST", "/done", { due: 1 }),
  "schedule-put-off": (h) => closed(h, "POST", "/put-off", { at: Date.now() + 60_000 }),
  "inbox": async (h) => {
    // All of them have a scheduled task at the same moment, with the same ID. Each gets their own run, and nobody can open another's.
    const id = randomUUID(), at = new Date(Math.ceil((Date.now() + 30_000) / 60_000) * 60_000).toISOString().slice(0, 16), words = new Map<string, string>(), read = async (key: string) => (await h.ok(key, "GET", "/v1/inbox")).runs
    for (const p of own(h)) {
      words.set(p.name, h.mark(p.name, "scheduled task"))
      await h.ok(p.key, "POST", "/v1/schedules", { id, bot: p.bot, words: `say ${words.get(p.name)}`, at, zone: "UTC", job: { title: words.get(p.name), act: words.get(p.name), model } })
    }
    await until("all of them", async () => (await Promise.all(own(h).map((p) => read(p.key)))).every((runs) => runs.some((r: any) => r.schedule === id && r.chat.doing === "nothing")), 120_000)
    const runs = new Map(await Promise.all(own(h).map(async (p) => [p.name, (await read(p.key)).filter((r: any) => r.schedule === id)] as const)))
    for (const p of own(h)) assert.deepEqual(runs.get(p.name).map((r: any) => r.chat.title), [words.get(p.name)])
    await others(h, async (me, them) => {
      assert.ok(!JSON.stringify([await read(me.key), await h.ok(me.key, "GET", "/v1/chats"), await h.ok(me.key, "GET", "/v1/tasks")]).includes(words.get(them.name)!))
      await h.same(me.key, "GET", `/v1/chats/${runs.get(them.name)[0].chat.id}/messages`, `/v1/chats/${h.madeUp}/messages`)
    })
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/inbox")).status, 401)
  },
  "schedule-fails": async (h) => {
    const fails = { ana: 1, ben: 7, gia: null } as const
    for (const p of own(h)) await h.ok(p.key, "PUT", "/v1/schedules/fails", { fails: fails[p.name as keyof typeof fails] })
    for (const p of own(h)) assert.equal((await h.ok(p.key, "GET", "/v1/schedules")).fails, fails[p.name as keyof typeof fails])
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "PUT", "/v1/schedules/fails", { fails: 1 })).status, 401)
  },
  "zone": async (h) => {
    const zones = { ana: "Europe/Lisbon", ben: "Asia/Tokyo", gia: "America/New_York" } as const
    for (const p of own(h)) await h.ok(p.key, "PUT", "/v1/zone", { zone: zones[p.name as keyof typeof zones] })
    for (const p of own(h)) assert.equal((await h.ok(p.key, "GET", "/v1/schedules")).zone.own, zones[p.name as keyof typeof zones])
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "PUT", "/v1/zone", { zone: "UTC" })).status, 401)
  },
}
