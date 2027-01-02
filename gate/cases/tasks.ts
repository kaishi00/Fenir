import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import { model } from "../../packages/server/test/app.ts"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people)
/** The addresses that everyone asks for in the marker search. */
export const reads = (): string[] => ["/v1/tasks", "/v1/tasks?words=mark", "/v1/tasks?open=true"]

/** A chat of each person with a task that still runs in it. */
async function started(h: Household): Promise<Map<string, { chat: string; task: string }>> {
  const all = new Map<string, { chat: string; task: string }>()
  for (const p of own(h)) {
    const { chat } = await h.ok(p.key, "POST", "/v1/chats", { id: randomUUID(), bot: p.bot, model }), { chat: task } = await h.ok(p.key, "POST", "/v1/tasks", { id: randomUUID(), from: chat.id, goal: "hang", title: `Of ${p.name}` })
    all.set(p.name, { chat: chat.id, task: task.id })
    await until("it to run", async () => (await h.ok(p.key, "GET", `/v1/chats/${task.id}`)).chat.doing === "thinking")
  }
  return all
}
/** Or the next case would wait for them. */
async function ended(h: Household, all: Map<string, { chat: string }>): Promise<void> { for (const p of own(h)) await h.ok(p.key, "DELETE", `/v1/chats/${all.get(p.name)!.chat}`) }
/** Everyone's own, as each sees it. */
const seen = async (h: Household) => JSON.stringify(await Promise.all(own(h).map((p) => h.ok(p.key, "GET", "/v1/tasks"))))
/** Each task is one of a group from here on. */
const grouped = (h: Household, all: Map<string, { chat: string; task: string }>) => new Map(own(h).map((p) => {
  const { chat, task } = all.get(p.name)!, id = randomUUID(), db = h.server.space(h.server.access(p.id, h.server.personalSpace(p.id)))
  db.prepare("INSERT INTO together (id, chat, next) VALUES (?, ?, 'Tell them')").run(id, chat)
  db.prepare("UPDATE tasks SET together = ? WHERE chat = ?").run(id, task)
  return [p.name, id]
}))
/** Another person's task reads like one that doesn't exist, whatever is tried with it. */
async function closed(h: Household, method: string, rest: string, body?: unknown): Promise<void> {
  const all = await started(h), before = await seen(h)
  await others(h, (me, them) => h.same(me.key, method, `/v1/tasks/${all.get(them.name)!.task}${rest}`, `/v1/tasks/${h.madeUp}${rest}`, body))
  for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, method, `/v1/tasks/${all.get(h.people.ana.name)!.task}${rest}`, body)).status, 401)
  assert.equal(await seen(h), before)
  await ended(h, all)
}

