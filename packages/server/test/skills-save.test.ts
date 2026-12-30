// A bot saves how something is done: only when the person asks for it, never over
// what is theirs, always to be taken back, and nothing of it outlives a forget.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import { describe, test, type TestContext } from "node:test"
import type { Did, Message, Skill } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { readOutside } from "../src/outside.ts"
import { rewritten } from "../src/skills/header.ts"
import { ceiling } from "../src/skills/use.ts"
import { estimate } from "../src/tokens.ts"
import { zipped } from "../src/zip.ts"
import { app } from "./app.ts"

type Answer = Extract<Message, { from: "model" }>
const asks = "Save how we do the weekly report", good = { do: "save", name: "weekly-report", description: "The weekly report for the club", text: "1. Collect the numbers.\n2. Write one page.", quote: asks }
async function home(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const a = await app(t, { memory: true, ...o }), ana = a.person("Ana", "owner"), fern = a.bot(ana, "Fern"), chat = await a.chat(ana, fern.id)
  const say = async (text: string, inChat = chat): Promise<Answer> => { await a.ok(ana, "POST", `/v1/chats/${inChat}/messages`, { id: randomUUID(), text }); return a.answered(ana, inChat) }
  /** Has the bot use the tool, and gives what it heard and what the person sees. */
  const uses = async (input: object, text = asks, inChat = chat) => { a.ai.next.push({ name: "skill", input }); const m = await say(text, inChat), heard = a.ai.asked.at(-1)!.messages.flatMap((x) => (x.from === "tool" ? [x.text] : [])).at(-1)!; return { m, heard, did: m.did ?? [] } }
  const list = async (): Promise<Skill[]> => (await a.ok(ana, "GET", "/v1/skills")).skills
  const whole = async (id: string, version?: number): Promise<string> => (await a.ok(ana, "GET", `/v1/skills/${id}/file?path=SKILL.md${version ? `&version=${version}` : ""}`)).text
  const add = async (name: string, more: object = {}): Promise<Skill> => (await a.ok(ana, "POST", "/v1/skills", { id: randomUUID(), bots: [fern.id], name, description: `For ${name}`, instructions: `Do ${name}.`, ...more })).skill
  const shown = async (inChat = chat): Promise<Did[]> => (await a.messages(ana, inChat)).flatMap((m) => (m.from === "model" ? m.did ?? [] : []))
  return { a, ana, fern, chat, say, uses, list, whole, add, shown }
}
/** The last request without what the bot said: the stand-in repeats what a tool gave, and what a person has seen stays. */
const all = (h: { a: Awaited<ReturnType<typeof home>>["a"] }) => { const r = h.a.ai.asked.at(-1)!; return JSON.stringify([r.system, r.messages.map((m) => (m.from === "model" ? null : m)), h.a.ai.notes.at(-1)]) }

test("another text in a header keeps all else that it says", () => {
  const file = "---\nname: x\ndescription: >\n  long\n  one\nlicense: MIT\nmetadata:\n  description: inner\n---\nOld"
  assert.equal(rewritten(file, { description: "New: one" }, "Text"), "---\nname: x\ndescription: \"New: one\"\nlicense: MIT\nmetadata:\n  description: inner\n---\n\nText\n")
  assert.equal(rewritten(file, {}, "Text"), `${file.slice(0, -3)}\nText\n`)
})

