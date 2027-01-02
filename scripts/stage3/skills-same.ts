// How near two skills are that do the same work, and two that don't, for when a
// bot is told to change the one it has. It downloads the small model that memory
// uses the first time. Nothing is paid for.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { openMeaning } from "../../packages/server/src/memory/meaning.ts"
import { likeness } from "../../packages/server/src/memory/near.ts"
import { openServer } from "../../packages/server/src/storage.ts"
import { wanted } from "./skills-cases.ts"

/** The same work as one of `wanted`, as another bot could name it on another day. */
const again: [string, string, string][] = [
  ["packing-list", "what-to-pack", "How to put together what the family takes along on holidays, by weather and length of stay."],
  ["rent-letter", "landlord-mail", "Drafts a formal message to the landlord when something in the flat has to be repaired."],
  ["weekly-menu", "dinner-plan", "How we plan the week's dinners from leftovers and write the shopping list."],
  ["meeting-minutes", "clean-up-notes", "Makes tidy minutes from meeting notes, with decisions and tasks."],
  ["cv-tailoring", "adapt-resume", "Fits a resume to a job posting, truthfully."],
  ["bike-service", "bicycle-check", "The yearly check of our bikes, from brakes to bolts."],
  ["tax-folder", "receipts-for-taxes", "Puts receipts into the groups that the tax return asks for."],
  ["child-story", "goodnight-story", "A calm story at bedtime with the child in the main role."],
  ["garden-calendar", "sowing-by-month", "What to plant and harvest each month in our garden."],
  ["house-viewing", "flat-visit-questions", "What to check and ask when we visit a flat we may rent."],
  ["medicine-times", "pill-schedule", "A daily table of which medicine to take when."],
  ["changelog-entry", "release-notes", "Turns commits into release notes that users understand."],
  ["running-plan", "race-training", "A training plan for a race with rest days."],
  ["insurance-claim", "damage-report", "Collects photos, a list and dates for the insurance after damage."],
  ["energy-bill", "check-power-bill", "Compares the electricity bill with the meter and looks for a cheaper tariff."],
  ["recipe-scaling", "cook-for-more", "Changes the amounts of a recipe for another number of people."],
  ["car-sale", "sell-the-car", "How to sell our car, from the advert to the handover."],
  ["budget-month", "monthly-money", "Our budget for a month from income and fixed costs."],
  ["bread-baking", "sourdough", "My timetable for a sourdough loaf."],
  ["quiz-night", "pub-quiz", "Quiz rounds with answers for friends in teams."],
]
const dir = path.join(os.tmpdir(), "fenir-skills-find")
fs.mkdirSync(dir, { recursive: true })
const server = openServer(dir), meaning = openMeaning(server), ready = Promise.withResolvers<void>()
const [owner] = server.db.prepare("SELECT id FROM people").all(), person = owner?.id as string | undefined ?? server.addPerson("Ana", "owner")
meaning.onReady(ready.resolve)
const look = setInterval(() => { const { problem } = meaning.state(); if (problem) ready.reject(new Error(problem)) }, 500)
await meaning.allow(person, true)
await ready.promise
clearInterval(look)
const of = (name: string, description: string) => meaning.of(`${name.replaceAll("-", " ")}. ${description}`, AbortSignal.timeout(100_000))
const had = await Promise.all(wanted.map(async (w) => ({ name: w.name, vector: await of(w.name, w.description) })))
const same: number[] = [], others: [number, string][] = []
let first = 0
for (const [name, other, description] of again) {
  const v = await of(other, description), near = had.map((h) => ({ name: h.name, like: likeness(v, h.vector) })).sort((a, b) => b.like - a.like)
  if (near[0]!.name === name) first++
  same.push(near.find((n) => n.name === name)!.like)
  for (const n of near) if (n.name !== name) others.push([n.like, `${other} and ${n.name}`])
}
for (const [i, a] of had.entries()) for (const b of had.slice(i + 1)) others.push([likeness(a.vector, b.vector), `${a.name} and ${b.name}`])
others.sort(([a], [b]) => b - a)
console.log(`The same work: ${same.toSorted((a, b) => a - b).map((x) => x.toFixed(2)).join(" ")}. Nearest of all in ${first} of ${again.length}`)
console.log(`Other work, the nearest of ${others.length}: ${others.slice(0, 12).map(([x, what]) => `${x.toFixed(2)} ${what}`).join(", ")}`)
for (const limit of [0.35, 0.4, 0.45, 0.5, 0.55]) console.log(`From ${limit}: ${same.filter((x) => x >= limit).length} of ${same.length} that are the same, ${others.filter(([x]) => x >= limit).length} of ${others.length} that aren't`)
await meaning.close()
server.close()
process.exit()
