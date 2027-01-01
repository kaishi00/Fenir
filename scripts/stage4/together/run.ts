// Tries eleven everyday jobs with a real model in two ways: one task does all of a job, or several tasks do it together.
//   node scripts/stage4/together/run.ts --dir <data folder> --account "Z.ai" --model glm-5.4 --out <folder> [--most 2000000] [--longest 131072] [--at-once 2] [--only weekend,six] [--ways one,group] [--times 1]
// The data folder is only read, for the key. What this model did before, by what is in --out, isn't tried again.
import fs from "node:fs"
import path from "node:path"
import { parseArgs } from "node:util"
import { accountIn, counted, type Asked } from "./account.ts"
import { player } from "./dry.ts"
import { jobs } from "./jobs.ts"
import { report } from "./report.ts"
import { tryJob, type Result, type Way } from "./try.ts"

const { values: v } = parseArgs({ options: { dir: { type: "string" }, account: { type: "string" }, model: { type: "string" }, out: { type: "string" }, most: { type: "string", default: "2000000" }, longest: { type: "string", default: "131072" }, "at-once": { type: "string", default: "2" }, only: { type: "string" }, ways: { type: "string", default: "one,group" }, times: { type: "string", default: "1" }, dry: { type: "boolean", default: false } } })
if (!v.out || (!v.dry && !(v.dir && v.account && v.model))) throw new Error("Usage: run.ts --dir <data folder> --account <a part of its name> --model <id> --out <folder>, or --dry --out <folder> to try it without a model")
const out = path.resolve(v.out), file = path.join(out, "results.jsonl"), most = Number(v.most), longest = Number(v.longest), only = v.only?.split(",")
if (!(most > 0) || !(longest > 0) || !(Number(v["at-once"]) > 0) || !(Number(v.times) > 0)) throw new Error("--most, --longest, --at-once and --times take a number")
fs.mkdirSync(out, { recursive: true })
const model = v.dry ? "dry" : v.model!, slow = v.dry ? 0.02 : 1
// What another model did in the same folder says nothing about this one.
const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Result) : []
if (before.some((r) => !r.model)) throw new Error(`${file} doesn't say which model its results are from. Add "model" to its lines, or take a new folder.`)
const results = before.filter((r) => r.model === model)
const account = await counted(v.dry ? player(jobs[0]!, "one") : accountIn(path.resolve(v.dir!), v.account!), { log: path.join(out, "requests.jsonl"), most, longest, atOnce: Number(v["at-once"]) })
if (!account.models.some((m) => m.id === model)) throw new Error(`There is no model ${model}. There are: ${account.models.map((m) => m.id).join(", ")}`)

for (let n = 1; n <= Number(v.times); n++) for (const [i, job] of jobs.entries()) for (const way of (i + n) % 2 ? v.ways.split(",").toReversed() as Way[] : v.ways.split(",") as Way[]) { // neither way always goes first
  if ((only && !only.includes(job.id)) || results.some((r) => r.job === job.id && r.way === way && r.n === n && !r.problem)) continue
  const needs = Math.max(100_000, ...results.map((r) => 1.5 * (r.input + r.output))) + longest * Number(v["at-once"]) // or it would be ended in the middle
  if (account.spent() + needs > most) { console.log(`${job.id}, ${way}: not tried, since ${most - account.spent()} tokens are left and it could need ${Math.round(needs)}.`); continue }
  const run = `${job.id} ${way} ${n}`, had = account.spent(), r = await tryJob(job, way, n, { asker: v.dry ? player(job, way) : account.asker(run), model, slow, settle: v.dry ? 600 : 8000, longest: 20 * 60_000 })
  results.push(r)
  fs.appendFileSync(file, `${JSON.stringify(r)}\n`)
  fs.appendFileSync(path.join(out, "read.md"), `## ${run}: ${r.problem ?? (r.right ? "right" : "WRONG")}\n\n${r.checks.map((c) => `- ${c.ok ? "ok" : "**not**"}: ${c.name}${c.ok || !c.saw ? "" : ` (${c.saw.replace(/\s+/g, " ")})`}`).join("\n")}\n\n${r.script}\n\n`)
  console.log(`${run}: ${r.problem ?? (r.right ? "right" : `WRONG: ${r.checks.filter((c) => !c.ok).map((c) => c.name).join("; ")}`)}, ${r.seconds} s, ${r.requests} requests, ${account.spent() - had} tokens, ${account.spent()} in all`)
}
const asked: Asked[] = account.asked.filter((q) => q.model === model)
fs.writeFileSync(path.join(out, "report.md"), report(results, asked, model))
console.log(fs.readFileSync(path.join(out, "report.md"), "utf8"))
process.exit(0)
