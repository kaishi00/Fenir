// The folders that commands work in, one for each chat. Hands over a file that
// a bot gives its person, puts one there that the person gave the bot, and removes the folder of a deleted chat, with what
// this computer noted about its commands.
import { execFile, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { promisify } from "node:util"
import { integer, isId, object, text, type Command } from "@fenir/protocol"
import { CantDo, NoBox, type Doing } from "./asks.ts"
import { forgetGrants } from "./containment.ts"
import type { Desks } from "./desks.ts"
import { askToStop, jobOf, onlyInBoxes } from "./holder.ts"
import type { Records } from "./records.ts"

/** A stopped command has 5 seconds to end, and the server then has to hear of it. */
const endMs = 60_000
/** For this long, a command of a removed job can still be on its way here. */
const lateMs = 600_000

const pieceBytes = 1 << 20
/** What gives a file's parts: its size, and what is in it from a place on. */
type Open = { size: number; read(from: number): Promise<Buffer>; close(): Promise<unknown> }

/**
 * Opens a file through what works in the job's own box. Commands that still run can change the folder at any moment,
 * also between a look at a name and opening it. In the box that leads nowhere that they couldn't read themselves.
 */
async function openInBox(desks: Pick<Desks, "ask" | "keep">, space: string, job: string, file: string, signal: AbortSignal): Promise<Open> {
  const done = desks.keep(space, job) // the server can take its time with a part
  let id: unknown, size: number
  try {
    const is = object(await desks.ask(space, job, { do: "hand", path: file }, signal), "file")
    id = is.id
    size = integer(is.size, "size")
  } catch (e) { done(); throw e }
  return {
    size,
    read: async (from) => Buffer.from(text(object(await desks.ask(space, job, { do: "piece", id, from }, signal), "piece").bytes, "bytes"), "base64"),
    close: () => desks.ask(space, job, { do: "handed", id }, AbortSignal.timeout(10_000)).catch(() => {}).finally(done), // it ends with the box as well
  }
}
/** Without a box. Only where nothing runs in one, so that all that changes the folder may read whatever the runner can. */
async function openHere(work: string, name: string): Promise<Open> {
  const said = JSON.stringify(name.slice(0, 200)), none = new CantDo(`There is no file ${said} in this chat's folder`), at = path.resolve(work, name), to = fs.promises
  const real = await to.realpath(at).catch(() => { throw none })
  if (!real.startsWith(await to.realpath(work) + path.sep)) throw none
  if ((await to.stat(real)).isDirectory()) throw new CantDo(`${said} is a folder. Pack it into one file first`)
  const file = await to.open(real, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0)).catch(() => { throw none })
  try {
    const is = await file.stat()
    if (!is.isFile()) throw none
    if (is.nlink !== 1) throw new CantDo(`${said} is in more than one place on this computer. Make a copy of it, and give that`)
    return { size: is.size, read: async (from) => { const { bytesRead, buffer } = await file.read(Buffer.alloc(Math.min(pieceBytes, is.size - from)), 0, undefined, from); return buffer.subarray(0, bytesRead) }, close: () => file.close() }
  } catch (e) { await file.close(); throw e }
}

const inside = path.join(import.meta.dirname, "desk", "inside.mts")
/** What works in a box otherwise, asked one thing without one. Only where nothing runs in one. */
async function askHere(job: string, what: object, signal: AbortSignal): Promise<unknown> {
  const temporary = path.join(job, "tmp")
  await fs.promises.mkdir(temporary, { recursive: true, mode: 0o700 })
  const child = spawn(process.execPath, [inside], { cwd: path.join(job, "work"), env: { ...process.env, TMPDIR: temporary, TEMP: temporary }, stdio: ["pipe", "pipe", "ignore"], windowsHide: true, signal }), all: Buffer[] = []
  child.stdin.on("error", () => {})
  child.stdout.on("data", (d: Buffer) => { all.push(d) })
  child.stdin.end(`${JSON.stringify({ ...what, n: 1 })}\n`)
  await once(child, "close")
  const said = JSON.parse(Buffer.concat(all).toString().trim().split("\n").at(-1)!) as { none?: string; result?: unknown }
  if (said.none !== undefined) throw new CantDo(said.none)
  return said.result
}

/** A command can have left folders that not even their owner may open or change, as package managers do. `may`: what is needed in them. */
export async function openUp(folder: string, may = "u+rwx"): Promise<void> {
  if (process.platform === "win32") return
  // Each before what is in it, and never through a link.
  await promisify(execFile)("find", [folder, "-type", "d", "!", "-perm", `-${may}`, "-exec", "chmod", may, "{}", ";"], { maxBuffer: 1 << 24 }).catch(() => {})
}

