// With "/learn" a bot suggests to save how something was done: only then, only once
// the person agrees, always to be taken back, and nothing of it outlives a forget.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import { describe, test, type TestContext } from "node:test"
import type { Did, Message, Skill } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { rewritten } from "../src/skills/header.ts"
import { fenirSays } from "../src/chats.ts"
import { asksForSkill, learns } from "../src/skills/learn.ts"
import { learnsNow } from "../src/skills/save.ts"
import { shorten } from "../src/shorter.ts"
import { partsOf } from "../src/skills/shown.ts"
import { estimate } from "../src/tokens.ts"
import { app } from "./app.ts"

type Answer = Extract<Message, { from: "model" }>
const asks = "/learn how we do the weekly report", good = { name: "weekly-report", description: "The weekly report for the club", text: "1. Collect the numbers.\n2. Write one page." }
async function home(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const a = await app(t, { memory: true, ...o }), ana = a.person("Ana", "owner"), fern = a.bot(ana, "Fern"), chat = await a.chat(ana, fern.id)
  const say = async (text: string, inChat = chat): Promise<Answer> => { await a.ok(ana, "POST", `/v1/chats/${inChat}/messages`, { id: randomUUID(), text }); return a.answered(ana, inChat) }
  /** Has the bot use the tool, and gives what it heard and what the person sees. */
  const uses = async (input: object, text = asks, inChat = chat, name = "do" in input ? "skill" : "save_skill") => { a.ai.next.push({ name, input }); const m = await say(text, inChat), heard = a.ai.asked.at(-1)!.messages.flatMap((x) => (x.from === "tool" ? [x.text] : [])).at(-1)!; return { m, heard, did: m.did ?? [] } }
  const answer = async (d: Did | undefined, answer: "done" | "declined" = "done"): Promise<Extract<Did, { kind: "skill-card" }>> => (await a.ok(ana, "POST", `/v1/skill-cards/${(d as { id: string }).id}`, { answer })).card
  /** It suggests that, and the person agrees. */
  const keeps = async (input: object, text = asks, inChat = chat) => { const { did, heard } = await uses(input, text, inChat); assert.equal(did.length, 1, heard); return answer(did[0]) }
  const list = async (): Promise<Skill[]> => (await a.ok(ana, "GET", "/v1/skills")).skills
  const whole = async (id: string, version?: number): Promise<string> => (await a.ok(ana, "GET", `/v1/skills/${id}/file?path=SKILL.md${version ? `&version=${version}` : ""}`)).text
  const add = async (name: string, more: object = {}): Promise<Skill> => (await a.ok(ana, "POST", "/v1/skills", { id: randomUUID(), bots: [fern.id], name, description: `For ${name}`, instructions: `Do ${name}.`, ...more })).skill
  const shown = async (inChat = chat): Promise<Did[]> => (await a.messages(ana, inChat)).flatMap((m) => (m.from === "model" ? m.did ?? [] : []))
  return { a, ana, fern, chat, say, uses, answer, keeps, list, whole, add, shown }
}
/** The last request without what the bot said: the stand-in repeats what a tool gave, and what a person has seen stays. */
const all = (h: { a: Awaited<ReturnType<typeof home>>["a"] }) => { const r = h.a.ai.asked.at(-1)!; return JSON.stringify([r.system, r.messages.map((m) => (m.from === "model" ? null : m)), h.a.ai.notes.at(-1)]) }

test("another text in a header keeps all else that it says", () => {
  const file = "---\nname: x\ndescription: >\n  long\n  one\nlicense: MIT\nmetadata:\n  description: inner\n---\nOld"
  assert.equal(rewritten(file, { description: "New: one" }, "Text"), "---\nname: x\ndescription: \"New: one\"\nlicense: MIT\nmetadata:\n  description: inner\n---\n\nText\n")
  assert.equal(rewritten(file, {}, "Text"), `${file.slice(0, -3)}\nText\n`)
})

