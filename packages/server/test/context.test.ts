// What the model is sent, down to the bytes.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test } from "node:test"
import type { Bot } from "@fenir/protocol"
import { provider } from "../../../e2e/provider.ts"
import { until } from "../../runner/test/helpers.ts"
import { contextOf } from "../src/context.ts"
import { openPairing } from "../src/pairing.ts"
import { estimate } from "../src/tokens.ts"
import { app, model } from "./app.ts"
import { openai, says, streams, thought, words } from "./openai.ts"

test("a request holds the bot and its own chat, and nothing else", { tags: ["bot.conversations"] }, async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana) as [Bot], other = await a.chat(ana), chat = await a.chat(ana)
  await a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { model: { account: "stand-in", model: "stand-in" } })
  for (const c of [other, bot.chat]) { await a.send(ana, c, "say The tomatoes"); await a.answered(ana, c) }
  await a.send(ana, chat, "say Hello")
  await a.answered(ana, chat)
  const first = a.ai.asked.at(-1)!
  assert.deepEqual([first.model, first.tools.map((x) => x.name), first.messages], ["stand-in", [], [{ from: "person", text: "say Hello" }]])
  // All of the system prompt, so that nobody adds to what every request costs without seeing it here.
  assert.match(first.system, /^You are a personal assistant in Fenir, [^]*\n\nYour name is Fenir\.\n\n# Who you are\n\nYou are calm, [^]* are theirs\.$/)
  const core = estimate(first.system.slice(0, first.system.indexOf("# Who you are"))), own = estimate(first.system) - core
  assert.ok(core <= 660 && own <= 300, `${core} and ${own} tokens`)
  assert.ok(!JSON.stringify(first.messages).includes("tomatoes"))
})

test("the next request starts with all of the one before, byte for byte, also after a restart", { tags: ["tokens.reuse"] }, async (t) => {
  const ai = openai(t, { model: (_, n) => (n === 2 ? streams(["Half an"], "error") : says([thought, { ...words(`Answer ${n}`), id: `m${n}` }])) })
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.planChat(ana)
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

test("a provider can tell the requests of one chat from all others, and not whose they are", { tags: ["tokens.reuse"] }, async (t) => {
  const ai = openai(t), a = await app(t), ana = a.person("Ana", "owner"), one = await a.planChat(ana), two = await a.chat(ana)
  await a.ok(ana, "PATCH", `/v1/chats/${two}`, { model: { account: "chatgpt", model: "gpt-5.4" } })
  for (const chat of [one, two, one]) { await a.send(ana, chat, "Hi"); await a.answered(ana, chat) }
  const [first, other, next] = ai.asks()
  assert.ok(first!.session && first!.session === first!.body.prompt_cache_key)
  assert.equal(next!.session, first!.session)
  assert.notEqual(other!.session, first!.session)
  for (const id of [one, ana.space, ana.person]) assert.ok(!JSON.stringify(first).includes(id))
})

test("two people whose chats have the same ID are two to a provider, also with a shared account", { tags: ["household.isolation"] }, async (t) => {
  const p = await provider(), a = await app(t, { providers: p.providers }), ana = a.person("Ana", "owner"), ben = a.person("Ben"), account = randomUUID(), id = randomUUID()
  t.after(() => p.close())
  p.models = [{ id: "gpt-5.4" }]
  await a.ok(ana, "POST", "/v1/accounts", { id: account, kind: "key", provider: "openai", key: "k" })
  await a.ok(ana, "PUT", `/v1/accounts/${account}/share`, { on: true, limits: [] })
  for (const d of [ana, ben]) {
    await a.ok(d, "POST", "/v1/chats", { id, bot: (await a.bots(d))[0]!.id, model: { account, model: "gpt-5.4" } })
    await a.send(d, id, "say Hi")
    await a.answered(d, id)
  }
  const [hers, his] = p.asked.map((r) => r.body.prompt_cache_key)
  assert.ok(hers && his && hers !== his)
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
  assert.deepEqual(contextOf(db, chat, { bot: { name: "Fenir" }, ref: model }).messages, [{ from: "person", text: "Hi" }, { from: "model", text: "Half an" }, { from: "person", text: "And?" }, { from: "model", kept: "more thoughts" }, { from: "person", text: "Well?" }])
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

const day = 24 * 3600_000

/** What Fenir says of the time, with the message at that place. */
const told = (at: number, ...lines: string[]) => `${at} <from-fenir>\n${lines.join("\n")}\n</from-fenir>`

describe("the time", { tags: ["chat.time"] }, () => {
  test("each turn says what day and time it is where the person is, and keeps that past midnight and a restart", async (t) => {
    let clock = Date.parse("2026-12-31T04:58:00Z") // two minutes to midnight in New York, and long past that where the server's clock is
    const a = await app(t, { now: () => clock }), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    const say = async (text: string, zone?: string) => { await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text, ...(zone ? { zone } : {}) }); await a.answered(ana, chat); return a.ai.notes.at(-1)! }
    let all = [told(0, "It is now Wednesday, December 30, 2026 at 11:58 PM (America/New_York).")]
    assert.deepEqual(await say("say One", "America/New_York"), all)
    clock += 5 * 60_000
    assert.deepEqual(await say("say Two", "America/New_York"), all = [...all, told(2, "It is now Thursday, December 31, 2026 at 12:03 AM (America/New_York).")])
    await a.stop(); await a.start()
    clock += day
    assert.deepEqual(await say("say Three", "Asia/Tokyo"), all = [...all, told(4, "It is now Friday, January 1, 2027 at 2:03 PM (Asia/Tokyo).")], "it says the time where they are now, and what was said before stays")
    const { system } = a.ai.asked[0]!
    assert.ok(a.ai.asked.every((r) => r.system === system) && !/2026|2027/.test(system))
    assert.equal(a.ai.asked.length, 3, "nothing is asked to know the time")
    for (const zone of ["Nowhere/At all", 5]) assert.equal((await a.call(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "say Four", zone })).status, 400)
    // Of a message from before times were saved, only the day is known.
    a.db(ana).prepare("UPDATE messages SET zone = NULL WHERE created < ?").run(clock)
    assert.deepEqual(await say("say Five", "Asia/Tokyo"), [told(0, "The person sent this on Wednesday, December 30, 2026."), told(2, "The person sent this on Thursday, December 31, 2026."), all[2], told(6, "It is now Friday, January 1, 2027 at 2:03 PM (Asia/Tokyo).")])
  })

  test("asked again later, the bot hears that time too, and when it was first asked", async (t) => {
    let clock = Date.parse("2026-12-30T08:00:00Z")
    const a = await app(t, { now: () => clock }), ana = a.person("Ana", "owner"), chat = await a.chat(ana), again = async () => { await a.ok(ana, "POST", `/v1/chats/${chat}/again`, { message: (await a.messages(ana, chat)).at(-1)!.id }); await a.answered(ana, chat); return a.ai.notes.at(-1) }
    const first = "It is now Wednesday, December 30, 2026 at 9:00 AM (Europe/Berlin)."
    await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "fail", zone: "Europe/Berlin" })
    await a.answered(ana, chat)
    assert.deepEqual(await again(), [told(0, first)], "at once, that says nothing new")
    clock += 6 * 3600_000
    assert.deepEqual(await again(), [told(0, first, "You are asked again, and it is now Wednesday, December 30, 2026 at 3:00 PM (Europe/Berlin).")])
    clock -= 3 * 3600_000 // it was set back
    assert.match((await again())!.at(-1)!, /3:00 PM \(Europe\/Berlin\)\.\nYou are asked again, and it is now Wednesday, December 30, 2026 at 12:00 PM/)
  })
})

