// Tries stage 1 on a real computer and writes down what happened.
//   node scripts/stage1/run-all.ts                         every test, on this computer
//   node scripts/stage1/run-all.ts code                    a code that pairs a computer
//   node scripts/stage1/run-all.ts computers               the paired computers and their state
//   node scripts/stage1/run-all.ts <check> <computer>      restart, power, sleep or network, with its name or id
//   node scripts/stage1/run-all.ts chatgpt | later         the ChatGPT plan, now and hours later
// All but the first need FENIR_SERVER (its address), FENIR_NAME and FENIR_PASSWORD.
// The tests' results go in docs/stage-1-results.md, the others' in contract/checks.json.
import { execFileSync } from "node:child_process"
import path from "node:path"
import { run } from "node:test"
import { parseArgs } from "node:util"
import readline from "node:readline/promises"
import type { System } from "../../contract/behaviors.ts"
import { record, type Check } from "../../contract/checks.ts"
import { Broken, chatgpt, chatgptAnswers, goesOff, outOfReach, unconfirmed, type Api, type Live } from "./live.ts"
import { save, type Row } from "./results.ts"

const root = path.join(import.meta.dirname, "..", "..")
const { values, positionals: [check, computer] } = parseArgs({ allowPositionals: true, options: { model: { type: "string" }, results: { type: "string" } } })
const when = new Date().toISOString().slice(0, 10)
const results = values.results ?? path.join(root, ...(check ? ["contract", "checks.json"] : ["docs", "stage-1-results.md"]))
const systems: Record<string, System> = { linux: "Linux", darwin: "Mac", win32: "Windows" }

const parts: Record<string, string[]> = {
  "Commands": ["packages/runner/test/holder.test.ts", "packages/runner/test/processes.test.ts", "packages/runner/test/records.test.ts"],
  "Crashes": ["packages/server/test/crash.test.ts"],
  "Escapes": ["packages/runner/test/containment.test.ts", "gate/crossing.test.ts"],
  "Real work": ["packages/runner/test/builds.test.ts"],
}

async function tests(): Promise<void> {
  const system = systems[process.platform]!, rows: Row[] = [], worked = new Map<string, string>()
  console.log(`Trying everything on this ${system} computer. This takes several minutes.\n`)
  let failed = 0
  for (const [part, files] of Object.entries(parts)) {
    const events = run({ files: files.map((f) => path.join(root, f)), concurrency: true })
    events.on("test:diagnostic", ({ message }) => {
      const found = /^(.+?): (\{"kind".*\})$/m.exec(message)
      if (!found) return
      const o = JSON.parse(found[2]!)
      const works = o.kind === "ended" && o.exitCode === 0
      const result = o.kind === "missing" ? "not installed" : works ? "works" : "doesn't work yet"
      worked.set(found[1]!, result)
      console.log(result === "doesn't work yet" ? `${result}: ${message}` : `${result}: ${found[1]}`)
    })
    const broken = new Set<string | undefined>()
    const note = (result: string) => (e: { name: string; file?: string; skip?: string | boolean; details: { type?: string; error?: Error } }) => {
      if (e.details.type === "suite") return
      // A file fails with its tests. Alone, it never got to them.
      if (e.name.endsWith(".ts") && (result === "passed" || broken.has(path.resolve(e.name)))) return
      if (result === "failed") broken.add(e.file)
      const said = e.skip ? "not for this system" : result
      const name = e.name.endsWith(".ts") ? path.basename(e.name) : e.name
      rows.push({ system, part, check: name, result: said, when })
      if (said !== "passed" || !name.startsWith("records: ")) console.log(`${said}: ${name}`)
      if (said !== "failed") return
      failed++
      console.log(e.details.error?.cause ?? e.details.error)
    }
    events.on("test:pass", note("passed"))
    events.on("test:fail", note("failed"))
    for await (const _ of events); // until all have run
  }
  for (const r of rows) {
    const name = /^records: (.+)$/.exec(r.check)?.[1]
    if (name) Object.assign(r, { check: name, result: r.result === "passed" ? worked.get(name) ?? "unclear" : r.result })
  }
  save(results, rows)
  console.log(`\n${rows.length} checks, ${failed} failed. Written to ${path.relative(process.cwd(), results)}`)
  process.exitCode = failed ? 1 : 0
}

