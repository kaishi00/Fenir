// Tries hearing with the real programs, which are fetched the first time: node scripts/hear.ts <languages, such as en,yue> <recording>…
import os from "node:os"
import path from "node:path"
import fs from "node:fs"
import type { Still } from "../packages/server/src/heard/open.ts"
import { openHearing } from "../packages/server/src/heard/hearing.ts"
import { openServer } from "../packages/server/src/storage.ts"

const [languages = "en", ...files] = process.argv.slice(2), dir = path.join(os.tmpdir(), "fenir-hear")
fs.mkdirSync(dir, { recursive: true })
const server = openServer(dir), person = (server.db.prepare("SELECT id FROM people").get()?.id as string | undefined) ?? server.addPerson("Someone", "owner"), hearing = openHearing(server, { first: true })
hearing.speaks(person, languages.split(","))
for (const f of files) {
  const own = fs.mkdtempSync(path.join(dir, "one-")), copy = path.join(own, "recording") // the sound is put beside it
  fs.writeFileSync(copy, fs.readFileSync(f))
  const stills = path.join(own, "stills"), look = /\.(?:mp4|mov|webm)$/i.test(f) ? { to: stills, took: (all: Still[]) => {
    const jpegs = fs.readFileSync(stills)
    let start = 0
    for (const s of all) fs.writeFileSync(path.join(own, `still at ${s.at.toFixed(1)} s.jpg`), jpegs.subarray(start, start += s.size))
    console.log(`${all.length} stills in ${own}: ${all.map((s) => `${s.at.toFixed(1)} s (${s.wide} by ${s.high}, ${Math.round(s.size / 1000)} KB)`).join(", ")}`)
  } } : undefined
  const at = Date.now(), said = await hearing.hear(person, copy, { look, first: true, signal: new AbortController().signal, later: (why) => { if (why) console.error(why) }, done: () => {} })
  console.log(`${f}: ${said.language ?? "nobody speaks"}, ${((Date.now() - at) / 1000).toFixed(1)} s`)
  fs.rmSync(copy)
  for (const l of said.lines) console.log(`  ${l.at} s: ${l.text}`)
}
await hearing.close()
server.close()