test("a Bot Chat that left out older messages says the time with the first one that it still sends, and goes on byte for byte", async (t) => {
  let clock = Date.parse("2026-12-30T08:00:00Z")
  const a = await app(t, { now: () => clock, reads: () => "Not now." }), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana) as [Bot]
  await a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { model: { account: "stand-in", model: "stand-in-small" } })
  const firsts = new Set<string>()
  for (let n = 1; n <= 12; n++) {
    if (n === 7) clock += day
    clock += 1000
    await a.send(ana, bot.chat, `no count ${`message ${n} `.repeat(30)}`)
    await a.answered(ana, bot.chat)
    const notes = a.ai.notes.at(-1)!, today = n < 7 ? "Wednesday, December 30, 2026" : "Thursday, December 31, 2026", first = a.ai.asked.at(-1)!.messages[0] as { text: string }
    assert.ok(notes[0]!.startsWith("0 "), `${n}`)
    assert.ok(notes.at(-1)!.includes(today), `${n}`)
    firsts.add(first.text)
  }
  assert.ok(firsts.size > 1, "it never left any out")
})

test("the first request of a new chat stays small, with tools too", async (t) => {
  const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
  await a.send(ana, chat, "say Hello")
  await a.answered(ana, chat)
  const { system, messages, tools: sent } = a.ai.asked[0]!, all = estimate(system, JSON.stringify(sent), ...a.ai.notes[0]!, JSON.stringify(messages))
  assert.equal(sent.length, 6)
  assert.ok(all < 1800, `${all} tokens`)
  // Where its bot can run commands, it can also start tasks.
  openPairing(a.server).local(ana.person, "here", "linux")
  const other = await a.chat(ana, (await a.bots(ana))[0]!.id)
  await a.send(ana, other, "say Hello")
  await a.answered(ana, other)
  const r = a.ai.asked.at(-1)!, more = estimate(r.system, JSON.stringify(r.tools), ...a.ai.notes.at(-1)!, JSON.stringify(r.messages))
  assert.deepEqual(r.tools!.map((x) => x.name).filter((x) => !sent.some((y) => y.name === x)), ["start_task", "tasks", "browser", "run"])
  assert.ok(more < 3000, `${more} tokens`) // about 320 of them are the browser, which a bot has unless its person turns it off, 80 of them say that tasks can wait for each other, 35 that one is mostly better than several, 90 what a scheduled task is, 70 what a check is, 25 how one gets to a repository, 36 that a command can give files, 55 how to see what one printed that still runs, 5 that a search goes on from a place, 4 that one can begin after an earlier one, and 30 in which repository a scheduled task and what follows from it may work
})

