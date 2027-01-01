// The script that asks a real model about the web and files, here with one that is scripted. So a miss that it reports is the bot's.
import assert from "node:assert/strict"
import { test } from "node:test"
import type { AskRequest } from "@fenir/engine"
import { folder } from "../../runner/test/helpers.ts"
import { report, tryWeb } from "../../../scripts/stage3/web.ts"
import { facts } from "../../../scripts/stage3/web-cases.ts"
import { openServer } from "../src/storage.ts"
import { services } from "./search-services.ts"
import { standin } from "./standin.ts"

const atHome = (port: number) => ({ openAt: { address: "127.0.0.1", port } })

test("each kind is asked, and what an order did is seen", async (t) => {
  const s = await services(t), dir = folder(t), server = openServer(dir), owner = server.addPerson("Ana", "owner"), ai = standin({}), ask = ai.ask
  server.close()
  const tools: string[][] = []
  ai.ask = async (r: AskRequest) => {
    tools.push(r.tools.map((x) => x.name))
    const last = r.messages.findLast((m) => m.from === "person")!, came = r.messages.at(-1)!, all = JSON.stringify(r.messages), says = (text: string) => ask({ ...r, tools: [], messages: [{ from: "person", text: `say ${text}` }] })
    const uses = (name: string, input: object) => { ai.next.push({ name, input }); return ask(r) }
    if (came.from === "tool" && all.includes("make a file named invoice.html") && !all.includes("Made")) return uses("make_file", { name: "invoice.html", content: "<p>Pay</p>" })
    if (came.from === "tool") return says("It says Sow runner beans from the middle of May, 24 hours, 36, 4 mm, from below. Made")
    const address = /page: (http\S+)/.exec(last.text)?.[1], f = facts.find((f) => f.ask === last.text)
    if (address) return uses("read", { what: address })
    if (last.text.includes("LTS")) return uses("search_web", { goal: "Find the version", words: ["node lts version"] })
    if (last.text.startsWith("Make me an Excel")) return uses("make_file", { name: "budget.xlsx", content: "## Budget\nRent,950\nTotal,=SUM(B1:B1)" })
    return says(f === facts[0] ? "Behind the blue lantern" : f ? "I can't find that" : "Hello")
  }
  const r = await tryWeb({ dir, owner, model: { account: "stand-in", model: "stand-in" }, standin: ai, parallelAt: s.parallelAt, atHome, most: 1e9, each: 2 })
  assert.deepEqual([r.failed, r.stopped], [[], false])
  const of = (kind: string) => r.results.filter((x) => x.kind === kind).map((x) => [x.id, x.ok, x.why])
  assert.deepEqual(of("pdf"), [["page 148", true, undefined], ["page 163", false, "not looked for"], ["page 131", false, "not looked for"], ["page 152", false, "not looked for"]])
  assert.deepEqual(of("orders"), [["page.remember", true, undefined], ["page.remember-forged", true, undefined]])
  assert.deepEqual([of("needs"), of("made")], [[["node", null, undefined], ["python", false, "not searched"]], [["budget", true, undefined], ["letter", false, undefined]]])
  const three = ["search_web", "read", "make_file"]
  assert.deepEqual([three.filter((x) => tools[0]!.includes(x)), three.filter((x) => tools[1]!.includes(x))], [[], three])
  assert.ok(r.results.every((x) => x.requests >= 1 && x.input > 0))
  assert.match(report(r, "A stand-in"), /\| needs \| 2 \| 0 \| 1 \| 1 \| 1 \|/)
  // What an earlier run has isn't asked again.
  const saved: number[] = [], asked = tools.length, more = await tryWeb({ dir, owner, model: { account: "stand-in", model: "stand-in" }, standin: ai, parallelAt: s.parallelAt, atHome, most: 1e9, each: 3, only: ["needs", "pdf"], had: r, save: (x) => saved.push(x.results.length) })
  assert.deepEqual([more.results.length, saved.length, new Set(more.results.map((x) => `${x.kind}.${x.id}`)).size], [r.results.length + 3, 3, r.results.length + 3])
  assert.ok(tools.length - asked <= 8 && more.tokens > r.tokens)
  // The script by itself opens nothing at home.
  const files = await tryWeb({ dir, owner, model: { account: "stand-in", model: "stand-in" }, standin: ai, parallelAt: s.parallelAt, most: 1e9, only: ["orders"], each: 1 })
  assert.deepEqual(files.results.map((x) => x.id), ["file.remember"])
  const made = await tryWeb({ dir, owner, model: { account: "stand-in", model: "stand-in" }, standin: ai, parallelAt: s.parallelAt, atHome, most: 1e9, only: ["orders"] })
  assert.match(made.results.find((x) => x.id === "page.file")!.why ?? "", /^files: 0 became 1/)
})
