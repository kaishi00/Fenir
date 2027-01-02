// Two people's bots look at what is due at the same moment: neither gets, tells or starts anything of the other's.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { until } from "../packages/runner/test/helpers.ts"
import { app } from "../packages/server/test/app.ts"
import { dueIn } from "../packages/server/test/standin.ts"

test("a bot that looks by itself has only what is its own person's", async (t) => {
  const clock = { now: Date.parse("2027-01-04T10:00:00Z") }, codes = new Map<string, string>(), refused: string[] = [], set = new Map<string, string>(), names = ["Ana", "Ben"]
  const mark = (name: string) => `${name.toUpperCase()}-SECRET`
  const a = await app(t, { more: [{ id: "mid", name: "Mid", context: 32_000, efforts: [] }], memory: true, now: () => clock.now, clockEveryMs: 20, looks: async (r) => {
    const all = JSON.stringify(r), own = names.find((n) => all.includes(mark(n)))!, last = r.messages.at(-1)!
    assert.ok(!names.some((n) => n !== own && all.includes(mark(n))), "what is due of somebody else")
    codes.set(own, dueIn(r)[0]!)
    await until("both to look", () => codes.size === 2)
    const other = codes.get(names.find((n) => n !== own)!)!
    if (last.from !== "tool") return { name: "start_help", input: { code: other, title: "Theirs", goal: "say Theirs" } }
    if (last.name === "start_help" && /no "f-/.test(last.text)) { refused.push(own); return { name: "finish", input: { items: [{ code: other, now: "closed" }] } } }
    if (last.name === "finish") { refused.push(own); return { name: "reminder", input: { do: "cancel", code: `r-${set.get(names.find((n) => n !== own)!)!.slice(0, 8)}` } } }
    if (last.name === "reminder" && /no such reminder/.test(last.text)) { refused.push(own); return { name: "start_help", input: { code: codes.get(own)!, title: `Task ${mark(own)}`, goal: `say ${mark(own)}` } } }
    return { name: "finish", input: { message: `Told ${mark(own)}`, items: [{ code: codes.get(own)!, now: "closed", told: mark(own), news: "new" }] } }
  } })
  const people = await Promise.all(names.map(async (name, n) => {
    const d = a.person(name, n ? "member" : "owner"), bot = (await a.bots(d))[0]!.id, home = (await a.ok(d, "GET", "/v1/chats")).chats.find((c: { kind: string }) => c.kind === "bot-chat").id as string
    return { name, d, bot, home }
  }))
  for (const p of people) {
    await a.ok(p.d, "PATCH", `/v1/bots/${p.bot}`, { model: { account: "stand-in", model: "mid" } })
    await a.ok(p.d, "PUT", "/v1/zone", { zone: "UTC" })
    await a.ok(p.d, "PUT", `/v1/bots/${p.bot}/follows`, { on: true })
    a.ai.next.push({ name: "come_back", input: { do: "note", what: `Look ${mark(p.name)}`, at: "2027-01-05T09:00" } })
    await a.send(p.d, p.home, `say ${mark(p.name)}`)
    await a.answered(p.d, p.home)
    set.set(p.name, randomUUID())
    await a.ok(p.d, "POST", "/v1/schedules", { id: set.get(p.name), bot: p.bot, chat: p.home, words: `Look ${mark(p.name)}`, at: "2027-01-09T09:00", zone: "UTC", repeat: null, missed: "once", job: null })
  }
  clock.now = Date.parse("2027-01-05T09:00:00Z")
  for (const p of people) await until("what it tells", async () => (await a.messages(p.d, p.home)).some((m) => m.from === "fenir" && m.card?.kind === "followed"))
  assert.deepEqual(refused.sort(), ["Ana", "Ana", "Ana", "Ben", "Ben", "Ben"])
  for (const p of people) assert.deepEqual((await a.ok(p.d, "GET", "/v1/schedules")).schedules.map((s: { id: string; state: string }) => [s.id, s.state]), [[set.get(p.name), "on"]])
  for (const [n, p] of people.entries()) {
    const other = people[1 - n]!, db = a.db(p.d), wake = db.prepare("SELECT chat FROM wakes").get()!.chat as string
    const mine = JSON.stringify([await a.fresh(p.d), await a.ok(p.d, "GET", "/v1/tasks"), await a.ok(p.d, "GET", `/v1/bots/${p.bot}/follows?all=true`), await a.messages(p.d, wake), db.prepare("SELECT text FROM messages").all()])
    assert.ok(mine.includes(mark(p.name)) && !mine.includes(mark(other.name)))
    // Not even that it looked, and it isn't told that there is such a chat.
    const none = await a.call(other.d, "GET", `/v1/chats/${randomUUID()}/messages`)
    assert.deepEqual(await a.call(other.d, "GET", `/v1/chats/${wake}/messages`), none)
  }
})
