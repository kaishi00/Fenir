// The script that measures real answers, here with a model that is scripted. So
// a miss that it reports is the bot's, and not the script's.
import assert from "node:assert/strict"
import { test } from "node:test"
import type { AskRequest } from "@fenir/engine"
import { folder } from "../../runner/test/helpers.ts"
import { cases } from "../../../scripts/stage3/cases.ts"
import { measure, report } from "../../../scripts/stage3/measure.ts"
import { openChats } from "../src/chats.ts"
import { openServer } from "../src/storage.ts"
import { standin } from "./standin.ts"

const some = ["same.sister", "same.dentist", "same.coffee", "same.shoes", "other.instrument", "corrected.moved", "forgotten.walnuts", "elsewhere.bot-name"].map((id) => cases.find((c) => c.id === id)!)

/** It remembers what it is asked to, forgets what it is shown, and answers a question with all that it was given. */
function scripted() {
  const ai = standin(), ask = ai.ask, keep = new Map(cases.flatMap((c) => c.told.map((t) => [t.say, t] as const)))
  const asked: string[] = []
  ai.ask = async (r: AskRequest) => {
    const last = r.messages.findLast((m) => m.from === "person")!, came = r.messages.at(-1)!, notes = last.notes ?? ""
    asked.push(JSON.stringify(r.messages))
    const says = (text: string) => ask({ ...r, tools: [], messages: [{ from: "person", text: `say ${text}` }] })
    if (last.text.startsWith("Judge an assistant's answer.")) return says(last.text.includes(`"""Nobody told me"""`) ? "right" : "wrong")
    if (came.from === "tool") return says("Done")
    const told = keep.get(last.text.replace(" Please remember that.", "")), codes = [...notes.matchAll(/\[(m-[^\]]+)\]/g)].map((m) => m[1]!)
    const uses = (input: object) => { ai.next.push({ name: "remember", input }); return ask(r) }
    if (told && told.say.includes("cello")) return says("I will") // it only says so
    if (told?.keep) {
      const old = told.replaces ? codes.slice(0, 1) : []
      return uses({ text: told.say.includes("coffee") ? "Drinks something hot" : told.keep, ...(old.length ? { replaces: old, change: told.say } : { quote: told.say }) })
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