/** `dir`: the runner's folder. `desks`: what reads the files of a job in its box. `clear`: ends what still works in a job's copy of a repository, and removes it. */
export function openJobs(o: { dir: string; records: Records; endMs?: number; desks?: Pick<Desks, "ask" | "keep">; clear?: (space: string, job: string) => Promise<void> }) {
  const { records } = o, gone = new Map<string, number>(), clearing = new Set<string>(), key = (space: string, job: string) => `${space} ${job}`

  async function empty(space: string, job: string): Promise<void> {
    const folder = path.join(o.dir, "jobs", space, job)
    await o.clear?.(space, job)
    if (!fs.existsSync(folder)) return
    await forgetGrants(folder)
    await openUp(folder)
    await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  async function drop(space: string, job: string, signal: AbortSignal): Promise<void> {
    gone.set(key(space, job), Date.now())
    const its = records.all().filter((id) => { const c = records.command(id); return c.space === space && c.job === job })
    const open = () => { const all = new Set(records.open()); return its.filter((id) => all.has(id)) }
    for (const end = Date.now() + (o.endMs ?? endMs); open().length && Date.now() < end; await pause(200)) {
      if (signal.aborted) throw new Error("Given up")
      for (const id of open()) if (records.stage(id) !== "ended") await askToStop(records.folder(id), "person").catch(() => {})
    }
    // Also if one couldn't be done with: a full disk can be why, and this makes room.
    await empty(space, job)
    const left = new Set(open())
    for (const id of its) if (!left.has(id)) records.forget(id)
    if (left.size) throw new Error("Its commands haven't ended yet")
  }

  /** Hands over one file of a job's folder, in pieces, after its size. */
  async function hand(space: string, job: string, name: string, part: (x: unknown) => Promise<void>, signal: AbortSignal): Promise<void> {
    const said = JSON.stringify(name.slice(0, 200)), work = path.join(jobOf(o.dir, space, job), "work")
    // Commands can't change what the folder itself is, only what is in it.
    if (name.includes("\0") || !o.desks || !(await fs.promises.lstat(work).catch(() => undefined))?.isDirectory()) throw new CantDo(`There is no file ${said} in this chat's folder`)
    const file = await openInBox(o.desks, space, job, name, signal).catch((e) => {
      if (!(e instanceof NoBox) || onlyInBoxes(o.dir) || records.open().some((id) => records.command(id).level === "contained")) throw e
      return openHere(work, name)
    })
    try {
      await part({ size: file.size })
      for (let from = 0; from < file.size;) {
        signal.throwIfAborted()
        const piece = await file.read(from)
        if (!piece.length) throw new CantDo(`${said} changed while it was read. Give it once it is finished`)
        await part(piece.toString("base64"))
        from += piece.length
      }
    } finally { await file.close() }
  }

  /** One part of a file that comes into a job's folder, which may be the first thing there. */
  async function take(space: string, job: string, w: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const name = text(w.name, "name"), folder = jobOf(o.dir, space, job), work = path.join(folder, "work")
    if (!isId(w.file) || !name || name === "." || name === ".." || /[/\\\0]/.test(name)) text(undefined, "name")
    if (gone.has(key(space, job))) throw new CantDo("This chat was deleted")
    if (clearing.has(key(space, job))) throw new CantDo("Its folder is being cleared")
    await fs.promises.mkdir(work, { recursive: true, mode: 0o700 })
    if (!o.desks || !(await fs.promises.lstat(work)).isDirectory()) throw new CantDo("This chat has no folder here")
    // Written down where no command reaches, so that only what this put into the folder is ever taken out of it again.
    const note = path.join(folder, "coming.json"), noted = (): string[] => { try { return JSON.parse(fs.readFileSync(note, "utf8")) as string[] } catch { return [] } }
    const keep = (all: string[]) => { if (all.length) fs.writeFileSync(note, JSON.stringify(all), { mode: 0o600 }); else fs.rmSync(note, { force: true }) }
    const left = noted(), half = `.fenir-coming-${randomUUID()}`, bytes = typeof w.bytes === "string" ? w.bytes : "", what = { do: "bring", file: w.file, name, from: integer(w.from, "from"), size: integer(w.size, "size"), bytes, end: w.end === true, half, left }
    const last = !what.end && what.from + Buffer.byteLength(bytes, "base64") === what.size
    if (last) keep([...left, half])
    const got = await o.desks.ask(space, job, what, signal).catch(async (e) => {
      if (!(e instanceof NoBox) || onlyInBoxes(o.dir) || records.open().some((id) => records.command(id).level === "contained")) throw e
      return await askHere(folder, what, signal)
    })
    if (last && !(got as { had?: boolean }).had) keep(noted().filter((n) => n !== half && !left.includes(n)))
    else if (last) keep(noted().filter((n) => n !== half)) // nothing was put there, so what was left still is
    return got
  }

  const doing: Doing = async (space, what, { signal, part }) => {
    const w = object(what, "what")
    if (w.do !== "drop" && w.do !== "clear" && w.do !== "hand" && w.do !== "take") throw new CantDo("This computer's Fenir is older than the server's, and doesn't know this")
    if (!isId(space) || !isId(w.job)) text(undefined, "job")
    const job = w.job as string
    if (w.do === "drop") return await drop(space, job, signal)
    if (w.do === "take") return await take(space, job, w, signal)
    if (w.do === "hand") return await hand(space, job, text(w.file, "file"), part, signal)
    // Its files alone: the chat goes on, and what is known of its commands stays.
    if (records.open().some((id) => { const c = records.command(id); return c.space === space && c.job === job && records.stage(id) !== "ended" })) throw new CantDo("A command of this chat still runs. Stop it first")
    const it = key(space, job)
    if (clearing.has(it)) throw new CantDo("They are already being cleared")
    clearing.add(it) // before anything is waited for, so that no command starts in between
    try { await empty(space, job) } finally { clearing.delete(it) }
  }
  return {
    doing,
    /** Whether its folder is being emptied. It starts after that, or its own files would go too. */
    waits: (c: Command): boolean => clearing.has(key(c.space, c.job)),
    /** Whether its job was just removed. It must not make the folder again. */
    late(c: Command): boolean {
      for (const [k, at] of gone) if (Date.now() - at > lateMs) gone.delete(k)
      return gone.has(key(c.space, c.job))
    },
  }
}
