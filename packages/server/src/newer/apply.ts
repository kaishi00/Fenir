// Installs an update that the server asked for, as root or Windows' own system account. A unit, a job or a task that
// server.sh or server.ps1 made starts it once the server has left wanted.json in its folder:
//   node apply.ts <the server's folder> [the owner's SID, on Windows]
// The server isn't trusted here, and neither is what is in its folder: nothing is written there, only what Fenir signed is
// installed, and never an older version. What came of it is in said.json in a folder that only an administrator can change.
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { object, text } from "@fenir/protocol"
import { believed, installed, isNewer, keys, type Newer } from "./release.ts"

export type Outcome = "installed" | "work" | "back" | "failed"
/** `work`: something had begun, and nothing was changed. `back`: it didn't start, so the version before runs. `failed`: nothing was changed. */
export type Said = { version: string; outcome: Outcome; at: number }

const here = path.join(import.meta.dirname, "..", "..", "..", "..")
const placeOf = (app: string) => process.platform === "win32" ? path.join(path.dirname(app), "update") : `${app}-update`
const folderIn = (data: string) => path.join(data, "update")

/** What the server does: the file is in `update` in its folder already. `now`: whatever is at work. */
export function ask(data: string, { version, file, signed }: Newer, now: boolean): void {
  const at = path.join(folderIn(data), "wanted.json")
  fs.writeFileSync(`${at}.new`, JSON.stringify({ version, file: file.name, now, ...signed }), { mode: 0o600 })
  fs.renameSync(`${at}.new`, at)
}
export function said(app = here): Said | undefined {
  try { return JSON.parse(fs.readFileSync(path.join(placeOf(app), "said.json"), "utf8")) as Said } catch { return undefined }
}

/** Only a file, and not what a link leads to. It never waits, as it would for a pipe. */
function plain(file: string): number {
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants
  if (!fs.lstatSync(file).isFile()) throw new Error("Not a file")
  const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
  if (fs.fstatSync(fd).isFile()) return fd
  fs.closeSync(fd)
  throw new Error("Not a file")
}
const longest = 1 << 21
function short(file: string): string {
  const fd = plain(file)
  try {
    if (fs.fstatSync(fd).size > longest) throw new Error("Too long")
    return fs.readFileSync(fd, "utf8")
  } finally { fs.closeSync(fd) }
}

/** The signed file, in a folder of its own that the server can't reach. Checked there, so that it can't be changed after. */
export function take(data: string, into: string, than: { version: string; system: string }, by = keys): { version: string; file: string; now: boolean } {
  const w = object(JSON.parse(short(path.join(folderIn(data), "wanted.json"))), "wanted"), r = believed(text(w.of, "of"), text(w.signature, "signature"), by)
  const f = r.files.find((x) => x.system === than.system)
  if (!f || !isNewer(r.version, than.version)) throw new Error("It isn't a newer version for this computer")
  const from = plain(path.join(folderIn(data), f.name)), file = path.join(into, f.name), to = fs.openSync(file, "wx", 0o600), hash = createHash("sha256"), part = Buffer.alloc(1 << 20)
  try {
    let size = 0
    for (let n: number; (n = fs.readSync(from, part)) > 0;) {
      if ((size += n) > f.size) throw new Error("It isn't the file that was signed")
      hash.update(part.subarray(0, n))
      fs.writeSync(to, part, 0, n)
    }
  } finally { fs.closeSync(from); fs.closeSync(to) }
  if (hash.digest("hex") !== f.sha256) throw new Error("It isn't the file that was signed")
  return { version: r.version, file, now: w.now === true }
}

function install(folder: string, now: boolean, owner: string | undefined, log: number): Outcome {
  const stdio = ["ignore", log, log] as ["ignore", number, number], setup = path.join(folder, "scripts", "setup")
  let code: number | null
  if (process.platform === "win32") {
    const node = path.join(folder, "node.exe"), shell = path.join(process.env.SystemRoot!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    execFileSync(node, [path.join(setup, "links.ts"), folder], { stdio })
    code = spawnSync(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(setup, "server.ps1"), "-Owner", owner!, "-Node", node, "-Said", path.join(folder, "said.txt"), ...(now ? [] : ["-Idle"])], { stdio }).status
    try { fs.writeSync(log, fs.readFileSync(path.join(folder, "said.txt"))) } catch { /* it said nothing */ }
  } else code = spawnSync("/bin/sh", [path.join(setup, "server.sh")], { stdio, env: { ...process.env, FENIR_UPDATE: "1", ...(now ? {} : { FENIR_IDLE: "1" }) } }).status
  return code === 0 ? "installed" : code === 3 ? "work" : code === 4 ? "back" : "failed"
}

function main(data: string, owner?: string): void {
  process.umask(0o022) // a job on a Mac has another one, and the server has to read what came of it
  const wanted = path.join(folderIn(data), "wanted.json"), than = installed(here), place = placeOf(here)
  if (!fs.existsSync(wanted)) return
  fs.mkdirSync(place, { recursive: true })
  fs.chmodSync(place, 0o755)
  for (const old of fs.readdirSync(place)) if (old.startsWith("new-")) fs.rmSync(path.join(place, old), { recursive: true, force: true }) // of one that was cut off
  const into = fs.mkdtempSync(path.join(place, "new-")), log = fs.openSync(path.join(place, "log.txt"), "w", 0o600)
  let version = "", outcome: Outcome = "failed"
  try {
    if (!than) throw new Error("Fenir was installed from its source")
    let it: ReturnType<typeof take>
    // Asked once, done once: a start after this one finds nothing.
    try { it = take(data, into, than) } finally { fs.rmSync(wanted, { force: true }) }
    version = it.version
    const windows = process.platform === "win32"
    execFileSync(windows ? path.join(process.env.SystemRoot!, "System32", "tar.exe") : "tar", ["-xf", it.file, "-C", into], { stdio: ["ignore", log, log] })
    outcome = install(path.join(into, `fenir-${version}-${than.system}`), it.now, owner, log)
  } catch (e) { fs.writeSync(log, `${(e as Error).stack}\n`) } finally {
    fs.closeSync(log)
    fs.rmSync(into, { recursive: true, force: true })
  }
  // Only what came of it. What the scripts said can hold more than everyone here may read, so that stays in log.txt.
  const file = path.join(place, "said.json")
  fs.writeFileSync(`${file}.new`, JSON.stringify({ version, outcome, at: Date.now() } satisfies Said), { mode: 0o644 })
  fs.chmodSync(`${file}.new`, 0o644)
  fs.renameSync(`${file}.new`, file)
  console.log(`${version || "Nothing"}: ${outcome}`)
}

if (import.meta.main) {
  const [data, owner] = process.argv.slice(2)
  if (!data) throw new Error("Usage: apply.ts <the server's folder> [the owner's SID]")
  main(data, owner)
}
