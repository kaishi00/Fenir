// Which skills Fenir itself names with a message, without asking a model: how
// often it is the right one, how often one for nothing, and how long it takes.
// It downloads the small model that memory uses the first time. Nothing is paid for.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { openMeaning } from "../../packages/server/src/memory/meaning.ts"
import { closest, fitting, type Findable } from "../../packages/server/src/skills/find.ts"
import { openServer } from "../../packages/server/src/storage.ts"
import { manySkills, ordinary, wanted } from "./skills-cases.ts"

const dir = path.join(os.tmpdir(), "fenir-skills-find"), all = manySkills(1000)
fs.mkdirSync(dir, { recursive: true })
const server = openServer(dir), meaning = openMeaning(server), ready = Promise.withResolvers<void>()
const [owner] = server.db.prepare("SELECT id FROM people").all(), person = owner?.id as string | undefined ?? server.addPerson("Ana", "owner")
meaning.onReady(ready.resolve)
const look = setInterval(() => { const { problem } = meaning.state(); if (problem) ready.reject(new Error(problem)) }, 500)
await meaning.allow(person, true)
await ready.promise
clearInterval(look)

const signal = AbortSignal.timeout(100_000)
const db = server.space(server.access(person, server.personalSpace(person))), began = performance.now(), skills: (Findable & { vector: Float32Array })[] = []
for (const s of all) skills.push({ id: s.name, ...s, vector: await meaning.of(`${s.name.replaceAll("-", " ")}. ${s.description}`.slice(0, 600), signal) })
console.log(`${all.length} skills read in ${Math.round(performance.now() - began)} ms, once`)
const asks = await Promise.all(wanted.map(async (w) => ({ ...w, vector: await meaning.of(w.ask, signal) })))
const took: number[] = [], others: Float32Array[] = []
for (const text of ordinary) { const from = performance.now(); others.push(await meaning.of(text, signal)); took.push(performance.now() - from) }
const middle = (x: number[], at: number) => x.toSorted((a, b) => a - b)[Math.floor(at * x.length)]!.toFixed(1), part = (n: number, of: number) => `${n} of ${of} (${Math.round((100 * n) / of)}%)`
console.log(`What a message means: ${middle(took, 0.5)} ms, 19 in 20 within ${middle(took, 0.95)} ms`)
for (const limit of [0.3, 0.225]) for (const n of [40, 200, 1000]) {
  const some = skills.slice(0, n), times: number[] = [], timed = <T>(f: () => T): T => { const from = performance.now(), x = f(); times.push(performance.now() - from); return x }
  const right = asks.filter((w) => timed(() => fitting(some, w.vector, limit)).includes(w.name)).length, nothing = others.filter((v) => timed(() => fitting(some, v, limit)).length).length
  const searched = asks.filter((w) => closest(db, some, w.ask, w.vector).slice(0, 5).some((s) => s.id === w.name)).length
  console.log(`Limit ${limit}, ${n} skills: the right one is named with ${part(right, asks.length)} requests, one for nothing with ${part(nothing, others.length)} messages, a search has it among five for ${part(searched, asks.length)}. ${middle(times, 0.5)} ms`)
}
await meaning.close()
server.close()
process.exit()