async function live(): Promise<void> {
  const { FENIR_SERVER: address, FENIR_NAME: name, FENIR_PASSWORD: password } = process.env
  if (!address || !name || !password) throw new Error("Set FENIR_SERVER to the server's address, and FENIR_NAME and FENIR_PASSWORD to yours first")
  let secret = ""
  const api: Api = async (method, at, body) => {
    const r = await fetch(new URL(at, address), { method, headers: secret ? { authorization: `Bearer ${secret}` } : {}, ...(body ? { body: JSON.stringify(body) } : {}) })
    const answer = await r.json() as any
    if (!r.ok) throw new Error(answer.error ?? `The server answered ${r.status}`)
    return answer
  }
  secret = (await api("POST", "/v1/sign-in", { name, password, device: "Stage 1 checks", keep: "secret" })).secret
  try { await checkWith(api) } finally { await api("DELETE", "/v1/sign-in").catch(() => console.log("This check is still signed in. End \"Stage 1 checks\" under your devices.")) }
}

async function checkWith(api: Api): Promise<void> {
  if (check === "code") return console.log((await api("POST", "/v1/runners/code")).code)
  const { space } = await api("GET", "/v1/me"), { runners } = await api("GET", "/v1/runners")
  if (check === "computers") {
    for (const r of runners) console.log(`${r.name} (${systems[r.platform] ?? r.platform}): ${r.connection}, id ${r.id}`)
    return
  }
  const plan = check === "chatgpt" || check === "later"
  const [runner, another] = runners.filter((r: any) => r.name === computer || r.id === computer)
  if (another) throw new Error(`Several paired computers are called ${computer}. Use the id that \`computers\` shows`)
  if (!plan && !runner) throw new Error(`No paired computer is called ${computer ?? "that"}. Paired: ${runners.map((r: any) => r.name).join(", ") || "none"}`)
  const input = readline.createInterface({ input: process.stdin, output: process.stdout })
  const l: Live = { api, space, runner, tell: (line) => console.log(`\n${line}`), ask: (q) => input.question(q) }
  // The name, what to do, and the behaviors it shows.
  const off = (saw: string) => ["work.recover.no-redispatch", ...(saw.includes("waiting while away") ? ["work.disconnect.waits"] : [])]
  const checks: Record<string, [string, () => Promise<string>, (saw: string) => string[]]> = {
    restart: ["Restarted mid-command", () => goesOff(l, "restart"), (saw) => [...off(saw), "work.shutdown.restart"]],
    power: ["Cut off mid-command", () => goesOff(l, "power"), off],
    sleep: ["Asleep mid-command", () => outOfReach(l, "sleep"), () => ["work.disconnect.result-arrives"]],
    network: ["Moved to another network mid-command", () => outOfReach(l, "network"), () => ["work.disconnect.result-arrives"]],
    chatgpt: ["ChatGPT plan sign-in", () => chatgpt(l, values.model), () => ["chatgpt.sign-in"]],
    later: ["ChatGPT plan, hours after the sign-in", () => chatgptAnswers(l, values.model), () => ["chatgpt.sign-in"]],
  }
  const [name, go, shown] = checks[check!]!
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim()
  const commit = `${git("rev-parse", "--short=7", "HEAD")}${git("status", "--porcelain", "--", "packages") ? " with changes" : ""}`
  let saw: string, failed: (id: string) => boolean
  try {
    saw = await go()
    failed = (id) => id === "work.shutdown.restart" && saw.startsWith(unconfirmed)
  } catch (e) {
    process.exitCode = 1
    if (!(e instanceof Broken)) return console.log(`\n${name}: this showed nothing, so nothing is saved. ${(e as Error).message}`)
    saw = `failed: ${e.message}`
    failed = () => true
  } finally { input.close() }
  const shows: Check["shows"] = Object.fromEntries(shown(saw).map((id) => [id, failed(id) ? "failed" : "passed"]))
  console.log(`\n${name}: ${saw}`)
  for (const [id, result] of Object.entries(shows)) console.log(`${id}: ${result}`)
  if (Object.values(shows).includes("failed")) process.exitCode = 1
  record(results, { system: plan ? "Server" : systems[runner.platform]!, check: name, date: when, commit, saw, shows })
}

if (!check) await tests()
else if (["code", "computers", "restart", "power", "sleep", "network", "chatgpt", "later"].includes(check)) await live()
else throw new Error(`Unknown check ${check}. See the top of ${path.relative(process.cwd(), import.meta.filename)}`)