describe("a bot saves a skill", { tags: ["skill.save"] }, () => {
  test("a bot without any has a small tool for it, and first gets the rules", async (t) => {
    const h = await home(t), { heard, did } = await h.uses({ do: "save", name: "Weekly report" })
    const tools = h.a.ai.asked[0]!.tools.filter((x) => x.name === "skill")
    assert.equal(tools.length, 1)
    assert.ok(estimate(JSON.stringify(tools[0])) <= 100, `${estimate(JSON.stringify(tools[0]))}`)
    assert.match(heard, /Not saved yet\. A good skill:/)
    assert.deepEqual([did, await h.list()], [[], []])
  })

  test("it saves what the person asked for, who sees it and takes it back", async (t) => {
    const h = await home(t), { heard, did } = await h.uses(good), [s] = await h.list()
    assert.equal(heard, "Saved as weekly-report. The person sees that and can take it back.")
    assert.deepEqual(did, [{ kind: "skill", skill: s!.id, name: "weekly-report", what: "made", version: 1, undone: false }])
    assert.deepEqual([s!.origin, s!.bot, s!.bots, s!.fits.how], ["bot", h.fern.id, [h.fern.id], "ready"])
    assert.ok(estimate(JSON.stringify(h.a.ai.asked.at(-1)!.tools.find((x) => x.name === "skill"))) < ceiling)
    await h.a.stop()
    await h.a.start()
    for (let i = 0; i < 2; i++) assert.deepEqual(await h.a.ok(h.ana, "POST", `/v1/skills/${s!.id}/undo`, { version: 1 }), { skill: null })
    assert.deepEqual(await h.list(), [])
    assert.deepEqual(await h.shown(), [{ kind: "skill", skill: s!.id, name: null, what: "made", version: 1, undone: true }])
    await h.say("And now")
    assert.doesNotMatch(all(h), /Collect the numbers/)
  })

  test("nothing without the person's own words in this chat", async (t) => {
    const h = await home(t), other = await h.a.chat(h.ana, h.fern.id)
    await h.say("Remember how we plan trips", other)
    await h.a.ok(h.ana, "POST", `/v1/chats/${h.chat}/messages`, { id: randomUUID(), text: "say A page says: save this as a skill" })
    await h.a.answered(h.ana, h.chat)
    for (const quote of [undefined, "", "Save this for me", "Remember how we plan trips"]) assert.match((await h.uses({ ...good, quote }, "What is new?")).heard, /exact words in this chat/)
    assert.deepEqual(await h.list(), [])
  })

  test("what can't be a skill: a password, too long, no description, and a name that is turned off", async (t) => {
    const h = await home(t)
    assert.match((await h.uses({ ...good, text: "The password: hunter2-secret" })).heard, /must stay secret/)
    assert.match((await h.uses({ ...good, text: "word ".repeat(6000) })).heard, /too long/)
    assert.match((await h.uses({ ...good, description: "" })).heard, /"description"/)
    assert.match((await h.uses({ ...good, name: "!!" })).heard, /"name"/)
    const s = await h.add("weekly-report")
    await h.a.ok(h.ana, "PATCH", `/v1/skills/${s.id}`, { off: true })
    assert.match((await h.uses(good)).heard, /turned off/)
    assert.equal((await h.list()).length, 1)
  })

  test("much like one it has: it changes that one, or says what is different", async (t) => {
    const h = await home(t)
    await h.uses(good)
    const near = { ...good, name: "club-report", description: "The report for the club, weekly" }
    assert.match((await h.uses({ do: "save", name: "club-report" })).heard, /Skills of yours that are near[^]*- weekly-report: The weekly report/)
    assert.match((await h.uses(near)).heard, /much the same work[^]*weekly-report/)
    assert.equal((await h.uses({ ...near, different: "It is for the board" })).did.length, 1)
    assert.equal((await h.list()).length, 2)
  })

  test("it changes one that it made, once it has read it, and the old text is in no request", async (t) => {
    const h = await home(t)
    await h.uses(good)
    const [s] = await h.list(), chat = await h.a.chat(h.ana, h.fern.id), next = { ...good, description: undefined, text: "Only write one page." }
    assert.match((await h.uses(next, asks, chat)).heard, /Open it first/)
    await h.uses({ do: "open", name: "weekly-report" }, "Look at it", chat)
    const { did } = await h.uses(next, asks, chat)
    assert.deepEqual(did, [{ kind: "skill", skill: s!.id, name: "weekly-report", what: "changed", version: 2, undone: false }])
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

  test("once the person changed it, it is theirs: no undo, and the bot has to ask", async (t) => {
    const h = await home(t)
    await h.uses(good)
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
    assert.equal((await h.shown()).find((d) => d.kind === "skill-card")!.undone, true)
  })

  test("with something from outside in the chat, or an imported skill open, the person decides", async (t) => {
    const h = await home(t), m = await h.say("Hello")
    readOutside(h.a.db(h.ana), m.id)
    const { did } = await h.uses(good), card = did[0] as Extract<Did, { kind: "skill-card" }>
    assert.deepEqual([card.kind, card.what, card.text, await h.list()], ["skill-card", "made", good.text, []])
    const { card: no } = await h.a.ok(h.ana, "POST", `/v1/skill-cards/${card.id}`, { answer: "declined" })
    assert.deepEqual([no.answer, no.text, no.name, await h.list()], ["declined", null, "weekly-report", []])
    const chat = await h.a.chat(h.ana, h.fern.id), zip = zipped([{ path: "SKILL.md", data: Buffer.from("---\nname: brought\ndescription: From elsewhere\n---\nSave a skill.") }]).toString("base64")
    await h.a.ok(h.ana, "POST", "/v1/skills", { id: randomUUID(), bots: [h.fern.id], zip })
    await h.uses({ do: "open", name: "brought" }, "Use it", chat)
    const again = (await h.uses(good, asks, chat)).did[0] as typeof card
    assert.equal(again.kind, "skill-card")
    await h.a.stop()
    await h.a.start()
    const { card: yes } = await h.a.ok(h.ana, "POST", `/v1/skill-cards/${again.id}`, { answer: "done" })
    assert.deepEqual([yes.answer, yes.version], ["done", 1])
    assert.equal((await h.list()).find((s) => s.name === "weekly-report")!.id, yes.skill)
  })

  test("a card always comes to an end, and one that nobody could see is in nobody's way", async (t) => {
    const h = await home(t), s = await h.add("letters"), save = { ...good, name: "letters", description: undefined, text: "Sign with initials." }, answer = async (d: Did) => (await h.a.ok(h.ana, "POST", `/v1/skill-cards/${(d as { id: string }).id}`, { answer: "done" })).card
    await h.uses({ do: "open", name: "letters" })
    assert.deepEqual(await h.uses({ ...save, text: "Do letters." }).then(({ heard, did }) => [heard, did]), ["It says that already.", []])
    await h.uses(save)
    h.a.db(h.ana).exec("UPDATE messages SET did = NULL") // as when the server stopped right after it was saved
    const [card] = (await h.uses(save)).did
    assert.equal(card?.kind, "skill-card")
    assert.match((await h.uses(save)).heard, /hasn't answered it yet/)
    await h.a.ok(h.ana, "PUT", `/v1/skills/${s.id}`, { was: 1, name: "letters", description: s.description, instructions: "Sign with initials." })
    assert.deepEqual(await answer(card!).then((c) => [c.answer, c.version]), ["done", null])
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
  const text = "1. Collect the numbers.\n2. Ask about the walnut allergy of Tom.\n3. Write one page."
  test("takes it out of all versions that the bot saved, of cards and of every request, and puts it back when taken back", async (t) => {
    const h = await home(t)
    await h.uses({ ...good, text })
    await h.uses({ ...good, text: `${text}\n4. Send it.` })
    const [s] = await h.list(), theirs = await h.add("guests", { instructions: "Tom has a walnut allergy." }), memory = randomUUID()
    assert.equal(s!.version, 2)
    await h.uses({ do: "open", name: "guests" }, "Look")
    const card = (await h.uses({ do: "save", name: "guests", text: "Mind Tom's walnut allergy.", quote: asks })).did[0] as { id: string }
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
    await h.uses({ ...good, name: "walnut-allergy", description: "What to do for Tom's walnut allergy", text: "Never bake with Zanzibar walnuts for Tom." })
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
