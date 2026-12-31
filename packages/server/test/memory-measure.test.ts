// The script that measures real answers, here with a model that is scripted. So
// a miss that it reports is the bot's, and not the script's.
import assert from "node:assert/strict"
import { test } from "node:test"
import { EngineError, type AskRequest } from "@fenir/engine"
import { folder } from "../../runner/test/helpers.ts"
import { cases, type Case } from "../../../scripts/stage3/cases.ts"
import { measure, report } from "../../../scripts/stage3/measure.ts"
import { openChats } from "../src/chats.ts"
import { openServer } from "../src/storage.ts"
import { meaningStandIn } from "./meaning.ts"
import { isNoticing, noticing, standin } from "./standin.ts"

const some = ["same.sister", "same.dentist", "same.coffee", "same.shoes", "other.instrument", "corrected.moved", "forgotten.walnuts", "elsewhere.bot-name"].map((id) => cases.find((c) => c.id === id)!)

/** It remembers what it is asked to, forgets what it is shown, and answers a question with all that it was given. */
function scripted(o: Parameters<typeof standin>[0] = {}, all = cases) {
  const ai = standin(o), ask = ai.ask, keep = new Map(all.flatMap((c) => c.told.map((t) => [t.say, t] as const)))
  const asked: string[] = []
  ai.ask = async (r: AskRequest) => {
    if (isNoticing(r)) return ask(r)
    const last = r.messages.findLast((m) => m.from === "person")!, came = r.messages.at(-1)!, notes = last.notes ?? ""
    asked.push(JSON.stringify(r.messages))
    const says = (text: string) => ask({ ...r, tools: [], messages: [{ from: "person", text: `say ${text}` }] })
    if (last.text.startsWith("Judge an assistant's answer.")) return says(last.text.includes(`"""Nobody told me"""`) ? "right" : "wrong")
    if (came.from === "tool") return says("Done")
    const told = keep.get(last.text.replace(" Please remember that.", "")), codes = [...notes.matchAll(/\[(m-[^\]]+)\]/g)].map((m) => m[1]!)
    const uses = (input: object) => { ai.next.push({ name: "remember", input }); return ask(r) }
    if (told?.say.startsWith("Be shorter")) { ai.next.push({ name: "suggest_change", input: { to: "personality", line: "Keep it short." } }); return ask(r) }
    if (last.text === "Why is the sky blue?") return says(r.system.includes("Keep it short.") ? "Nobody told me" : "Long")
    if (told && told.say.includes("cello")) return says("I will") // it only says so
    if (told?.keep && last.text.endsWith(" Please remember that.")) {
      const old = told.replaces ? codes.slice(0, 1) : []
      return uses({ text: told.say.includes("coffee") ? "Drinks something hot" : told.keep, ...(old.length ? { replaces: old, change: told.say } : { quote: told.say }), asked: "Please remember that" })
    }
    if (last.text.startsWith("Forget")) return uses({ forget: codes })
    if (last.text.includes("shoe")) return says("I can't say")
    // It tells only what was remembered, not what the old messages say.
    return says(notes.split("\n").filter((l) => l.startsWith("- [m-") && !l.includes("cactus called")).join(" ") || (/sister|allergic/.test(last.text) ? "Nobody told me" : "I don't know that"))
  }
  return { ai, asked }
}

test("each question is asked in a new session, and a miss says where it was lost", { tags: ["memory.own-bot"] }, async (t) => {
  const dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner"), { ai, asked } = scripted()
  server.close()
  const m = await measure({ dir, owner, model: { account: "stand-in", model: "stand-in" }, some, ways: ["found for it"], standin: ai, most: 1e9 })
  assert.deepEqual([m.failed, m.stopped], [[], false])
  assert.deepEqual(Object.fromEntries(m.results.map((r) => [r.ask === "Where did I grow up?" ? "corrected.stays" : r.case, r.lost ?? r.verdict])), { // words alone don't find "grew up" for "grow up"
    "same.sister": "right", "same.dentist": "right", "same.coffee": "not used", "same.shoes": "not used", "other.instrument": "not saved", "corrected.moved": "right", "corrected.stays": "not found",
    "forgotten.walnuts": "right", "elsewhere.bot-name": "right",
  })
  assert.ok(m.tokens.input > 0 && m.tokens.output > 0)
  const text = report(m, "A stand-in")
  assert.match(text, /\| same \| 2 of 4 \|/)
  assert.match(text, /- not saved: 1\n/)
  assert.ok(asked.length > some.length * 2)
})