describe("a bot looks back and suggests a skill", { tags: ["skill.save"] }, () => {
  test("only the message that asks for it carries anything about that", async (t) => {
    const h = await home(t), last = () => h.a.ai.asked.at(-1)!, about = () => [last().tools.some((x) => x.name === "save_skill"), /With \/learn/.test(JSON.stringify([last().messages, h.a.ai.notes.at(-1)])), last().tools.some((x) => x.name === "skill")]
    await h.say("How do I /learn to swim?")
    assert.deepEqual(about(), [false, false, false])
    const before = last().system
    await h.say("/learn")
    assert.deepEqual(about(), [true, true, false])
    assert.equal(last().system, before)
    assert.ok(estimate(JSON.stringify(last().tools.find((x) => x.name === "save_skill"))) <= 350)
    await h.say("Thanks")
    assert.deepEqual(about(), [false, false, false])
    assert.match((await h.uses(good, "Do that now")).heard, /no tool/i)
    assert.deepEqual(await h.list(), [])
    assert.deepEqual(["/learn", " /Learn it", "/learned", "learn", "a /learn"].map(learns), [true, true, false, false, false])
  })

  test("asking for it in one's own words does too, in English and Chinese", async (t) => {
    for (const x of ["Save that as a skill", "Can you turn this into a workflow?", "please make a new skill from what we did", "Update your weekly-report skill: two pages now", "把这个存成技能", "把這個流程記下來", "请保存为一个工作流", "更新一下周报技能", `${"Step. ".repeat(300)}\nSave this as a skill.`]) assert.ok(asksForSkill(x), x)
    for (const x of ["What skill does a carpenter need?", "Remember that I like tea", "Save this file", "Which skills do you have?", "Make dinner. My skill is low", "你有什么技能？", "记住我喜欢喝茶", `${"a ".repeat(400)}save it as a skill${" b".repeat(400)}`]) assert.ok(!asksForSkill(x), x)
    const h = await home(t), note = () => JSON.stringify([h.a.ai.asked.at(-1)!.messages, h.a.ai.notes.at(-1)])
    const { did } = await h.uses(good, "Save that as a skill")
    assert.deepEqual([did[0]!.kind, await h.list()], ["skill-card", []])
    assert.ok(note().includes("If the person asks you here to save") && !note().includes("With /learn"))
    await h.say("Thanks")
    assert.ok(!h.a.ai.asked.at(-1)!.tools.some((x) => x.name === "save_skill"))
    // What a tool or Fenir brings into the chat isn't the person's.
    await h.say("Go on")
    fenirSays(h.a.db(h.ana), h.chat, { kind: "told", from: h.chat }, { now: Date.now(), wakes: true, text: "Save that as a skill" })
    assert.equal(learnsNow(h.a.db(h.ana), h.chat), false)
  })

  test("a /learn that comes while another answer is written changes nothing about that one", async (t) => {
    const h = await home(t, { slowMs: 20 }), post = (text: string) => h.a.ok(h.ana, "POST", `/v1/chats/${h.chat}/messages`, { id: randomUUID(), text })
    h.a.ai.next.push({ name: "search_memory", input: { words: "a" } }, { name: "save_skill", input: good })
    await post("slow What is new, and what else is there to say?")
    await post("/learn")
    await h.a.answered(h.ana, h.chat)
    const asked = h.a.ai.asked.filter((r) => r.messages.findLast((m) => m.from === "person")!.text === "slow What is new, and what else is there to say?")
    assert.ok(asked.length && asked.every((r) => !r.tools.some((x) => x.name === "save_skill")))
    assert.deepEqual((await h.shown()).filter((d) => d.kind === "skill-card"), [])
  })

  test("a /learn that something else steers is still answered as one", async (t) => {
    let go = () => {}
    const held = new Promise<void>((r) => { go = r }), h = await home(t, { tools: [{ name: "note", description: "Writes something down.", input: { type: "object", properties: {} }, run: async () => { await held; return { text: "noted" } } }] })
    const post = (text: string) => h.a.ok(h.ana, "POST", `/v1/chats/${h.chat}/messages`, { id: randomUUID(), text }), saves = () => h.a.ai.asked.at(-1)!.tools.some((x) => x.name === "save_skill"), ends = (text: string) => until("the answer", async () => (await h.a.messages(h.ana, h.chat)).some((m) => m.from === "model" && m.state === "done" && m.text === text))
    h.a.ai.next.push({ name: "note", input: {} })
    await post("/learn how we did this")
    await until("the step", async () => (await h.a.messages(h.ana, h.chat)).some((m) => m.from === "model" && m.work?.now?.tool === "note"))
    await post("say The short way")
    go()
    await ends("The short way")
    assert.deepEqual([saves(), (await h.a.messages(h.ana, h.chat)).map((m) => m.from === "model" && m.state)], [true, [false, "steered", false, "done"]])
    await post("say Thanks")
    await ends("Thanks")
    assert.equal(saves(), false)
  })

  test("a /learn that waits is still one when something else comes to be answered with it", async (t) => {
    const h = await home(t, { slowMs: 20 }), post = (text: string) => h.a.ok(h.ana, "POST", `/v1/chats/${h.chat}/messages`, { id: randomUUID(), text }), about = () => [h.a.ai.asked.at(-1)!.tools.some((x) => x.name === "save_skill"), JSON.stringify([h.a.ai.asked.at(-1)!.messages, h.a.ai.notes.at(-1)]).split("With /learn").length - 1]
    await post("slow What is new, and what else is there to say?")
    await post("/learn")
    fenirSays(h.a.db(h.ana), h.chat, { kind: "then", tasks: [] }, { now: Date.now(), wakes: true, text: "Go on" }) // as when the last of some tasks ends
    await h.a.answered(h.ana, h.chat)
    assert.deepEqual(about(), [true, 1])
    await post("Thanks")
    await h.a.answered(h.ana, h.chat)
    assert.deepEqual(about(), [false, 0])
  })

  test("a long one can be saved, and is changed only once all its parts were read", async (t) => {
    const h = await home(t), long = Array.from({ length: 1800 }, (_, i) => `${i}. Do step ${i} of the work.`).join("\n"), change = { name: "long-work", text: `${long}\nThen rest.` }
    await h.add("long-work", { instructions: long })
    await h.uses({ do: "open", name: "long-work", part: 2 }, "Look")
    assert.match((await h.uses(change)).heard, /all its parts/)
    await h.uses({ do: "open", name: "long-work" }, "Look")
    assert.match((await h.uses(change)).heard, /all its parts/)
    for (let part = 3; part <= partsOf(long).length; part++) await h.uses({ do: "open", name: "long-work", part }, "Go on")
    assert.ok(partsOf(long).length > 2)
    await h.keeps(change)
    assert.match(await h.whole((await h.list())[0]!.id), /Then rest\./)
  })

  test("one that is longer than its model's room is changed once it was read from one end to the other", async (t) => {
    const h = await home(t, { small: 8000 }), long = Array.from({ length: 1200 }, (_, i) => `${i}. Do step ${i} of the work.`).join("\n"), parts = partsOf(long, 1500).length, open = (part: number) => ({ name: "skill", input: { do: "open", name: "long-work", part } }), change = { name: "save_skill", input: { name: "long-work", text: "Do all the steps, then rest." } }
    await h.a.ok(h.ana, "PATCH", `/v1/chats/${h.chat}`, { model: { account: "stand-in", model: "stand-in-small" } })
    await h.add("long-work", { instructions: long })
    assert.ok(estimate(long) > 6000 && parts > 4)
    h.a.ai.next.push(...Array.from({ length: parts - 1 }, (_, i) => open(i + 1)), change, open(parts), change)
    const { did } = await h.say(asks)
    assert.ok(Number(h.a.db(h.ana).prepare("SELECT count(*) AS n FROM shorter").get()!.n), "its first parts are in short by the end")
    assert.equal(did?.filter((d) => d.kind === "skill-card").length, 1) // not before the last part
    // Changed by the person after its first parts were read and put in short: they have to be read again.
    const other = await h.a.chat(h.ana, h.fern.id), [s] = await h.list(), db = h.a.db(h.ana)
    await h.a.ok(h.ana, "PATCH", `/v1/chats/${other}`, { model: { account: "stand-in", model: "stand-in-small" } })
    h.a.ai.next.push(...Array.from({ length: parts - 1 }, (_, i) => open(i + 1)))
    const { id } = await h.say("Look", other)
    await h.a.ok(h.ana, "PUT", `/v1/skills/${s!.id}`, { was: s!.version, name: s!.name, description: s!.description, instructions: `Mind the dog. ${long}` })
    shorten(db, id, { upto: Number(db.prepare("SELECT max(nr) AS nr FROM parts WHERE message = ?").get(id)!.nr), text: "It read most of it." })
    h.a.ai.next.push(open(parts), { ...change, input: { ...change.input, text: "Do them all, then sleep." } })
    assert.equal((await h.say(asks, other)).did?.some((d) => d.kind === "skill-card") ?? false, false)
  })

  test("nothing is saved until the person agrees, and they can take it back", async (t) => {
    const h = await home(t), { heard, did } = await h.uses(good), card = did[0] as Extract<Did, { kind: "skill-card" }>
    assert.match(heard, /Not saved yet: the person sees a card/)
    assert.deepEqual([card.kind, card.what, card.text, card.answer, await h.list()], ["skill-card", "made", good.text, "open", []])
    await h.a.stop()
    await h.a.start()
    assert.deepEqual(await h.answer(card).then((c) => [c.answer, c.version, c.text]), ["done", 1, null])
    const [s] = await h.list()
    assert.deepEqual([s!.id, s!.origin, s!.bot, s!.bots, s!.fits.how], [card.skill, "bot", h.fern.id, [h.fern.id], "ready"])
    for (let i = 0; i < 2; i++) assert.deepEqual(await h.a.ok(h.ana, "POST", `/v1/skills/${s!.id}/undo`, { version: 1 }), { skill: null })
    assert.deepEqual(await h.list(), [])
    assert.deepEqual((await h.shown()).map((d) => d.kind === "skill-card" && [d.name, d.version, d.undone]), [[null, 1, true]])
    await h.say("And now")
    assert.doesNotMatch(all(h), /Collect the numbers/)
  })

  test("a no keeps nothing of it", async (t) => {
    const h = await home(t), no = await h.answer((await h.uses(good)).did[0], "declined")
    assert.deepEqual([no.answer, no.text, no.name, await h.list()], ["declined", null, "weekly-report", []])
  })

  test("what can't be a skill: a password, no description, and a name that is turned off", async (t) => {
    const h = await home(t)
    assert.match((await h.uses({ ...good, text: "The password: hunter2-secret" })).heard, /must stay secret/)
    assert.match((await h.uses({ ...good, description: "" })).heard, /"description"/)
    assert.match((await h.uses({ ...good, name: "!!" })).heard, /"name"/)
    assert.match((await h.uses({ ...good, text: undefined })).heard, /"text"/)
    const s = await h.add("weekly-report")
    await h.a.ok(h.ana, "PATCH", `/v1/skills/${s.id}`, { off: true })
    assert.match((await h.uses(good)).heard, /turned off/)
    assert.equal((await h.list()).length, 1)
  })

  test("much like one it has: it changes that one, or says what is different", async (t) => {
    const h = await home(t)
    await h.keeps(good)
    const near = { ...good, name: "club-report", description: "The report for the club, weekly" }
    assert.match((await h.uses(near)).heard, /much the same work[^]*weekly-report/)
    await h.keeps({ ...near, different: "It is for the board" })
    assert.equal((await h.list()).length, 2)
  })

  test("it changes one that it made, once it has read it, and the old text is in no request", async (t) => {
    const h = await home(t)
    await h.keeps(good)
    const [s] = await h.list(), chat = await h.a.chat(h.ana, h.fern.id), next = { ...good, description: undefined, text: "Only write one page." }
    assert.match((await h.uses(next, asks, chat)).heard, /Open it first/)
    await h.uses({ do: "open", name: "weekly-report" }, "Look at it", chat)
    const card = await h.keeps(next, asks, chat)
    assert.deepEqual([card.skill, card.what, card.version], [s!.id, "changed", 2])
    assert.match(await h.whole(s!.id), /description: "The weekly report for the club"\n---\n\nOnly write one page\.\n$/)
    for (const c of [chat, h.chat]) { await h.say("Go on", c); assert.doesNotMatch(all(h), /Collect the numbers/) }
    await h.a.ok(h.ana, "POST", `/v1/skills/${s!.id}/undo`, { version: 2 })
    assert.match(await h.whole(s!.id), /Collect the numbers/)
    const [now] = await h.list()
    assert.deepEqual([now!.version, now!.origin], [3, "bot"])
    await h.say("Go on", chat)
    assert.doesNotMatch(all(h), /Only write one page/)
    // What came first can't be taken back over what came later.
    assert.equal((await h.a.call(h.ana, "POST", `/v1/skills/${s!.id}/undo`, { version: 1 })).status, 409)
    assert.equal((await h.a.call(h.ana, "POST", `/v1/skills/${s!.id}/undo`, { version: 7 })).status, 404)
  })

  test("once the person changed it, it is theirs: what was saved before can't be undone, and a change can", async (t) => {
    const h = await home(t)
    await h.keeps(good)
    const [s] = await h.list()
    await h.a.ok(h.ana, "PUT", `/v1/skills/${s!.id}`, { was: 1, name: "weekly-report", description: "Mine", instructions: "My way." })
    assert.equal((await h.a.call(h.ana, "POST", `/v1/skills/${s!.id}/undo`, { version: 1 })).status, 409)
    await h.uses({ do: "open", name: "weekly-report" }, "Look")
    const { heard, did } = await h.uses({ ...good, text: "Its way." })
    assert.match(heard, /sees a card/)
    assert.deepEqual(did.map((d) => ({ ...d, id: "" })), [{ kind: "skill-card", id: "", what: "changed", skill: s!.id, name: "weekly-report", description: good.description, text: "Its way.", answer: "open", version: null, undone: false }])
    assert.match(await h.whole(s!.id), /My way/)
    assert.match((await h.uses({ ...good, text: "Its way." })).heard, /has a card for this already/)
    const id = (did[0] as { id: string }).id
    for (let i = 0; i < 2; i++) assert.deepEqual((({ answer, version, text }) => ({ answer, version, text }))((await h.a.ok(h.ana, "POST", `/v1/skill-cards/${id}`, { answer: i ? "declined" : "done" })).card), { answer: "done", version: 3, text: null })
    assert.match(await h.whole(s!.id), /Its way/)
    assert.equal((await h.list())[0]!.origin, "written")
    await h.a.ok(h.ana, "POST", `/v1/skills/${s!.id}/undo`, { version: 3 })
    assert.match(await h.whole(s!.id), /My way/)
    assert.equal((await h.shown()).findLast((d) => d.kind === "skill-card")!.undone, true)
  })

  test("a card always comes to an end, and one that nobody could see is in nobody's way", async (t) => {
    const h = await home(t), s = await h.add("letters"), save = { ...good, name: "letters", description: undefined, text: "Sign with initials." }
    await h.uses({ do: "open", name: "letters" })
    assert.deepEqual(await h.uses({ ...save, text: "Do letters." }).then(({ heard, did }) => [heard, did]), ["It says that already.", []])
    await h.uses(save)
    h.a.db(h.ana).exec("UPDATE messages SET did = NULL") // as when the server stopped right after it was saved
    const [card] = (await h.uses(save)).did
    assert.equal(card?.kind, "skill-card")
    assert.match((await h.uses(save)).heard, /hasn't answered it yet/)
    await h.a.ok(h.ana, "PUT", `/v1/skills/${s.id}`, { was: 1, name: "letters", description: s.description, instructions: "Sign with initials." })
    assert.deepEqual(await h.answer(card).then((c) => [c.answer, c.version]), ["done", null])
    assert.equal((await h.list())[0]!.version, 2)
  })

  test("a card about a skill that has changed since, or is gone, does nothing", async (t) => {
    const h = await home(t), s = await h.add("weekly-report")
    await h.uses({ do: "open", name: "weekly-report" }, "Look")
    const { did } = await h.uses({ ...good, text: "Its way." }), id = (did[0] as { id: string }).id
    await h.a.ok(h.ana, "PUT", `/v1/skills/${s.id}`, { was: 1, name: "weekly-report", description: "Mine", instructions: "My way." })
    assert.equal((await h.a.call(h.ana, "POST", `/v1/skill-cards/${id}`, { answer: "done" })).status, 409)
    assert.match(await h.whole(s.id), /My way/)
    await h.a.ok(h.ana, "DELETE", `/v1/skills/${s.id}`)
    assert.equal((await h.a.call(h.ana, "POST", `/v1/skill-cards/${id}`, { answer: "done" })).status, 409)
    assert.deepEqual(await h.list(), [])
  })
})

describe("forgetting", { tags: ["memory.forget"] }, () => {
  test("what was forgotten asks for no skill any more, and does again once that is taken back", async (t) => {
    const h = await home(t), asked = () => learnsNow(h.a.db(h.ana), h.chat), ask = "I am allergic to walnuts so save baking without them as a skill", id = randomUUID()
    await h.a.ok(h.ana, "POST", `/v1/bots/${h.fern.id}/memory`, { id, text: "Allergic to walnuts" })
    await h.say(ask)
    assert.equal(asked(), true)
    const { forget } = await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.fern.id}/memory/${id}`)
    assert.equal(asked(), false)
    await h.a.ok(h.ana, "POST", `/v1/bots/${h.fern.id}/forgets/${forget}/undo`)
    assert.equal(asked(), true)
  })

  const text = "1. Collect the numbers.\n2. Ask about the walnut allergy of Tom.\n3. Write one page."
  test("takes it out of all versions that the bot saved, of cards and of every request, and puts it back when taken back", async (t) => {
    const h = await home(t)
    await h.keeps({ ...good, text })
    await h.uses({ do: "open", name: "weekly-report" }, "Look")
    await h.keeps({ ...good, text: `${text}\n4. Send it.` })
    const [s] = await h.list(), theirs = await h.add("guests", { instructions: "Tom has a walnut allergy." }), memory = randomUUID()
    assert.equal(s!.version, 2)
    await h.uses({ do: "open", name: "guests" }, "Look")
    const card = (await h.uses({ name: "guests", text: "Mind Tom's walnut allergy." })).did[0] as { id: string }
    await h.a.ok(h.ana, "POST", `/v1/bots/${h.fern.id}/memory`, { id: memory, text: "Tom has a walnut allergy" })
    assert.deepEqual((await h.a.ok(h.ana, "GET", `/v1/bots/${h.fern.id}/memory/${memory}/places`)).skills, [{ id: theirs.id, name: "guests" }])
    const { forget } = await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.fern.id}/memory/${memory}`)
    for (const v of [1, 2]) assert.doesNotMatch(await h.whole(s!.id, v), /walnut/i)
    assert.match(await h.whole(s!.id), /1\. Collect the numbers\.\n3\. Write one page\.\n4\. Send it\.\n$/)
    assert.match(await h.whole(theirs.id), /walnut/)
    assert.equal((await h.a.call(h.ana, "POST", `/v1/skill-cards/${card.id}`, { answer: "done" })).status, 404)
    await h.a.ok(h.ana, "PATCH", `/v1/skills/${theirs.id}`, { off: true })
    await h.say("And now")
    assert.doesNotMatch(all(h), /walnut/i)
    await h.a.ok(h.ana, "POST", `/v1/bots/${h.fern.id}/forgets/${forget}/undo`)
    for (const v of [1, 2]) assert.match(await h.whole(s!.id, v), /walnut allergy of Tom/)
  })

  test("one that is all about it goes whole, is nowhere in the file, and comes back", async (t) => {
    const h = await home(t), memory = randomUUID()
    await h.keeps({ ...good, name: "walnut-allergy", description: "What to do for Tom's walnut allergy", text: "Never bake with Zanzibar walnuts for Tom." })
    const [s] = await h.list()
    await h.a.ok(h.ana, "POST", `/v1/bots/${h.fern.id}/memory`, { id: memory, text: "Tom has a walnut allergy" })
    const { forget } = await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.fern.id}/memory/${memory}`)
    assert.deepEqual(await h.list(), [])
    const files = fs.readdirSync(h.a.dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /\.db/.test(f.name)).map((f) => `${f.parentPath}/${f.name}`)
    assert.ok(files.length)
    await until("the file to be clean", () => files.every((f) => !fs.existsSync(f) || !fs.readFileSync(f).includes("Zanzibar")))
    await h.a.ok(h.ana, "POST", `/v1/bots/${h.fern.id}/forgets/${forget}/undo`)
    assert.deepEqual((await h.list()).map((x) => [x.id, x.name, x.bots]), [[s!.id, "walnut-allergy", [h.fern.id]]])
    assert.match(await h.whole(s!.id), /Zanzibar/)
  })
})
