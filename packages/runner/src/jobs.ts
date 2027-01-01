// Removes the folder that a deleted chat's commands worked in, and what this
// computer noted about them.
import { execFile } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { promisify } from "node:util"
import { isId, object, text, type Command } from "@fenir/protocol"
import { CantDo, type Doing } from "./asks.ts"
import { forgetGrants } from "./containment.ts"
import { askToStop } from "./holder.ts"
import type { Records } from "./records.ts"

/** A stopped command has 5 seconds to end, and the server then has to hear of it. */
const endMs = 60_000
/** For this long, a command of a removed job can still be on its way here. */
const lateMs = 600_000

/** A command can have left folders that not even their owner may open or change, as package managers do. `may`: what is needed in them. */
export async function openUp(folder: string, may = "u+rwx"): Promise<void> {
  if (process.platform === "win32") return
  // Each before what is in it, and never through a link.
  await promisify(execFile)("find", [folder, "-type", "d", "!", "-perm", `-${may}`, "-exec", "chmod", may, "{}", ";"], { maxBuffer: 1 << 24 }).catch(() => {})
}

/** `dir`: the runner's folder. `clear`: ends what still works in a job's copy of a repository, and removes it. */
export function openJobs(o: { dir: string; records: Records; endMs?: number; clear?: (space: string, job: string) => Promise<void> }) {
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

  const doing: Doing = async (space, what, { signal }) => {
    const w = object(what, "what")
    if (w.do !== "drop" && w.do !== "clear") throw new CantDo("This computer's Fenir is older than the server's, and doesn't know this")
    if (!isId(space) || !isId(w.job)) text(undefined, "job")
    const job = w.job as string
    if (w.do === "drop") return await drop(space, job, signal)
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