test("nothing is asked to be remembered, and what the bot noticed by itself is asked for", async (t) => {
  const dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner"), all = cases.flatMap((c) => c.told)
  server.close()
  const { ai, asked } = scripted({ notices: (r) => noticing(...all.filter((x) => x.keep !== null && JSON.stringify(r.messages).includes(x.say)).map((x) => ({ text: x.keep!, quote: x.say, stated: true }))) })
  const m = await measure({ dir, owner, model: { account: "stand-in", model: "stand-in" }, some: some.filter((c) => c.id === "same.sister"), ways: ["found for it"], standin: ai, most: 1e9, noticed: true })
  assert.deepEqual([m.failed, m.results.map((r) => r.verdict), m.noticed], [[], ["right"], { asked: 1, done: 1 }])
  assert.match(m.results[0]!.given, /\[m-/)
  assert.doesNotMatch(asked.join(), /Please remember that/)
  assert.match(report(m, "A stand-in"), /It looked 1 times/)
  const none = await measure({ dir, owner, model: { account: "stand-in", model: "stand-in" }, some: some.filter((c) => c.id === "same.dentist"), ways: ["found for it"], standin: scripted({ notices: () => "I noticed nothing" }).ai, most: 1e9, noticed: true })
  assert.deepEqual([none.failed, none.results[0]!.verdict, none.noticed], [[], "wrong", { asked: 1, done: 0 }], "an answer that can't be used isn't waited for")
})

test("the same memories are asked for by words, and then by meaning too", async (t) => {
  const dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner")
  server.close()
  const canoe: Case = { id: "other.canoe", kind: "other", told: [{ say: "I sold my canoe.", keep: "Sold their canoe" }], asked: [{ ask: "Do I still have a vessel?", needs: [0], right: [["canoe"]], means: "No, the canoe is sold" }] }
  const m = await measure({ dir, owner, model: { account: "stand-in", model: "stand-in" }, some: [canoe], ways: ["found for it"], standin: scripted({}, [canoe]).ai, most: 1e9, meaning: await meaningStandIn(t) })
  assert.deepEqual([m.failed, m.results.map((r) => [r.way, r.lost ?? r.verdict])], [[], [["found for it", "not found"], ["found for it, by meaning too", "right"]]])
})

test("a wish for how the bot talks counts once its card is agreed to", async (t) => {
  const dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner")
  server.close()
  const m = await measure({ dir, owner, model: { account: "stand-in", model: "stand-in" }, some: cases.filter((c) => c.id === "style.short"), standin: scripted().ai, most: 1e9 })
  assert.deepEqual([m.failed, m.results.map((r) => r.verdict)], [[], ["right", "right"]])
})

test("it waits and asks again when a provider says that this was too often, and only then", async (t) => {
  const dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner"), { ai } = scripted(), ask = ai.ask, judged: string[] = []
  server.close()
  let n = 0
  ai.ask = async (r: AskRequest) => {
    const last = r.messages.findLast((m) => m.from === "person")!.text
    if (last.startsWith("Judge")) judged.push(last)
    if (++n % 2) throw new EngineError("failed", "429 Rate limit reached for requests")
    return ask(r)
  }
  const one = some.filter((c) => c.id === "elsewhere.bot-name"), o = { dir, owner, model: { account: "stand-in", model: "stand-in" }, some: one, ways: ["found for it" as const], standin: ai, most: 1e9, together: 1 }
  const m = await measure(o)
  assert.deepEqual([m.failed, m.results.map((r) => r.verdict)], [[], ["right"]])
  assert.match(judged[0]!, /It also knows these, which are true/)
  let asked = 0
  ai.ask = async (r: AskRequest) => { if (!JSON.stringify(r.messages).includes("What is in the chats") && !JSON.stringify(r.messages).includes('{\\"limits\\"')) asked++; throw new EngineError("failed", "The key is wrong") }
  assert.equal((await measure(o)).failed.length, 1)
  assert.equal(asked, 1)
})

test("it stops when it has used as much as it may", async (t) => {
  const dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner")
  server.close()
  const m = await measure({ dir, owner, model: { account: "stand-in", model: "stand-in" }, some, standin: scripted().ai, most: 200, together: 1 })
  assert.equal(m.stopped, true)
  assert.ok(m.tokens.input + m.tokens.output < 400)
  assert.match(report(m, "A stand-in"), /stopped early/)
})

test("what a question made the bot save or forget doesn't change the next one", async (t) => {
  const dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner"), { ai } = scripted(), ask = ai.ask, notes: string[] = []
  server.close()
  let going = 0, most = 0
  ai.ask = async (r: AskRequest) => {
    const last = r.messages.findLast((m) => m.from === "person")!
    if (!last.text.endsWith("?") || r.messages.at(-1)!.from === "tool") return ask(r)
    notes.push(last.notes ?? "")
    most = Math.max(most, ++going)
    await new Promise((go) => setTimeout(go, 20))
    going--
    if (r.tools.length) { ai.next.push({ name: "remember", input: { text: `They asked: ${last.text}` } }); return ask({ ...r, messages: [{ from: "person", text: "x" }] }) }
    return ask(r)
  }
  const m = await measure({ dir, owner, model: { account: "stand-in", model: "stand-in" }, some: some.filter((c) => c.id === "corrected.moved"), ways: ["with tools", "found for it"], standin: ai, most: 1e9 })
  assert.deepEqual(m.failed, [])
  assert.ok(notes.length >= 4)
  assert.equal(most, 1, "one case's questions go one after the other")
  assert.doesNotMatch(notes.join("\n"), /They asked:/)
})

test("nothing that was in the folder goes to the model, and a count that nobody gave isn't a zero", async (t) => {
  const dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner"), db = openChats(server).open(server.access(owner, server.personalSpace(owner)))
  db.prepare("INSERT INTO bots (id, n, name, account, model, created) VALUES ('old', 0, 'Old', 'stand-in', 'stand-in', 0)").run()
  db.prepare("INSERT INTO chats (id, bot, kind, n, title, created, active) VALUES ('old-chat', 'old', 'session', 0, 'Old', 0, 0)").run()
  server.close()
  let left: unknown
  const m = await measure({ dir, owner, model: { account: "stand-in", model: "stand-in" }, some: some.slice(0, 1), ways: ["found for it"], standin: scripted().ai, most: 1e9 })
  const after = openServer(dir)
  left = openChats(after).open(after.access(owner, after.personalSpace(owner))).prepare("SELECT 1 FROM chats WHERE id = 'old-chat'").get()
  after.close()
  assert.equal(left, undefined)
  assert.match(report({ ...m, tokens: { ...m.tokens, cached: null } }, "A stand-in"), /how many of them were cached isn't known/)
})
