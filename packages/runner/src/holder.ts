// One process that holds one command from start to end, so the runner can
// restart or crash without losing it. Run as: node holder.ts <record folder>
//
// It listens, then claims the command, then starts it, then saves how it ended.
// So a claimed command that nobody listens for lost its holder, and whether it
// had any effect is unknown.
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import type { Fenir } from "@fenir/home"
import { tooLong, type Command, type Outcome, type Output } from "@fenir/protocol"
import { checkContainment, contain, type Contained } from "./containment.ts"
import { askFarToStop, holdFar, mayGoOn } from "./far.ts"
import { takeShare } from "./share.ts"
import { startTree, type Tree } from "./processes.ts"
import { openRecords, writeDurable, type Records } from "./records.ts"
import { openRoom } from "./room.ts"

/** "shutdown": this computer is turning off, so what the command did is left unknown. */
type By = "person" | "timeout" | "shutdown" | "disk"
/** Those that others can ask for. */
const reasons: readonly string[] = ["person", "timeout", "shutdown"] satisfies By[]
const stoppedBy = (by: By): Outcome => (by === "shutdown" ? { kind: "unknown", why: "shutdown" } : { kind: "stopped", by })
const windows = process.platform === "win32"
const graceMs = 5000
const saveAgainMs = 10_000

/** Each holder listens on a new name and puts it in its claim, so no leftover can answer for it. */
const newName = () => (windows ? `fenir-${randomBytes(16).toString("hex")}` : `s${randomBytes(6).toString("hex")}`)
/** Beside the command's folder, not in it: a Mac allows only 103 characters for the whole path. */
const address = (recordDir: string, name: string) => (windows ? `\\\\.\\pipe\\${name}` : path.join(path.dirname(recordDir), name))
const claim = (recordDir: string, name: string) =>
  writeDurable(path.join(recordDir, "claim.json"), JSON.stringify({ listens: name }), { exclusive: true })

/** Starts a holder that outlives this process. `again`: in place of one that is gone, for a command that goes on somewhere else (far.ts). */
export function startHolder(recordDir: string, again = false): void {
  const child = spawn(process.execPath, [import.meta.filename, path.resolve(recordDir), ...(again ? ["again"] : [])], {
    detached: true, stdio: "ignore", windowsHide: true, cwd: path.dirname(recordDir),
  })
  child.on("error", () => {}) // nothing was claimed, so it can be started again
  child.unref()
}

/** Connects to the holder that has the claim. Undefined: there is none. */
async function connect(recordDir: string): Promise<net.Socket | undefined> {
  let name: string
  try { name = JSON.parse(fs.readFileSync(path.join(recordDir, "claim.json"), "utf8")).listens } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw e
  }
  const at = address(recordDir, name), socket = net.connect(at)
  try { await once(socket, "connect") } catch (e) {
    const { code } = e as NodeJS.ErrnoException
    if (code === "ECONNREFUSED" && !windows) fs.rmSync(at, { force: true }) // left by a holder that was killed
    if (code === "ENOENT" || code === "ECONNREFUSED") return undefined
    throw e // too busy to answer, or not allowed: that doesn't mean it is gone
  }
  socket.on("error", () => {})
  return socket
}

/** After "gone", read the stage again: the holder may have just finished. */
export async function probe(recordDir: string): Promise<"alive" | "gone"> {
  const socket = await connect(recordDir)
  socket?.destroy()
  return socket ? "alive" : "gone"
}

/** Returns once the holder has been told. A command nobody has claimed yet is settled here and never starts. */
export async function askToStop(recordDir: string, by: By): Promise<void> {
  if (claim(recordDir, newName())) {
    openRecords(path.dirname(recordDir)).settle(path.basename(recordDir), stoppedBy(by))
    return
  }
  const socket = await connect(recordDir)
  if (!socket) { // one that goes on elsewhere is stopped by the holder that takes it up
    if (by === "person" && !fs.existsSync(path.join(recordDir, "end.json")) && mayGoOn(openRecords(path.dirname(recordDir)).command(path.basename(recordDir)))) askFarToStop(recordDir)
    return
  }
  const closed = new Promise((r) => socket.on("close", r))
  socket.resume()
  socket.end(by)
  await closed
}

