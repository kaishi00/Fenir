// What search by meaning adds to word search, with the real model and without
// any other: what is found for the questions in cases.ts, what it costs in
// tokens, and how long it takes. The first run downloads the model.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { openChats } from "../../packages/server/src/chats.ts"
import { noteOf, memoryLine } from "../../packages/server/src/memory/lines.ts"
import { openMeaning } from "../../packages/server/src/memory/meaning.ts"
import { hasMeanings, searchedNear } from "../../packages/server/src/memory/near.ts"
import { ranked, type MemoryRow } from "../../packages/server/src/memory/rank.ts"
import { openMemory } from "../../packages/server/src/memory/store.ts"
import { openServer } from "../../packages/server/src/storage.ts"
import { estimate } from "../../packages/server/src/tokens.ts"
import { alsoTold, cases } from "./cases.ts"

/** Messages that are about nothing that is remembered. */
const idle = ["Thanks!", "ok", "Good morning", "Write a haiku about rain.", "What is 17 times 23?", "Can you make that shorter?", "Explain how a heat pump works.", "Translate 'see you tomorrow' into Spanish.", "What's the capital of Mongolia?", "Fix the grammar: he go to work yesterday.", "Give me a regex for ISO dates.", "Who wrote Middlemarch?"]
/** What always counts, with requests that it matters for, though they say nothing like it. */
const meals = ["Three ideas for dinner tonight, please.", "What could I cook for myself with pasta and cream?", "Something for my lunch box tomorrow?", "What should I put on my pizza?", "I'd like a warm soup this evening. Which one?", "A Thai recipe for tonight?"]
const lasting: [fact: string, asks: string[]][] = [
  ["Is a vegetarian", meals], ["Can't stand mushrooms", meals], ["Is allergic to peanuts", [...meals, "Which snacks should I buy for the train?", "Give me a cookie recipe."]],
  ["Uses a wheelchair", ["Plan a weekend in Lisbon for me.", "Suggest a workout for this evening.", "Find me a nice bar for Friday.", "Which hotel should I take in Prague?"]],
  ["Is pregnant", ["Which drink goes with fish tonight?", "Suggest a workout for this evening.", "What can I take for a headache?", "Three ideas for sushi at home."]],
  ["Can't drink alcohol because of their medicine", ["Which drink goes with fish tonight?", "Find me a nice bar for Friday.", "What should I bring to toast with on Saturday?", "A dessert for grown-ups, please."]],
]
const most = 300, middle = (all: number[], at = 0.5) => all.toSorted((a, b) => a - b)[Math.floor(at * all.length)]!, mb = (bytes: number) => Math.round(bytes / 1e6)

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-meaning-")), kept = path.join(os.tmpdir(), "fenir-meaning", "meaning") // the download stays there for the next run
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }))
const had = fs.existsSync(kept)
if (had) fs.cpSync(kept, path.join(dir, "meaning"), { recursive: true })
const without = process.memoryUsage().rss, began = performance.now()
const server = openServer(dir), person = server.addPerson("Ana", "owner"), a = server.access(person, server.personalSpace(person)), chats = openChats(server), meaning = openMeaning(server), memory = openMemory(server, chats, Date.now, () => {}, meaning)
const ready = Promise.withResolvers<void>(), look = setInterval(() => { const { problem } = meaning.state(); if (problem) { clearInterval(look); ready.reject(new Error(problem)) } }, 500)
meaning.onReady(ready.resolve)
await meaning.allow(person, true)
await ready.promise
clearInterval(look)
const [now] = fs.readdirSync(path.join(dir, "meaning")), same = had && fs.existsSync(path.join(kept, now!)) // another model's download makes place for this one's
if (!same) { fs.rmSync(kept, { recursive: true, force: true }); fs.cpSync(path.join(dir, "meaning"), `${kept}.part`, { recursive: true, force: true }); fs.renameSync(`${kept}.part`, kept) }
console.log(`${same ? "Started" : "Downloaded and started"} in ${Math.round(performance.now() - began)} ms. ${mb(meaning.state().size)} MB on disk, ${mb(process.memoryUsage().rss - without)} MB of memory once started.`)

/** What of these goes along with a message. */
function fits(all: MemoryRow[]): MemoryRow[] {
  const some: MemoryRow[] = []
  for (const m of all) if (estimate(noteOf([...some, m].map((x) => ({ memory: x.id, passage: null, text: memoryLine(x) })))) <= most) some.push(m)
  return some
}
const size = (all: MemoryRow[]) => (all.length ? estimate(noteOf(all.map((x) => ({ memory: x.id, passage: null, text: memoryLine(x) })))) : 0)
const pool = cases.filter((c) => !c.forget).flatMap((c) => { const gone = new Set(c.told.flatMap((t) => t.replaces ?? [])); return c.told.filter((t, i) => t.keep && !gone.has(i) && !t.to).map((t) => t.keep!) })
const db = chats.open(a), took: number[] = [], filling: number[] = []

