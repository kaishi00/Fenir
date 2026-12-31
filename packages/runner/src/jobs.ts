// The folders that commands worked in, and what this computer noted about
// those commands. They stay for as long as their chat does, and go when the
// server says that it is gone.
import { execFile } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { promisify } from "node:util"
import { isId, object, text } from "@fenir/protocol"
import { CantDo, type Doing } from "./asks.ts"
import { forgetGrants } from "./containment.ts"
import { askToStop } from "./holder.ts"
import type { Records } from "./records.ts"

/** A stopped command has 5 seconds to end, and the server then has to hear of it. */
const endMs = 60_000

/** A command can have left folders that not even their owner may open or change, as package managers do. `may`: what is needed in them. */
export async function openUp(folder: string, may = "u+rwx"): Promise<void> {
  if (process.platform === "win32") return
  // Each before what is in it, and never through a link.
  await promisify(execFile)("find", [folder, "-type", "d", "!", "-perm", `-${may}`, "-exec", "chmod", may, "{}", ";"], { maxBuffer: 1 << 24 }).catch(() => {})
}

/** `dir`: the runner's folder. */
export function openJobs(o: { dir: string; records: Records; endMs?: number }) {
  const { records } = o, folderOf = (space: string, job = "") => path.join(o.dir, "jobs", space, job)

  async function drop(space: string, job: string, signal: AbortSignal): Promise<void> {
    const its = () => records.all().filter((id) => { const c = records.command(id); return c.space === space && c.job === job })
    for (const end = Date.now() + (o.endMs ?? endMs); ;) {
      const open = new Set(records.open()), left = its().filter((id) => open.has(id))
      if (!left.length) break
      if (signal.aborted || Date.now() > end) throw new Error("Its commands haven't ended yet")
      for (const id of left) if (records.stage(id) !== "ended") await askToStop(records.folder(id), "person").catch(() => {})
      await pause(200)
    }
    const folder = folderOf(space, job)
    if (fs.existsSync(folder)) {
      await forgetGrants(folder)
      await openUp(folder)
      await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
    // Last, so that a job which was only half removed is still listed.
    for (const id of its()) records.forget(id)
  }

  const doing: Doing = async (space, what, { signal }) => {
    const w = object(what, "what")
    if (!isId(space)) throw new Error("Not a space")
    switch (w.do) {
      case "kept": {
        const folders = await fs.promises.readdir(folderOf(space)).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return [] as string[]; throw e })
        return [...new Set([...folders, ...records.all().map((id) => records.command(id)).filter((c) => c.space === space).map((c) => c.job)])].filter(isId)
      }
      case "drop": return await drop(space, isId(w.job) ? w.job : text(undefined, "job"), signal)
      default: throw new CantDo("This computer's Fenir is older than the server's, and doesn't know this")
    }
  }
  return { doing }
}
