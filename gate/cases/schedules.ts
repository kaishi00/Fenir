import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people), soon = "2100-01-01T09:00"
/** The addresses that everyone asks for in the marker search. */
export const reads = (): string[] => ["/v1/schedules", "/v1/schedules?all=true"]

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
  "schedule-turn": (h) => closed(h, "POST", "/turn", { what: "cancel" }),
  "schedule-answer": (h) => closed(h, "POST", "/answer", { answer: "declined" }),
  "schedule-undo": (h) => closed(h, "POST", "/undo"),
  "schedule-done": (h) => closed(h, "POST", "/done", { due: 1 }),
  "schedule-put-off": (h) => closed(h, "POST", "/put-off", { at: Date.now() + 60_000 }),
  "zone": async (h) => {
    const zones = { ana: "Europe/Lisbon", ben: "Asia/Tokyo", gia: "America/New_York" } as const
    for (const p of own(h)) await h.ok(p.key, "PUT", "/v1/zone", { zone: zones[p.name as keyof typeof zones] })
    for (const p of own(h)) assert.equal((await h.ok(p.key, "GET", "/v1/schedules")).zone.own, zones[p.name as keyof typeof zones])
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "PUT", "/v1/zone", { zone: "UTC" })).status, 401)
  },
}