export const cases: Cases = {
  "tasks": async (h) => {
    const all = await started(h)
    for (const p of own(h)) assert.deepEqual((await h.ok(p.key, "GET", "/v1/tasks")).tasks.map((c: any) => c.id), [all.get(p.name)!.task])
    // Asking for what is in another's chat, or of their bot, finds nothing.
    await others(h, async (me, them) => {
      for (const q of [`from=${all.get(them.name)!.chat}`, `bot=${them.bot}`, `words=${encodeURIComponent(`Of ${them.name}`)}`]) assert.deepEqual((await h.ok(me.key, "GET", `/v1/tasks?${q}`)).tasks, [])
      const at = all.get(them.name)!.task
      for (const [method, rest, body] of [["GET", ""], ["GET", "/messages"], ["DELETE", ""], ["POST", "/messages", { id: randomUUID(), text: "say Let me in" }]] as const) await h.same(me.key, method, `/v1/chats/${at}${rest}`, `/v1/chats/${h.madeUp}${rest}`, body)
    })
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/tasks")).status, 401)
    await ended(h, all)
  },
  "task-start": async (h) => {
    const all = await started(h), before = await seen(h), asked = h.asked().length
    await others(h, async (me, them) => {
      for (const from of [all.get(them.name)!.chat, them.botChat, h.madeUp]) assert.deepEqual(await h.call(me.key, "POST", "/v1/tasks", { id: randomUUID(), from, goal: "say Let me in" }), { status: 404, body: { error: "not found" } })
    })
    // Nor does a skill of somebody else's go with a task in one's own chat.
    await others(h, async (me, them) => {
      const [theirs, none] = await Promise.all([them.skill, h.madeUp].map((skill) => h.call(me.key, "POST", "/v1/tasks", { id: randomUUID(), from: me.chat, goal: "say With theirs", skills: [skill] })))
      assert.equal(theirs!.status, 409)
      assert.deepEqual(theirs, none)
    })
    assert.deepEqual([await seen(h), h.asked().length], [before, asked])
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "POST", "/v1/tasks", { id: randomUUID(), from: h.people.ana.chat, goal: "say Hello" })).status, 401)
    // As many as run at once of one person's keep nobody else waiting.
    const { ana, ben } = h.people
    for (let i = 0; i < 8; i++) await h.ok(ana.key, "POST", "/v1/tasks", { id: randomUUID(), from: all.get(ana.name)!.chat, goal: "hang" })
    const { chat } = await h.ok(ben.key, "POST", "/v1/tasks", { id: randomUUID(), from: all.get(ben.name)!.chat, goal: "say Mine" })
    await until("Ben's", async () => (await h.ok(ben.key, "GET", `/v1/chats/${chat.id}`)).chat.task.state === "done")
    await ended(h, all)
  },
  "tasks-at-once": async (h) => {
    const n = async () => await Promise.all(own(h).map(async (p) => (await h.ok(p.key, "GET", "/v1/tasks")).atOnce)), before = await n(), [me] = own(h)
    await h.ok(me!.key, "PUT", "/v1/tasks/at-once", { n: 7 })
    assert.deepEqual(await n(), [7, ...before.slice(1)]) // each has their own
    await h.ok(me!.key, "PUT", "/v1/tasks/at-once", { n: before[0] })
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "PUT", "/v1/tasks/at-once", { n: 1 })).status, 401)
  },
  "tasks-budget": async (h) => {
    const all = await started(h), now = async () => await Promise.all(own(h).map(async (p) => { const x = await h.ok(p.key, "GET", "/v1/tasks"); return [x.budget, x.tasks[0].task.most] })), before = await now(), [me] = own(h)
    await h.ok(me!.key, "PATCH", "/v1/tasks/budget", { one: 5000, together: null })
    assert.deepEqual(await now(), [[{ one: 5000, together: null }, 5000], ...before.slice(1)]) // each has their own, and so have their tasks
    await h.ok(me!.key, "PATCH", "/v1/tasks/budget", before[0]![0])
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "PATCH", "/v1/tasks/budget", { one: null })).status, 401)
    assert.deepEqual(await now(), before)
    await ended(h, all)
  },
  "task-change": (h) => closed(h, "PATCH", "", { most: 1000 }),
  "task-stop": (h) => closed(h, "POST", "/stop"),
  "task-without": (h) => closed(h, "POST", "/without"),
  "task-begin": (h) => closed(h, "POST", "/begin"),
  "task-history": (h) => closed(h, "GET", "/history"),
  "group-send": async (h) => {
    const all = await started(h), groups = grouped(h, all), before = await seen(h), at = (group: string) => `/v1/groups/${group}/messages`
    // Neither to another's group, nor to another's task by way of one's own. If one of them isn't theirs, nobody gets it.
    await others(h, async (me, them) => {
      const mine = all.get(me.name)!.task, theirs = all.get(them.name)!.task, send = (group: string, ...to: string[]) => h.call(me.key, "POST", at(group), { text: "Let me in", to: to.map((task) => ({ task, id: randomUUID() })) })
      for (const r of [await send(groups.get(them.name)!, theirs), await send(groups.get(them.name)!, mine), await send(groups.get(me.name)!, theirs), await send(groups.get(me.name)!, mine, theirs), await send(h.madeUp, h.madeUp)]) assert.deepEqual(r, { status: 404, body: { error: "not found" } })
    })
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "POST", at(groups.get(h.people.ana.name)!), { text: "Let me in", to: [{ task: all.get(h.people.ana.name)!.task, id: randomUUID() }] })).status, 401)
    assert.equal(await seen(h), before)
    for (const p of own(h)) assert.equal((await h.ok(p.key, "POST", at(groups.get(p.name)!), { text: "Go on", to: [{ task: all.get(p.name)!.task, id: randomUUID() }] })).messages.length, 1)
    await ended(h, all)
  },
  "group": async (h) => {
    const all = await started(h), groups = grouped(h, all)
    for (const p of own(h)) { const r = await h.ok(p.key, "GET", `/v1/groups/${groups.get(p.name)}`); assert.deepEqual([r.group.tasks, r.told], [[all.get(p.name)!.task], []]) }
    await others(h, (me, them) => h.same(me.key, "GET", `/v1/groups/${groups.get(them.name)}`, `/v1/groups/${h.madeUp}`))
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", `/v1/groups/${groups.get(h.people.ana.name)}`)).status, 401)
    await ended(h, all)
  },
  "group-change": async (h) => {
    const all = await started(h), groups = grouped(h, all)
    for (const p of own(h)) {
      const { task } = all.get(p.name)!, id = groups.get(p.name)!
      assert.deepEqual((await h.ok(p.key, "PATCH", `/v1/groups/${id}`, { most: 1_000_000 })).group.tasks, [task])
    }
    const before = await seen(h)
    await others(h, (me, them) => h.same(me.key, "PATCH", `/v1/groups/${groups.get(them.name)}`, `/v1/groups/${h.madeUp}`, { most: 5000 }))
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "PATCH", `/v1/groups/${groups.get(h.people.ana.name)}`, { most: 5000 })).status, 401)
    for (const p of own(h)) assert.equal((await h.ok(p.key, "PATCH", `/v1/groups/${groups.get(p.name)}`, { most: 1_000_000 })).group.from, all.get(p.name)!.chat)
    assert.equal(await seen(h), before)
    await ended(h, all)
  },
}
