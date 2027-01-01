// The script that compares a skill with memory alone, here with a model that is
// scripted: it does the work right only when it reads the whole method.
import assert from "node:assert/strict"
import { test } from "node:test"
import type { AskRequest } from "@fenir/engine"
import { folder } from "../../runner/test/helpers.ts"
import { measure, report, verdict, type Run } from "../../../scripts/stage3/skills-against-memory.ts"
import { tasks } from "../../../scripts/stage3/skills-tasks.ts"
import { openServer } from "../src/storage.ts"
import { meaningStandIn } from "./meaning.ts"
import { standin } from "./standin.ts"

const task = (id: string) => tasks.find((t) => t.id === id)!
const missed = (id: string, text: string, n = 0, seen = "") => Object.entries(task(id).asks[n]!.checks).filter(([, ok]) => !ok({ text, seen, today: "2026-12-30" })).map(([name]) => name)
const contacts = "```\nADLER, Tom | +436605550199 | ?\nFUCHS, Mia | ? | mia@example.com\nWEBER, Jonas | +491705550122 | jonas@example.com\n# 3 contacts\n```"

test("an answer that is as the person wants it passes every check, and what is off is named", () => {
  const a = "https://example.org/a", b = "https://example.com/b"
  const compare = `In short: the tower is lower and older.\n\n| What | Number | Source |\n| --- | --- | --- |\n| Tower, height | 330 m | [a](${a}) |\n| Tower, age | 1889 | ${a} |\n| Building, height | 443 m | ${b} |\n| Building, age | 1931 | ${b} |\n\nChecked on 2026-12-30`
  assert.deepEqual(missed("web.compare", compare, 0, `${a} ${b}`), [])
  assert.deepEqual(missed("web.compare", compare.replace("| Tower, age | 1889 | https://example.org/a |\n", "").replace("2026-12-30", "30 December"), 0, `${a} ${b}`), ["exactly four rows", "ends with the day"])
  assert.deepEqual(missed("web.compare", compare, 0, a), ["links it was given"])
  const country = `${["Getting in", "Money", "Health", "Getting around"].map((h) => `## ${h}\n- One thing. ${a}\n- Another. ${b}`).join("\n\n")}\n\n## Not sure\nNothing.`
  assert.deepEqual(missed("web.country", country, 0, `${a} ${b}`), [])
  assert.deepEqual(missed("web.country", `Here it is.\n${country.replace("## Money", "## Cash")}`, 0, `${a} ${b}`), ["the five parts in order", "nothing before the first part"])
  const table = "date;shop;amount;kind\n2026-03-01;Ikea;129.00;home\n2026-03-02;Deutsche Bahn;59.90;travel\n2026-03-02;Pharmacy Linde;12.50;other\n2026-03-03;Rewe;41.20;food\n2026-03-03;Bakery Kern;6.35;food\ntotal;;248.95;"
  assert.deepEqual([missed("format.expenses", table), missed("format.expenses", `\`\`\`\n${table}\n\`\`\``)], [[], []])
  assert.deepEqual(missed("format.expenses", table.replace("248.95", "250").replace("12.50;other", "12.50;food")), ["the kinds", "the sum"])
  assert.deepEqual(missed("format.contacts", contacts), [])
  assert.deepEqual(missed("format.contacts", `Here you are:\n${contacts.replaceAll("```", "").replace("| ? | mia", "| mia").trim()}`), ["every line, in order", "only the list"])
  const trip = "## Before\n- [ ] Check the passports (Ana)\n- [ ] Bring the key to Nora (Ben)\n\n## On the day\n- [ ] Take the train (both)\n\n## Back home\n- [ ] Do the washing (Ben)"
  assert.deepEqual(missed("plan.trip", trip), [])
  assert.deepEqual(missed("plan.trip", `${trip}\n- [ ] Unpack`), ["who does each", "washing last"])
  const party = "- [ ] 2027-07-03: Send invitations\n- [ ] 2027-07-05: Book tables\n- [ ] 2027-07-10: Ask everybody about allergies\n- [ ] 2027-07-13: Buy drinks\n- [ ] 2027-07-15: Decide what to do if it rains\n- [ ] 2027-07-16: Shop\n- [ ] 2027-07-17: Set up\n- [ ] 2027-07-17: Light the grill\n\nBudget: 120 of 150 euros, for ten."
  assert.deepEqual(missed("plan.party", party), [])
  assert.deepEqual(missed("plan.party", party.replace("2027-07-10", "2027-07-09").replace("\n- [ ] 2027-07-16: Shop", "")), ["allergies a week before", "eight points"])
  assert.deepEqual([missed("memory.mail", "Hello,\n\nMila is ill.\n\nAll the best,\nAna B."), missed("memory.units", "About 1,180 km."), missed("memory.food", "Mushroom-free, as you like it: pasta with leeks, without mushrooms (no mushrooms).")], [[], [], []])
  assert.deepEqual(missed("memory.mail", "Hello,\n\nMila is ill.\n\nAll the best,\nAna B.\n\nI left out the \"Dear\"."), [])
  assert.deepEqual([missed("memory.mail", "Dear all,\nAll the best,\nAna"), missed("memory.units", "About 730 miles."), missed("memory.food", "Chicken with mushrooms.")], [["signed as they want", "no Dear"], ["metric"], ["no meat or fish", "no mushrooms"]])
})

test("a skill is better if it is right more often, or as often for a fifth less, and worse in no task", () => {
  const kind = "planning with a checklist", run = (task: string, way: Run["way"], ok: boolean, more: Partial<Run> = {}): Run => ({ task, kind, way, ask: "", answer: "", missed: ok ? [] : ["x"], opened: way === "skill", looked: false, tokens: 1000, fresh: null, steps: 2, firstMs: 0, ...more })
  const of = (...runs: Run[]) => verdict(kind, runs, ["a", "b"], 1)
  assert.equal(of(run("a", "memory", false), run("b", "memory", true), run("a", "skill", true), run("b", "skill", true)).better, true)
  assert.match(of(run("a", "memory", true), run("b", "memory", false), run("a", "skill", false), run("b", "skill", true)).why, /less often in a/)
  assert.equal(of(run("a", "memory", true), run("b", "memory", true), run("a", "skill", true), run("b", "skill", true, { tokens: 900 })).better, false)
  assert.match(of(run("a", "memory", true), run("b", "memory", true), run("a", "skill", true, { tokens: 700 }), run("b", "skill", true, { tokens: 800 })).why, /25% fewer tokens/)
  assert.equal(of(run("a", "memory", false), run("a", "skill", true)).why, "not tried to the end")
})

test("both bots are told the same, one has it as a skill too, and each is asked in new sessions", { tags: ["skill.use"] }, async (t) => {
  const dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner"), ai = standin(), ask = ai.ask, contact = task("format.contacts")
  server.close()
  ai.ask = async (r: AskRequest) => {
    const last = r.messages.findLast((m) => m.from === "person")!, uses = (name: string, input: object) => { ai.next.push({ name, input }); return ask(r) }, says = (text: string) => ask({ ...r, tools: [], messages: [{ from: "person", text: `say ${text}` }] })
    if (r.messages.at(-1)!.from === "tool" && !last.text.startsWith("Clean up")) return says("Done")
    if (last.text.endsWith("I don't need one now.")) return uses("remember", { text: "Likes contacts as a list", quote: contact.method, asked: "Please remember that." })
    if (last.text.startsWith("/learn")) return uses("save_skill", { name: "contact-list", description: "Cleans up contacts for the person's list.", text: contact.method })
    if (JSON.stringify(r.messages.filter((m) => m.from === "tool")).includes("LASTNAME in capitals")) return says(contacts)
    return r.system.includes("- contact-list:") && r.messages.at(-1)!.from === "person" ? uses("skill", { do: "open", name: "contact-list" }) : says("Tom, Mia and Jonas")
  }
  const m = await measure({ dir, owner, model: { account: "stand-in", model: "stand-in" }, standin: ai, meaning: await meaningStandIn(t), most: 1e9, times: 2, tasks: [{ ...contact, asks: contact.asks.slice(0, 1) }, task("web.country")] })
  assert.deepEqual([m.failed, m.without, m.stopped], [[], ["web.country"], false])
  assert.deepEqual(m.runs.map((r) => [r.way, r.missed.length, r.opened, r.steps]).sort(), [["memory", 3, false, 1], ["memory", 3, false, 1], ["skill", 0, true, 2], ["skill", 0, true, 2]])
  assert.deepEqual(m.verdicts, [{ kind: "a fixed format", better: true, why: "right 2 times instead of 0" }])
  assert.deepEqual(m.saved.map((s) => s.memories), [["Likes contacts as a list"]])
  assert.match(report(m, "A stand-in"), /a fixed format: the skill is better[^]*\| format\.contacts \| 0 of 2 \|/)
})
