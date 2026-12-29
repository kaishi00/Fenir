// What the model is sent, down to the bytes.
import assert from "node:assert/strict"
import { test } from "node:test"
import type { Bot } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { contextOf } from "../src/context.ts"
import { estimate } from "../src/tokens.ts"
import { app, type App, type Device } from "./app.ts"
import { openai, says, streams, thought, words } from "./openai.ts"

/** Signs a person in to a ChatGPT plan, and has their first bot use it. Gives a new session with it. */
async function onPlan(a: App, d: Device): Promise<string> {
  const sealed = a.server.secrets.seal(JSON.stringify({ type: "oauth", access: "access-secret", refresh: "refresh-secret", expires: Date.now() + 1e9, clientId: "c" }), `sign-in/${d.space}/openai`)
  a.server.space(a.server.access(d.person, d.space)).prepare("INSERT INTO sign_ins (provider, sealed) VALUES ('openai', ?)").run(sealed)
  const chat = await a.chat(d)
  await a.ok(d, "PATCH", `/v1/chats/${chat}`, { model: { account: "chatgpt", model: "gpt-5.4" } })
  return chat
}

test("a request holds the bot and its own chat, and nothing else", { tags: ["bot.conversations"] }, async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana) as [Bot], other = await a.chat(ana), chat = await a.chat(ana)
  await a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { model: { account: "stand-in", model: "stand-in" } })
  for (const c of [other, bot.chat]) { await a.send(ana, c, "say The tomatoes"); await a.answered(ana, c) }
  await a.send(ana, chat, "say Hello")
  await a.answered(ana, chat)
  const first = a.ai.asked.at(-1)!
  assert.deepEqual([first.model, first.tools, first.messages], ["stand-in", [], [{ from: "person", text: "say Hello" }]])
  // All of the system prompt, so that nobody adds to what every request costs without seeing it here.
  assert.match(first.system, /^You are a personal assistant in Fenir, [^]*\n\nYour name is Fenir\.$/)
  assert.ok(estimate(first.system) <= 600, `${estimate(first.system)} tokens`)
  assert.ok(estimate(JSON.stringify([first.system, first.messages])) < 700)
  assert.ok(!JSON.stringify(first.messages).includes("tomatoes"))
})

test("the next request starts with all of the one before, byte for byte, also after a restart", async (t) => {
  const ai = openai(t, { model: (_, n) => (n === 2 ? streams(["Half an"], "error") : says([thought, { ...words(`Answer ${n}`), id: `m${n}` }])) })
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await onPlan(a, ana)
  for (const n of [1, 2, 3, 4]) {
    if (n === 4) { await a.stop(); await a.start() }
    await a.send(ana, chat, `Question ${n}`)
    await a.answered(ana, chat)
  }
  const sent = ai.asks().map((s) => s.body)
  assert.equal(sent.length, 4)
  for (const [i, { input, ...rest }] of sent.entries()) {
    if (!i) continue
    const { input: before, ...same } = sent[i - 1]
    assert.equal(JSON.stringify(rest), JSON.stringify(same))
    assert.equal(JSON.stringify(input.slice(0, before.length)), JSON.stringify(before))
  }
  const text = JSON.stringify(sent[3].input)
  assert.deepEqual([...text.matchAll(/Question \d|Answer \d|Half an|sealed-thought/g)].map(String), ["Question 1", "sealed-thought", "Answer 1", "Question 2", "Half an", "Question 3", "sealed-thought", "Answer 3", "Question 4"])
})

test("an answer that broke off goes into the next request as far as the person sees it", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
  for (const text of ["end early The canoe was", "fail", "say Go on"]) { await a.send(ana, chat, text); await a.answered(ana, chat) }
  assert.deepEqual(a.ai.asked.at(-1)!.messages, [
    { from: "person", text: "end early The canoe was" }, { from: "model", text: "The canoe was" },
    { from: "person", text: "fail" }, { from: "person", text: "say Go on" },
  ])
})

test("an answer with nothing to read doesn't take the place of one that has", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), db = a.server.space(a.server.access(ana.person, ana.space))
  const put = db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state, kept) VALUES (?, ?, 0, ?, ?, ?, 'stand-in', 'stand-in', 'done', ?)")
  for (const [i, [sender, text, kept]] of ([["person", "Hi", null], ["model", "Half an", null], ["model", "", "only thoughts"], ["person", "And?", null], ["model", "", "more thoughts"], ["person", "Well?", null]] as const).entries()) put.run(`m${i}`, chat, i, text, sender, kept)
  assert.deepEqual(contextOf(db, chat, "Fenir").messages, [{ from: "person", text: "Hi" }, { from: "model", text: "Half an" }, { from: "person", text: "And?" }, { from: "model", kept: "more thoughts" }, { from: "person", text: "Well?" }])
})

test("messages sent while an answer is written are answered in order, after it", async (t) => {
  const a = await app(t, { slowMs: 500 }), // long enough for both to get there
    ana = a.person("Ana", "owner"), chat = await a.chat(ana)
  await a.send(ana, chat, "slow one two three four")
  await a.send(ana, chat, "say second")
  await a.send(ana, chat, "say third")
  await until("the second answer", async () => (await a.messages(ana, chat)).at(-1)!.text === "third")
  assert.deepEqual(a.ai.asked.map((r) => r.messages.map((m) => ("text" in m ? m.text : JSON.parse(m.kept).standin))), [["slow one two three four"], ["slow one two three four", "one two three four", "say second", "say third"]])
})