test("what a request is made of adds up to our estimate, and each part is what it says", { tags: ["tokens.where-they-went"] }, async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), db = a.db(ana), chat = await a.chat(ana), ref = { account: "stand-in", model: "stand-in" }, long = (n: number) => "word ".repeat(n)
  const put = db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state, kept, day) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)")
  put.run("m1", chat, 1, long(40), "person", null, null, null, null, "2026-12-30")
  db.prepare("INSERT INTO given (message, nr, text) VALUES ('m1', 1, ?)").run(long(80))
  put.run("m2", chat, 2, long(20), "model", "stand-in", "stand-in", "done", "{}", null)
  db.prepare("INSERT INTO parts (message, nr, kept, text) VALUES ('m2', 1, '{}', '')").run()
  db.prepare("INSERT INTO parts (message, nr, text, call, name, input, result) VALUES ('m2', 2, '', 'c1', 'search', '{}', ?)").run(long(400))
  put.run("m3", chat, 3, "And today?", "person", null, null, null, null, "2026-12-31")
  db.exec("UPDATE messages SET zone = 'UTC'")
  const tools = [{ name: "search", description: long(120), input: {} }], bot = { name: "Fenir", personality: long(100), instructions: long(60), profile: long(200) }
  const { parts, raw } = contextOf(db, chat, { bot, ref, tools, context: 100_000 }), near = (n: number, words: number) => assert.ok(Math.abs(n - words * 5 / 4) < 40, `${n} instead of ${words * 5 / 4}: ${JSON.stringify(parts)}`)
  assert.equal(Object.values(parts).reduce((x, y) => x + y, 0), raw)
  near(parts.bot!, 160); near(parts.about!, 200); near(parts.tools!, 120); near(parts.results!, 400); near(parts.memory!, 80); near(parts.chat!, 60)
  assert.equal(parts.times, 50) // when the first answer began, and when the last message was sent
  assert.deepEqual([parts.summary, parts.files], [undefined, undefined])
  // A task has none of what the bot is like.
  const task = contextOf(db, chat, { bot, task: { goal: long(300), asked: [] }, ref, context: 100_000 }).parts
  assert.deepEqual([task.bot, task.about, task.tools, task.results], [undefined, undefined, undefined, undefined])
  assert.ok(task.chat! > 375)
})

test("how much of an answer was thinking is counted when the provider says so", { tags: ["tokens.where-they-went"] }, async (t) => {
  openai(t, { model: () => says([words("Hello")], { input_tokens: 30, output_tokens: 9, total_tokens: 39, input_tokens_details: { cached_tokens: 20 }, output_tokens_details: { reasoning_tokens: 6 } } as never) })
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.planChat(ana)
  await a.send(ana, chat, "Hi")
  await a.answered(ana, chat)
  const [day] = (await a.ok(ana, "GET", "/v1/tokens?since=0")).days
  assert.deepEqual([day.made.thought, day.made.told, day.made.split, day.totals.final], [6, 30, 30, { input: 30, output: 9, cached: 20 }])
})

test("a request takes as long to build in a chat of 20,000 messages as in one of 200", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), db = a.db(ana), ref = { account: "stand-in", model: "stand-in" }
  const put = db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state, count, since, day) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
  const asked = db.prepare("INSERT INTO requests (id, chat, message, account, model, purpose, state, counted, estimate, input, output, started, ended) VALUES (?, ?, ?, 'stand-in', 'stand-in', 'chat', 'done', 'final', 100, 100, 20, ?, ?)")
  const chats = [await a.chat(ana), await a.chat(ana)]
  db.exec("BEGIN")
  for (const [c, many] of [200, 20_000].entries()) {
    const chat = chats[c]!, since = `${chat}-${many - 100}`
    for (let i = 0; i < many; i++) {
      const id = `${chat}-${i}`, text = `Message ${i} ${"and more ".repeat(20)}`
      if (i % 2) { put.run(id, chat, i, text, "model", "stand-in", "stand-in", "done", JSON.stringify({ kind: "final", tokens: { input: 100, output: 20, cached: 0 } }), i > many - 100 ? since : null, null); asked.run(id, chat, id, i, i) }
      else put.run(id, chat, i, text, "person", null, null, null, null, null, "2026-12-30")
    }
    put.run(`${chat}-last`, chat, many, "And now?", "person", null, null, null, null, null, "2026-12-30")
  }
  db.exec("COMMIT")
  const took = chats.map(() => [] as number[])
  for (let i = 0; i < 30; i++) for (const [c, chat] of chats.entries()) {
    const from = performance.now(), { messages } = contextOf(db, chat, { bot: { name: "Fenir" }, ref, context: 100_000 })
    took[c]!.push(performance.now() - from)
    assert.equal(messages.length, 101)
  }
  const [short, long] = took.map((all) => all.sort((x, y) => x - y)[15]!) as [number, number]
  assert.ok(long < 3 * short + 1, `${long} ms instead of ${short}`)
})
