// Starts what works on a job's files (inside.mts) in that job's box. A process of its own,
// since each can set up one box only. Run as: node main.ts <runner's folder> <space> <job>
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import path from "node:path"
import { checkContainment } from "../containment.ts"
import { boxOf, jobOf } from "../holder.ts"

const [runner, space, job] = process.argv.slice(2) as [string, string, string]
const inside = path.join(import.meta.dirname, "inside.mts"), windows = process.platform === "win32"
const { ok, missing } = await checkContainment()
if (!ok) { process.stdout.write(`${JSON.stringify({ n: 0, none: `This computer can't contain commands: ${missing.join("; ")}` })}\n`); process.exit(1) }
// On Windows nothing that is sent to a box's input arrives in it. So the requests go into a file beside the
// job's folders, which the box can read and can't change.
const folder = jobOf(runner, space, job), asks = windows ? path.join(folder, `asks-${randomBytes(9).toString("hex")}`) : undefined
if (asks) {
  for (const old of fs.readdirSync(folder)) if (old.startsWith("asks-")) fs.rmSync(path.join(folder, old), { force: true, maxRetries: 5 }) // of one that was killed
  fs.writeFileSync(asks, "", { flag: "wx", mode: 0o600 })
}
const forget = () => { if (asks) fs.rmSync(asks, { force: true, maxRetries: 5 }) }
const words = [process.execPath, inside, ...(asks ? [asks] : [])].map((w) => `'${w.replaceAll("'", windows ? "''" : "'\\''")}'`).join(" ")
const box = await (async () => boxOf(windows ? `& ${words}` : `exec ${words}`, windows ? "powershell" : "bash", { runner, space, job, output: path.join(runner, "desk.log"), hosts: [], networks: [], readable: [process.execPath, inside] }))().catch((e) => { forget(); throw e })
const child = spawn(box.file, box.args, { cwd: box.cwd, env: box.env, stdio: [asks ? "ignore" : "inherit", "inherit", "ignore"], windowsHide: true })
if (asks) {
  const add = (what: string | Buffer) => { try { fs.appendFileSync(asks, what) } catch { child.kill("SIGKILL") } }
  process.stdin.on("data", add).on("end", () => add("\0"))
}
child.on("error", () => {})
const end = () => child.kill("SIGKILL")
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, end)
await once(child, "close").catch(() => {})
await box.close().catch(() => {})
forget()
process.exit(0)