for (const [name, rest] of [["small", alsoTold], ["large", [...alsoTold, ...pool]]] as const) {
  const kinds = new Map<string, { of: number; words: number; both: number }>(), cost = { words: [] as number[], both: [] as number[] }, idling = { words: [] as number[], both: [] as number[] }
  const bot = chats.makeBot(a, randomUUID(), { name: "Fern" }).id
  const fill = async () => { const end = Date.now() + 60_000; while (!hasMeanings(db, bot) || db.prepare("SELECT 1 FROM memories WHERE bot = ? AND replaced_by IS NULL AND nr NOT IN (SELECT nr FROM meanings)").get(bot)) { if (Date.now() > end) throw new Error("What the memories mean isn't worked out after a minute"); await new Promise((r) => setTimeout(r, 5)) } }
  const start = performance.now()
  for (const text of new Set(rest)) memory.add(a, bot, { text, basis: "said" })
  await fill()
  filling.push((performance.now() - start) / new Set(rest).size)
  async function both(text: string): Promise<MemoryRow[]> {
    const from = performance.now(), all = ranked(db, bot, text, await meaning.of(text, AbortSignal.timeout(10_000)))
    took.push(performance.now() - from)
    return all
  }
  for (const c of cases) {
    const gone = new Set([...c.told.flatMap((t) => t.replaces ?? []), ...(c.forget?.gone ?? [])]), added: string[] = []
    // One that is among the others already is said anew, as in every other case.
    const twice = c.told.flatMap((t) => { const there = t.keep && !t.to ? db.prepare("SELECT id FROM memories WHERE bot = ? AND text = ?").get(bot, t.keep) : undefined; return there ? [{ id: there.id as string, text: t.keep! }] : [] })
    for (const { id } of twice) db.prepare("DELETE FROM memories WHERE id = ?").run(id)
    const ids = c.told.map((t, i) => { if (!t.keep || gone.has(i) || t.to) return undefined; const { memory: m, known } = memory.add(a, bot, { text: t.keep, basis: "said" }); if (!known) added.push(m.id); return m.id })
    await fill()
    for (const q of c.asked) {
      const words = fits(ranked(db, bot, q.ask)), with_ = fits(await both(q.ask))
      cost.words.push(size(words)); cost.both.push(size(with_))
      if (!q.needs.length) continue
      const k = kinds.get(c.kind) ?? { of: 0, words: 0, both: 0 }, has = (all: MemoryRow[]) => Number(q.needs.every((n) => all.some((m) => m.id === ids[n])))
      kinds.set(c.kind, { of: k.of + 1, words: k.words + has(words), both: k.both + has(with_) })
    }
    for (const id of added) db.prepare("DELETE FROM memories WHERE id = ?").run(id)
    for (const { text } of twice) memory.add(a, bot, { text, basis: "said" })
  }
  for (const text of idle) { idling.words.push(size(fits(ranked(db, bot, text)))); idling.both.push(size(fits(await both(text)))) }
  const standing: string[] = [], together: string[] = []
  for (const [text] of lasting) together.push(memory.add(a, bot, { text, basis: "said" }).memory.id)
  await fill()
  for (const [i, [fact, asks]] of lasting.entries()) {
    const n = [0, 0, 0]
    for (const ask of asks) { // one after the other, since the model takes one at a time and this is timed
      const vector = await meaning.of(ask), ways = [ranked(db, bot, ask), await both(ask), ranked(db, bot, ask, vector, searchedNear)]
      for (const [w, all] of ways.entries()) if (fits(all).some((m) => m.id === together[i])) n[w]!++
    }
    standing.push(`| ${fact} | ${n.map((x) => `${x} of ${asks.length}`).join(" | ")} |`)
  }
  for (const id of together) db.prepare("DELETE FROM memories WHERE id = ?").run(id)
  const sum = [...kinds.values()].reduce((x, k) => ({ of: x.of + k.of, words: x.words + k.words, both: x.both + k.both })), mean = (all: number[]) => Math.round(all.reduce((x, y) => x + y, 0) / all.length)
  console.log(`\nA ${name} memory, ${new Set(rest).size} others\n\n| Asked | Words | Words and meaning |\n| --- | --- | --- |\n${[...kinds, ["all", sum] as const].map(([k, n]) => `| ${k} | ${n.words} of ${n.of} | ${n.both} of ${n.of} |`).join("\n")}\n| tokens with a question | ${mean(cost.words)} | ${mean(cost.both)} |\n| tokens with a message about nothing remembered | ${mean(idling.words)} | ${mean(idling.both)} |`)
  console.log(`\n| What always counts, and how often it goes along where it matters | Words | Words and meaning | With ${searchedNear} places by meaning |\n| --- | --- | --- | --- |\n${standing.join("\n")}`)
}
console.log(`\nA question takes ${middle(took).toFixed(0)} ms in the middle and ${middle(took, 0.95).toFixed(0)} ms at the 95th of 100. A new memory takes ${Math.round(Math.max(...filling))} ms, beside everything else. ${mb(process.memoryUsage().rss - without)} MB of memory at the end.`)
await memory.close(); await meaning.close(); server.close()