/**
 * Contained commands of other spaces that run now, or may be about to. On
 * Windows they could read this one's files, so it has to wait for them.
 */
export function inTheWay(records: Records, c: Command, started: ReadonlySet<string> = new Set()): string[] {
  if (!windows || c.level !== "contained") return []
  return records.open().filter((id) => {
    const stage = records.stage(id), other = records.command(id)
    return other.space !== c.space && other.level === "contained" && (stage === "claimed" || (stage === "received" && started.has(id)))
  })
}

type Plan = Pick<Contained, "file" | "args" | "cwd" | "env"> & Partial<Contained>

/** How to start it, or why not. */
async function plan(c: Command, runner: string, work: string, output: string): Promise<Plan | { why: string }> {
  if (c.shell === "bash" && windows) return { why: "This computer runs PowerShell commands, not bash" }
  if (c.shell === "powershell" && !windows) return { why: "This computer runs bash commands, not PowerShell" }
  // PowerShell alone turns every failure into exit code 1, and prints in the system's old code page.
  const command = c.shell === "bash" ? c.command
    : `try { [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false) } catch {}\n${c.command}\n` +
      "if ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }"
  if (c.level === "ask") return { why: "This needs a person's approval, and Fenir can't ask for one yet" }
  if (c.level === "contained") {
    const { ok, missing } = await checkContainment()
    if (!ok) return { why: `This computer can't contain commands: ${missing.join("; ")}` }
    // The runner waits before it starts a holder. This is for one that was restarted in between.
    for (const id of inTheWay(openRecords(path.join(runner, "records")), c))
      if ((await probe(path.join(runner, "records", id)).catch(() => "alive")) === "alive") return { why: "A command of another space was running on this computer. Try again" }
    return boxOf(command, c.shell, { runner, space: c.space, job: c.job, output, hosts: [...c.hosts, ...c.near?.hosts ?? []], web: c.web === true, networks: c.home ?? [], fenir: c.near?.fenir })
  }
  // The household's runner, whatever the server says.
  if (identity(runner).containedOnly) return { why: "Here, everyone's commands have to be contained" }
  // Tried each time, by the account that the command would have.
  const open = serverFolder(runner).find((at) => { try { fs.readdirSync(at); return true } catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT" } })
  if (open !== undefined) return { why: "Fenir's server has the same account here as its commands, which could read everyone's data. So they have to be contained" }
  const { address: at } = identity(runner)
  return {
    cwd: work,
    ...(windows ? { file: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-Command", command] } : { file: "/bin/bash", args: ["-c", command] }),
    env: { ...process.env as Record<string, string>, ...(c.key && at ? { FENIR_ADDRESS: at, FENIR_KEY: c.key } : {}) },
  }
}

/** The box of a job: what is open in there is the same for its commands and for what works on its files. */
export function boxOf(command: string, shell: Command["shell"], o: { runner: string; space: string; job: string; output: string; hosts: string[]; web?: boolean; networks: string[]; fenir?: Fenir | undefined; readable?: string[] }): Promise<Contained> {
  const { runner } = o, job = jobOf(runner, o.space, o.job)
  return contain(command, shell, {
    work: path.join(job, "work"), home: path.join(job, "home"), temporary: path.join(job, "tmp"), runner, space: path.dirname(job), output: o.output,
    readable: [...readableFolders(runner), ...o.readable ?? []], closed: serverFolder(runner), hosts: o.hosts, web: o.web === true, homeClosed: identity(runner).containedOnly === true, networks: o.networks, out: identity(runner).out, fenir: o.fenir, door: identity(runner).address,
  })
}
export const jobOf = (runner: string, space: string, job: string) => path.join(runner, "jobs", space, job)

/** Whether every command here has to be in a box. */
export const onlyInBoxes = (runner: string): boolean => identity(runner).containedOnly === true

/** Tool folders in the owner's home that commands may read: {"readable": ["/path"]} in the runner's settings.json. */
function readableFolders(runner: string): string[] {
  const file = path.join(runner, "settings.json")
  if (!fs.existsSync(file)) return []
  const { readable = [] } = JSON.parse(fs.readFileSync(file, "utf8")) as { readable?: string[] }
  return readable.filter((p) => fs.existsSync(p))
}

/** The folder of the server that started this runner, if one did. It can be anywhere. */
function serverFolder(runner: string): string[] {
  const { server } = identity(runner)
  return server ? [server] : []
}
/** `room`: how many bytes each person's files may take, if several use this computer. `out`: the filter that stands outside this computer, if it is a machine inside another. */
function identity(runner: string): { address?: string; server?: string; containedOnly?: true; room?: number; out?: string } {
  const file = path.join(runner, "identity.json")
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {}
}

/** All of it up to this many bytes. */
const short = 8000
/** Of a longer one, the first 1,000 and last 1,200 characters. A character is at most 4 bytes. `all`: how many bytes there were, if the file hasn't all. */
export function readOutput(recordDir: string, all?: number): Output | undefined {
  const file = path.join(recordDir, "output.log")
  if (!fs.existsSync(file)) return undefined
  const fd = fs.openSync(file, "r")
  try {
    const bytes = fs.fstatSync(fd).size
    const part = (from: number, length: number) => {
      const buffer = Buffer.alloc(length)
      return Array.from(buffer.subarray(0, fs.readSync(fd, buffer, 0, length, from)).toString("utf8"))
    }
    if (bytes <= short) return { bytes, head: part(0, bytes).join(""), tail: "" }
    const head = part(0, 4000).slice(0, 1000).join(""), from = Math.max(Buffer.byteLength(head), bytes - 4800) // nothing twice
    return { bytes: all ?? bytes, head, tail: part(from, bytes - from).slice(-1200).join("") }
  } finally { fs.closeSync(fd) }
}

async function hold(recordDir: string, again: boolean): Promise<void> {
  const id = path.basename(recordDir)
  const records = openRecords(path.dirname(recordDir))
  const command = records.command(id)

  const asked = Promise.withResolvers<By>()
  const server = net.createServer((socket) => {
    let said = ""
    socket.on("error", () => {})
    socket.on("data", (d) => { said = (said + d).slice(0, 16) })
    socket.on("end", () => { if (reasons.includes(said)) asked.resolve(said as By) })
  })
  const name = newName()
  server.listen(address(recordDir, name))
  try { await once(server, "listening") } catch (e) {
    // Such as a folder whose path is too long. Trying again would fail the same way, so it is said.
    if (claim(recordDir, name)) records.settle(id, { kind: "refused", why: `Couldn't start it: ${(e as Error).message}` })
    return
  }
  // Replaced only here, where the last one is known to be gone. Windows may refuse to replace such a file, so it goes first.
  if (again && windows) fs.rmSync(path.join(recordDir, "claim.json"), { force: true, maxRetries: 5 })
  if (again && !windows) writeDurable(path.join(recordDir, "claim.json"), JSON.stringify({ listens: name }))
  else if (!claim(recordDir, name)) {
    server.close()
    return
  }

  const runner = path.dirname(path.dirname(recordDir)), file = path.join(recordDir, "output.log")
  // The result exists only here until it is saved, so a full disk is waited out.
  const save = async (outcome: Outcome, bytes?: number): Promise<void> => {
    while (fs.existsSync(recordDir)) {
      try {
        records.settle(id, outcome, readOutput(recordDir, bytes))
        break
      } catch { await new Promise((r) => setTimeout(r, saveAgainMs)) }
    }
  }
  if (!command.machine) await save(await run(command, runner, file, asked))
  // The household's runner, whatever the server says. And never one that isn't the owner's: the keys are theirs.
  else if (identity(runner).containedOnly || command.level === "contained") await save({ kind: "refused", why: "Only the bots of Fenir's owner can use other machines" })
  else await holdFar({ command, recordDir, runner, asked: asked.promise, save })
  server.close()
}

/** The runner keeps it there (main.ts), if this computer is a machine inside another. */
export const freeFile = "free"
function freeOutside(runner: string): number {
  try { return Number(fs.readFileSync(path.join(runner, freeFile), "utf8")) } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return Infinity; throw e }
}

/** No timer waits longer. */
const longestTimer = 2 ** 31 - 1
async function run(c: Command, runner: string, outputFile: string, asked: PromiseWithResolvers<By>): Promise<Outcome> {
  const refused = (e: unknown): Outcome => ({ kind: "refused", why: `Couldn't start it: ${(e as Error).message}` })
  const job = jobOf(runner, c.space, c.job), work = path.join(job, "work")
  let how: Plan | undefined, output: number, tree: Tree, stop: By | undefined, room: Awaited<ReturnType<typeof openRoom>> | undefined
  void asked.promise.then((by) => { stop = by })
  try {
    fs.mkdirSync(work, { recursive: true, mode: 0o700 })
    const { containedOnly, room: given } = identity(runner), disk = c.portion?.disk, most = given ?? (disk ? disk * 1e9 : disk)
    // What the owner changed while it waited here counts too.
    const hours = containedOnly ? c.portion?.hours ?? null : null
    if (hours !== null && (c.timeoutMs ?? Infinity) > hours * 3600_000) return { kind: "refused", why: tooLong(hours) }
    if (containedOnly) takeShare(c.space, c.portion) // this process too, and all that it starts
    if (containedOnly && process.platform === "linux") {
      const records = openRecords(path.join(runner, "records")), theirs = () => records.open().filter((id) => records.command(id).space === c.space)
      const alone = !theirs().some((id) => id !== c.id && records.stage(id) === "claimed")
      room = await openRoom({ folder: path.join(runner, "jobs", c.space), outputs: () => [...theirs().map((id) => path.join(records.folder(id), "output.log")), path.join(runner, "code", c.space)].filter((f) => fs.existsSync(f)), alone, outside: () => freeOutside(runner), ...(most === undefined ? {} : { most }) })
      if ("why" in room) return { kind: "refused", why: room.why }
    }
    const answer = await plan(c, runner, work, outputFile)
    if ("why" in answer) return { kind: "refused", why: answer.why }
    how = answer
    output = fs.openSync(outputFile, "a", 0o600)
    if (stop) { // asked while it was still being prepared, so it never starts
      fs.closeSync(output)
      await how.close?.().catch(() => {})
      return stoppedBy(stop)
    }
    tree = startTree({ ...how, mark: randomBytes(16).toString("hex"), output })
  } catch (e) {
    await how?.close?.().catch(() => {})
    return refused(e)
  }
  let limit: NodeJS.Timeout | undefined
  const until = (left: number): void => { limit = setTimeout(() => { if (left > longestTimer) until(left - longestTimer); else asked.resolve("timeout") }, Math.min(left, longestTimer)) }
  if (c.timeoutMs !== undefined) until(c.timeoutMs)
  const over = new AbortController()
  let stopping = false, full: string | undefined
  if (room && "watch" in room) room.watch(over.signal).then((why) => { full = why; asked.resolve("disk") }, (e) => { if (!over.signal.aborted) { full = `${(e as Error).message}.`; asked.resolve("disk") } })
  const stopped = asked.promise.then(async (by): Promise<Outcome> => {
    stopping = true
    return (await tree.stop(graceMs)) ? stoppedBy(by) : { kind: "unknown", why: "stop-unconfirmed" }
  })
  try {
    const outcome = await Promise.race([stopped, tree.exited.then((exitCode): Outcome | Promise<Outcome> => (stopping ? stopped : { kind: "ended", exitCode }))])
    over.abort()
    if (outcome.kind === "stopped" && outcome.by === "disk") try { fs.writeSync(output, `\n[Fenir] Stopped. ${full}\n`) } catch { /* no room for it, but how it ended still counts */ }
    if (outcome.kind === "ended" && room && "after" in room) {
      const why = await room.after().catch(() => undefined)
      if (why) try { fs.writeSync(output, `\n[Fenir] It ended, but the next one that adds files is stopped. ${why}\n`) } catch { /* the same */ }
    }
    if (how.close) {
      if (outcome.kind === "ended") await tree.stop(0) // what it left running loses its limits' other half, the network filter
      const blocked = how.blocked!()
      if (blocked.length) try { fs.writeSync(output, `\n[Fenir] Containment refused:\n${blocked.slice(0, 20).map((l) => `- ${l}\n`).join("")}`) } catch { /* no room for it, but how it ended still counts */ }
    }
    return outcome
  } catch (e) { return refused(e) }
  finally {
    clearTimeout(limit)
    over.abort()
    fs.closeSync(output)
    await how.close?.().catch(() => {})
  }
}

if (import.meta.main) {
  await hold(path.resolve(process.argv[2]!), process.argv[3] === "again")
  process.exit(0) // whatever a stop couldn't end doesn't keep the holder
}
