// Skills in a task, and what is worth keeping of one that is done.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import type { Message, Skill, Task } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { app } from "./app.ts"

async function home(t: TestContext) {
  const calls: string[] = []
  const a = await app(t, { memory: true, tools: [{ name: "note", description: "Writes something down.", work: true, input: { type: "object", properties: {} }, async run() { calls.push("note"); return { text: "noted" } } }] })
  const ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern").id, chat = await a.chat(ana, bot)
  const add = async (name: string): Promise<Skill> => (await a.ok(ana, "POST", "/v1/skills", { id: randomUUID(), bots: [bot], name, description: `For ${name}`, instructions: `Do ${name} with care.` })).skill
  const get = async (id: string): Promise<{ task: Task }> => (await a.ok(ana, "GET", `/v1/chats/${id}`)).chat
  const start = async (goal: string, more: object = {}): Promise<string> => { const id = randomUUID(); await a.ok(ana, "POST", "/v1/tasks", { id, from: chat, goal, ...more }); return id }
  const ended = (id: string) => until("the task to end", async () => (await get(id)).task.state === "done")
  const said = async (id: string): Promise<Message[]> => (await a.ok(ana, "GET", `/v1/chats/${id}/messages`)).messages
  return { a, ana, bot, chat, calls, add, get, start, ended, said }
}

describe("skills in a task", { tags: ["skill.use"] }, () => {
  test("it has its bot's list and can open one, and what is picked goes with what it is to do", async (t) => {
    const h = await home(t), s = await h.add("trip-plan")
    await h.add("letters")
    const one = await h.start('use skill 1 {"do":"open","name":"letters"} // say Done', { skills: [s.id] })
    await h.ended(one)
    const [first] = h.a.ai.asked, all = (n: number) => JSON.stringify([h.a.ai.asked.at(n), h.a.ai.notes.at(n)])
    assert.match(first!.system, /# Your skills[^]*- letters: For letters/)
    assert.deepEqual(first!.tools.map((x) => x.name).filter((n) => /skill|memory|remember/.test(n)), ["skill"])
    assert.match(all(0), /Do trip-plan with care/)
    assert.match(all(-1), /Do letters with care/)
    // Another request never sees one that changed, there too.
    await h.a.ok(h.ana, "DELETE", `/v1/skills/${s.id}`)
    await h.a.ok(h.ana, "POST", `/v1/chats/${one}/messages`, { id: randomUUID(), text: "say Thanks" })
    await until("an answer", async () => (await h.said(one)).at(-1)!.text === "Thanks")
    assert.doesNotMatch(all(-1), /trip-plan with care/)
  })

  test("one that the bot starts works with what the person picked for the message that led to it", async (t) => {
    const h = await home(t), names = ["trip-plan", "packing", "letters", "budget", "photos"], all: Skill[] = [], id = randomUUID()
    for (const n of names) all.push(await h.add(n))
    h.a.ai.next.push({ name: "start_task", input: { title: "The trip", goal: "say Planned" } })
    await h.a.ok(h.ana, "POST", `/v1/chats/${h.chat}/messages`, { id, text: "Plan it", skills: all.map((s) => s.id) })
    await until("the task to be done", async () => (await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks[0]?.task.state === "done")
    const asked = h.a.ai.asked.findIndex((r) => r.system.includes("# The task"))
    assert.deepEqual([...h.a.ai.notes[asked]!.join().matchAll(/Do (\S+) with care/g)].map((m) => m[1]), names)
  })

  test("a skill that isn't there starts no task", async (t) => {
    const h = await home(t)
    assert.equal((await h.a.call(h.ana, "POST", "/v1/tasks", { id: randomUUID(), from: h.chat, goal: "say Hello", skills: [randomUUID()] })).status, 409)
    assert.deepEqual((await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks, [])
  })
})

test("a finished task looks back when it is asked to, suggests a skill, and is as done as before", { tags: ["skill.save"] }, async (t) => {
  const h = await home(t), one = await h.start("use note 1 {} // say All noted")
  await h.ended(one)
  const before = await h.said(h.chat), good = { name: "club-notes", description: "Use when the club meets", text: "1. Note who came." }
  assert.ok(!h.a.ai.asked.some((r) => r.tools.some((x) => x.name === "save_skill" || x.name === "remember")))
  await h.a.ok(h.ana, "POST", `/v1/chats/${one}/messages`, { id: randomUUID(), text: `/learn use save_skill 1 ${JSON.stringify(good)}` })
  await until("the card", async () => (await h.said(one)).some((m) => m.from === "model" && m.state === "done" && m.did?.some((d) => d.kind === "skill-card")))
  const asked = h.a.ai.asked.at(-1)!
  assert.deepEqual(["search_memory", "remember", "save_skill"].filter((n) => !asked.tools.some((x) => x.name === n)), [])
  assert.match(h.a.ai.notes.at(-1)!.join(), /With \/learn the person asks/)
  await h.ended(one)
  assert.deepEqual([(await h.said(h.chat)).length, h.calls], [before.length, ["note"]], "nothing more is reported, and nothing is done again")
  const card = (await h.said(one)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).find((d) => d.kind === "skill-card")!
  await h.a.ok(h.ana, "POST", `/v1/skill-cards/${card.id}`, { answer: "done" })
  assert.deepEqual((await h.a.ok(h.ana, "GET", "/v1/skills")).skills.map((s: Skill) => [s.name, s.bots]), [["club-notes", [h.bot]]])
})
