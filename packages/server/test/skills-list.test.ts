// The script that finds out how long the list of skills has to be, here with a
// model that is scripted: it opens what it was shown, and looks for nothing.
import assert from "node:assert/strict"
import { test } from "node:test"
import type { AskRequest } from "@fenir/engine"
import { folder } from "../../runner/test/helpers.ts"
import { ordinary, wanted } from "../../../scripts/stage3/skills-cases.ts"
import { measure, report } from "../../../scripts/stage3/skills-list.ts"
import { openServer } from "../src/storage.ts"
import { meaningStandIn } from "./meaning.ts"
import { standin } from "./standin.ts"

const asks = wanted.slice(0, 3), others = ordinary.slice(0, 6), model = { account: "stand-in", model: "stand-in" }
/** `eager`: it opens the first in the list whatever is said. */
function scripted(o: { eager?: boolean } = {}) {
  const ai = standin(), ask = ai.ask
  ai.ask = async (r: AskRequest) => {
    const last = r.messages.findLast((m) => m.from === "person")!, shown = [...`${r.system}\n${last.notes ?? ""}`.matchAll(/^- ([a-z0-9-]+): /gm)].map((m) => m[1]!), want = o.eager ? shown[0] : wanted.find((w) => w.ask === last.text)?.name
    if (r.messages.at(-1)!.from === "person" && want && shown.includes(want)) { ai.next.push({ name: "skill", input: { do: "open", name: want } }); return ask(r) }
    return ask({ ...r, tools: [], messages: [{ from: "person", text: "say Done" }] })
  }
  return ai
}

test("the smallest list with which each skill is found is the one it names, and larger ones aren't tried", { tags: ["skill.use"] }, async (t) => {
  const dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner")
  server.close()
  const m = await measure({ dir, owner, model, standin: scripted(), most: 1e9, meaning: await meaningStandIn(t), counts: [5, 12], asks, others, settings: [{ listed: 0, standsOut: null }, { listed: 3, standsOut: null }, { listed: 5, standsOut: null }] })
  assert.deepEqual([m.failed, m.stopped, m.best], [[], false, { listed: 3, standsOut: null }])
  assert.deepEqual(m.tried.map((x) => [x.listed, x.skills, x.good]), [[0, 5, false], [3, 5, true], [3, 12, true]])
  assert.equal(m.tried[0]!.nothing.length, 0, "nothing more is asked once too few were found")
  assert.deepEqual(m.tried[2]!.asked.map((a) => [a.listed, a.opened.join()]).sort(), asks.map((a) => [true, a.name]).sort())
  assert.deepEqual([m.tried[1]!.nothing.length, m.tried[1]!.costs.filter((c) => c.first).length, m.without.length], [6, 3, 6])
  assert.ok(m.tried[1]!.costs.every((c) => c.input > 0))
  assert.match(report(m, "A stand-in"), /The smallest that is good enough: 3 in the list, none with a message\./)
})

test("one that opens skills for nothing isn't good enough, and it stops when it has used as much as it may", async (t) => {
  const meaning = await meaningStandIn(t), run = (most: number) => {
    const dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner")
    server.close()
    return measure({ dir, owner, model, standin: scripted({ eager: true }), meaning, most, together: 1, counts: [5], asks: asks.slice(0, 1), others, settings: [{ listed: 3, standsOut: null }] })
  }
  const m = await run(1e9), some = await run(100)
  assert.deepEqual([m.failed, m.best, m.tried.map((x) => x.good)], [[], null, [false]])
  assert.match(report(m, "A stand-in"), /None was good enough[^]*opened packing-list for "/)
  assert.deepEqual([some.stopped, some.best], [true, null])
  assert.match(report(some, "A stand-in"), /stopped early/)
})
