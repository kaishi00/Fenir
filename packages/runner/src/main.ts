// fenir-runner: lets a Fenir server run commands on this computer.
//   node main.ts pair <address> <code>
//   node main.ts run
//   node main.ts run --line       the same, in a virtual machine that has no network. All goes through this program's input and output
//   node main.ts leave        before this is removed: ends the commands that still run, and on Windows takes back what contained ones were given
//   node main.ts check        says whether this computer can contain commands
import { createHash } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { json, text } from "node:stream/consumers"
import { parseArgs } from "node:util"
import { lineOf, openLine, type Line } from "@fenir/home"
import { openAsks } from "./asks.ts"
import { openSoFar } from "./so-far.ts"
import { openBrowsing } from "./browsers.ts"
import { openCode } from "./code.ts"
import { checkContainment, forgetGrants } from "./containment.ts"
import { askToStop, freeFile, probe } from "./holder.ts"
import { openJobs } from "./jobs.ts"
import { checkAddress, Removed, runLoop } from "./loop.ts"
import { openMachines } from "./ssh.ts"
import { openRecords, writeDurable } from "./records.ts"

const { values, positionals: [action, ...rest] } = parseArgs({
  allowPositionals: true,
  options: { dir: { type: "string", default: path.join(os.homedir(), ".fenir", "runner") }, line: { type: "boolean", default: false } },
})
const dir = path.resolve(values.dir)
const identityFile = path.join(dir, "identity.json")

/** Two runners on one record would undo each other's count. */
async function onlyOne(): Promise<void> {
  const at = process.platform === "win32" ? `\\\\.\\pipe\\fenir-runner-${createHash("sha256").update(dir.toLowerCase()).digest("hex")}` : path.join(dir, "runner.sock")
  const listen = async () => {
    const s = net.createServer((c) => c.destroy())
    s.listen(at)
    await once(s, "listening")
    s.unref()
  }
  try { return await listen() } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw e }
  const other = net.connect(at)
  const alive = await once(other, "connect").then(() => true, () => false)
  other.destroy()
  if (alive) throw new Error("A runner already uses this folder")
  fs.rmSync(at, { force: true }) // left by one that was killed
  await listen()
}

/** Who it is comes over the line, new each time, and so does the way to everything else. */
async function overLine(): Promise<Line> {
  console.log = console.error // the output is the line
  const line = openLine(lineOf(process.stdin, process.stdout))
  void line.ended.then(() => process.exit(0)) // the one who holds it starts another
  const who = await json(line.through("who")) as object, [address, out] = await Promise.all(["server", "out"].map(async (door) => {
    const entry = line.entry(door)
    entry.listen(0, "127.0.0.1")
    await once(entry, "listening")
    return `http://127.0.0.1:${(entry.address() as net.AddressInfo).port}`
  }))
  // The disk in here seems to have more room than the one it is kept on.
  const look = async () => { const free = await text(line.through("free")); fs.writeFileSync(`${path.join(dir, freeFile)}.new`, free); fs.renameSync(`${path.join(dir, freeFile)}.new`, path.join(dir, freeFile)) }
  await look()
  setInterval(() => { look().catch(() => {}) }, 2000).unref()
  writeDurable(identityFile, JSON.stringify({ ...who, address, out, containedOnly: true }))
  return line
}

if (action === "pair") {
  const [address, code] = rest
  if (!address || !code) throw new Error("Usage: pair <address> <code>")
  if (fs.existsSync(identityFile)) throw new Error(`This computer is already paired. To pair it again, delete ${identityFile}`)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const r = await fetch(new URL("/v1/pair", checkAddress(address)), {
    method: "POST", redirect: "error", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, name: os.hostname(), platform: process.platform }),
  })
  const answer = await r.json() as { secret?: string; error?: string }
  if (!r.ok || !answer.secret) throw new Error(answer.error ?? `The server answered ${r.status}`)
  writeDurable(identityFile, JSON.stringify({ address, secret: answer.secret }))
  console.log("Paired")
} else if (action === "run") {
  if (values.line) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  else if (!fs.existsSync(identityFile)) throw new Error("Pair this computer first")
  await onlyOne()
  const line = values.line ? await overLine() : undefined
  const { address, secret, server, idleMs, containedOnly } = JSON.parse(fs.readFileSync(identityFile, "utf8"))
  const closing = new AbortController()
  // Killing the runner instead leaves its commands running, for a restart or an update. The one on the server's own computer always leaves them.
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => { if (server || line) process.exit(0); closing.abort() })
  process.on("message", (m) => { if (m === "shutdown") closing.abort() }) // Windows has no signal for it
  // Started by the server of this computer, which starts another when it is back.
  if (server) process.on("disconnect", () => process.exit(0))
  console.log("Running")
  const browsing = openBrowsing({ dir, shared: containedOnly === true, ...(line ? { wayOut: () => line.entry("out") } : {}) }), code = openCode({ dir, shared: containedOnly === true }), records = openRecords(path.join(dir, "records"))
  const jobs = openJobs({ dir, records, desks: code.desks, clear: code.clear }), asks = openAsks({ address, secret, can: { browser: browsing.doing, jobs: jobs.doing, output: openSoFar({ dir, records }), code: code.doing, machines: openMachines({ dir, shared: containedOnly === true }).doing } })
  const removed = await runLoop({ address, secret, records, late: jobs.late, waits: jobs.waits, closing: closing.signal, local: server !== undefined || line !== undefined, idleMs, busy: () => asks.busy() || browsing.busy() || code.busy(), log: (line) => console.log(line) }).then(() => false, (e) => { if (e instanceof Removed) return true; throw e })
  if (removed) console.log(`${new Removed().message} To do that, delete ${identityFile} first. What bots made here is still in ${path.join(dir, "jobs")}. Delete that too if you want nothing of it.`)
  await asks.close()
  await browsing.close()
  await code.close()
  process.exit(removed ? 1 : 0)
} else if (action === "leave") {
  if (fs.existsSync(path.join(dir, "records"))) {
    const records = openRecords(path.join(dir, "records")), open = records.open()
    const lost = open.some((id) => { const how = records.outcome(id)?.outcome; return how?.kind === "unknown" && how.why === "stop-unconfirmed" })
    const run = open.filter((id) => records.stage(id) !== "ended") // also one that was only just given a holder
    await Promise.all(run.map((id) => askToStop(records.folder(id), "person").catch((e) => { console.error(`Couldn't stop a command: ${(e as Error).message}`) })))
    // Their holders end what doesn't end when it is asked to, which takes some seconds.
    const over = await Promise.all(run.map(async (id) => {
      for (const end = Date.now() + 15_000; records.stage(id) !== "ended"; await new Promise((r) => setTimeout(r, 100)))
        if (Date.now() > end || (await probe(records.folder(id)).catch(() => "alive") === "gone" && records.stage(id) !== "ended")) return false // or nobody holds it anymore
      return records.outcome(id)?.outcome.kind !== "unknown"
    }))
    await forgetGrants(dir)
    if (lost || over.includes(false)) process.exit(1)
  }
  process.exit(0)
} else if (action === "check") {
  const { ok, missing } = await checkContainment()
  const setup = { linux: "sudo sh scripts/setup/linux.sh", win32: "scripts/setup/windows.ps1, as administrator" }[process.platform as string]
  console.log(ok ? "This computer can contain commands." : `This computer can't contain commands yet:\n${missing.map((m) => `  ${m}`).join("\n")}${setup ? `\nTo set it up, run ${setup}` : ""}`)
  process.exit(ok ? 0 : 1)
} else throw new Error("Usage: pair <address> <code> | run | leave | check")
