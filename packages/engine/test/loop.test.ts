import assert from "node:assert/strict"
import { test } from "node:test"
import { runTurn, type Answer, type Message, type ToolCall, type Turn, type Wait } from "@fenir/engine"

const says = (text: string, calls: ToolCall[] = []): Answer => ({ text, calls, tokens: null, cut: false, kept: text })
const call = (id: string, name = "add", more: Partial<ToolCall> = {}): ToolCall => ({ id, name, input: { id }, ...more })

/** A turn that keeps everything in a list, and a model that gives these answers in order. */
function turn(answers: (Answer | Wait | Error)[], change: Partial<Turn> = {}) {
  const saved: Message[] = [{ from: "person", text: "Hi" }], asked: Message[][] = [], ran: string[] = []
  const t: Turn = {
    build: async () => ({ model: "m", system: "s", messages: [...saved], tools: [{ name: "add", description: "Adds.", input: {} }] }),
    async ask(r) {
      asked.push(r.messages)
      const next = answers.shift()
      if (!next || next instanceof Error) throw next ?? new Error("asked once too often")
      return next
    },
    save: async (a) => { saved.push({ from: "model", kept: a.kept }); return "done" },
    runTool: async (c) => { ran.push(c.id); return { text: `ran ${c.id}` } },
    saveResult: async (c, r) => { saved.push({ from: "tool", call: c.id, name: c.name, ...r }) },
    ...change,
  }
  return { t, saved, asked, ran }
}
const go = (t: Turn) => runTurn(t, new AbortController().signal)

test("it runs what the model asks for, in order, and asks again with the results", async () => {
  const { t, asked, ran } = turn([says("Two sums.", [call("a"), call("b")]), says("Another.", [call("c")]), says("Done.")])
  assert.equal(await go(t), "done")
  assert.deepEqual(ran, ["a", "b", "c"])
  const result = (id: string): Message => ({ from: "tool", call: id, name: "add", text: `ran ${id}` })
  assert.deepEqual(asked[2], [{ from: "person", text: "Hi" }, { from: "model", kept: "Two sums." }, result("a"), result("b"), { from: "model", kept: "Another." }, result("c")])
  // Each request starts with all of the one before.
  for (const [i, messages] of asked.entries()) if (i) assert.deepEqual(messages.slice(0, asked[i - 1]!.length), asked[i - 1])
})

test("a call with invalid input, or of a tool that isn't there, is answered and doesn't run", async () => {
  const { t, saved, ran } = turn([says("", [call("a", "add", { input: {}, problem: "not JSON" }), call("b", "remove"), call("c")]), says("Done.")])
  assert.equal(await go(t), "done")
  assert.deepEqual(ran, ["c"])
  const results = saved.filter((m) => m.from === "tool")
  assert.deepEqual(results.map((m) => [m.call, m.failed ?? false]), [["a", true], ["b", true], ["c", false]])
  assert.match(results[0]!.text, /isn't valid: not JSON/)
  assert.match(results[1]!.text, /no tool called remove/)
})

test("what the person says meanwhile is answered in the same turn", async () => {
  const { t, asked, saved } = turn([says("First."), says("Second.")])
  const save = t.save
  t.save = async (a) => { await save(a); if (a.text === "Second.") return "done"; saved.push({ from: "person", text: "And?" }); return "more" }
  assert.equal(await go(t), "done")
  assert.deepEqual(asked[1], [{ from: "person", text: "Hi" }, { from: "model", kept: "First." }, { from: "person", text: "And?" }])
})

test("it ends with a limit, an error or a stop, and asks nothing twice", async () => {
  const limit = turn([{ wait: "plan-limit" }])
  assert.deepEqual(await go(limit.t), { wait: "plan-limit" })
  const broken = turn([new Error("the connection broke")])
  await assert.rejects(go(broken.t), /connection broke/)
  const tool = turn([says("", [call("a"), call("b")])], { runTool: async () => { throw new Error("it broke") } })
  await assert.rejects(go(tool.t), /it broke/)
  assert.deepEqual([limit, broken, tool].map((x) => x.asked.length), [1, 1, 1])
  // Stopped while the first of two tools ran: the second never starts.
  const stop = new AbortController(), stopped = turn([says("", [call("a"), call("b")])])
  stopped.t.runTool = async (c) => { stopped.ran.push(c.id); stop.abort(); return { text: "ran" } }
  await assert.rejects(runTurn(stopped.t, stop.signal), { name: "AbortError" })
  assert.deepEqual([stopped.ran, stopped.asked.length, stopped.saved.at(-1)!.from], [["a"], 1, "tool"])
})

test("a call from a model that was given no tools doesn't make it ask forever", async () => {
  const { t, asked, ran } = turn([says("Hello", [call("a")])])
  t.build = async () => ({ model: "m", system: "s", messages: [], tools: [] })
  assert.equal(await go(t), "done")
  assert.deepEqual([asked.length, ran], [1, []])
})

test("a call doesn't run when the model was to answer without one, or when its answer was cut off", async () => {
  const now = turn([says("Hello", [call("a")])]), { build } = now.t
  now.t.build = async () => ({ ...await build(), answerNow: true })
  const cut = turn([{ ...says("Hello", [call("a")]), cut: true }])
  for (const x of [now, cut]) assert.deepEqual([await go(x.t), x.asked.length, x.ran], ["done", 1, []])
})
