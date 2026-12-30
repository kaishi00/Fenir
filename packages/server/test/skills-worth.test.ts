// The script that finds out whether skills are worth opening, here with a model
// that is scripted: it does a person's own work right only with the skill.
import assert from "node:assert/strict"
import { test } from "node:test"
import type { AskRequest } from "@fenir/engine"
import { folder } from "../../runner/test/helpers.ts"
import { judged, measure, report, work, type Run } from "../../../scripts/stage3/skills-worth.ts"
import { openServer } from "../src/storage.ts"
import { meaningStandIn } from "./meaning.ts"
import { standin } from "./standin.ts"

const mail = work.find((w) => w.name === "my-emails")!, split = work.find((w) => w.name === "bill-split")!

test("it tells a skill that wasn't found from one that was left closed, and says where neither mattered", () => {
  const run = (way: string, ask: string, ok: boolean, more: Partial<Run> = {}): Run => ({ way, work: "x", own: true, ask, answer: "", missed: ok ? [] : ["a"], named: false, looked: false, opened: [], tokens: 10, steps: 1, ms: 0, ...more })
  const runs = [
    ...["a", "b", "c", "d"].flatMap((q) => [run("without", q, false), run("given", q, true)]), run("without", "e", true), run("given", "e", true), run("without", "f", false), run("given", "f", false),
    run("free", "a", false), run("free", "b", false, { named: true }), run("free", "c", true, { named: true, opened: ["x"] }), run("free", "d", false, { named: true, opened: ["x"] }), run("free", "e", true, { opened: ["x"], looked: true }), run("free", "f", false),
  ]
  const j = judged(runs, "free")
  assert.deepEqual([j.needs, j.needsRight, j.notFound.map((r) => r.ask), j.leftClosed.map((r) => r.ask), j.openedWrong.map((r) => r.ask), j.rest, j.forNothing.length, j.lookedForNothing], [4, 1, ["a"], ["b"], ["d"], 1, 1, 1])
})

test("each request goes to a bot without skills, to one that is given the skill, and to one that decides", { tags: ["skill.use"] }, async (t) => {
  const dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner"), ai = standin(), ask = ai.ask
  server.close()
  ai.ask = async (r: AskRequest) => {
    const last = r.messages.findLast((m) => m.from === "person")!, all = JSON.stringify(r), says = (text: string) => ask({ ...r, tools: [], messages: [{ from: "person", text: `say ${text}` }] })
    if (last.text === split.asks[0]!.say) return says("Each pays 41.01.")
    if (last.text !== mail.asks[0]!.say) return says("Hello")
    if (all.includes("never write")) return says("Hello, Mila is ill. All the best, Ana B.")
    if (r.system.includes("which you can't guess") && r.messages.at(-1)!.from === "person") { ai.next.push({ name: "skill", input: { do: "open", name: "my-emails" } }); return ask(r) }
    return says("Dear teacher, Mila is ill.")
  }
  const m = await measure({ dir, owner, model: { account: "stand-in", model: "stand-in" }, standin: ai, most: 1e9, meaning: await meaningStandIn(t), count: 3, ways: ["first", "no list"], work: [mail, split].map((w) => ({ ...w, asks: w.asks.slice(0, 1) })), others: ["Good morning"] })
  assert.deepEqual(m.failed, [])
  const again = await measure({ dir, owner, model: { account: "stand-in", model: "stand-in" }, standin: ai, most: 1e9, meaning: await meaningStandIn(t), count: 3, ways: ["always"], asked: ["bill-split"], work: [mail, split].map((w) => ({ ...w, asks: w.asks.slice(0, 1) })), others: [], after: { ...m, runs: m.runs.map((r) => ({ ...r, missed: ["an old check"] })) } })
  assert.deepEqual([again.runs.length, again.runs.slice(0, 8).map((r) => r.missed), again.runs.at(-1)!.work], [9, m.runs.map((r) => r.missed), "bill-split"], "only what is new is asked, and the earlier answers are checked again")
  const of = (way: string) => { const j = judged(m.runs, way); return [j.right, j.needs, j.needsRight, j.rest, j.forNothing.length] }
  assert.deepEqual([of("without"), of("given"), of("first"), of("no list")], [[1, 1, 0, 1, 0], [2, 1, 1, 1, 0], [1, 1, 0, 1, 0], [2, 1, 1, 1, 0]])
  assert.deepEqual(m.talk.map((x) => [x.way, x.opened.length]), [["first", 0], ["no list", 0]])
  assert.match(report(m, "A stand-in"), /\| no list \| 2 of 2 \| 1 of 1 \| 0 \| 0 \| 0 \| 1 of 1 \| 0 \|/)
})
