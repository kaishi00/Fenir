// How much of the disk one person's commands may take, on a computer that
// several use. The system has no such limit that works everywhere without
// setting up its disks for it, so it is measured while a command runs. One that
// writes fast gets somewhat past it before it is stopped.
import { execFile } from "node:child_process"
import fs from "node:fs"
import { setTimeout as pause } from "node:timers/promises"
import { openUp } from "./jobs.ts"

const gb = 1e9
export const roomEach = 10 * gb
/** With less than this left, the disk is as good as full for everyone, Fenir's server included. */
const leastFree = 1 * gb
const lookMs = 1000, measureMs = 60_000

const inGb = (bytes: number) => `${(bytes / gb).toLocaleString("en-US", { maximumFractionDigits: 1 })} GB`

/** What is in these, as far as it can be read. A file of its own takes room even when it is empty. */
async function measure(places: string[]): Promise<number> {
  const du = (...how: string[]) => new Promise<{ sum: number; all: boolean }>((done, failed) => execFile("du", ["-s", ...how, ...places], { maxBuffer: 1 << 24, env: { ...process.env, LC_ALL: "C" } }, (e, out, err) =>
    e && typeof e.code !== "number" ? failed(new Error("Fenir can't tell how much room is left")) // it didn't run to its end
      : done({ sum: out.split("\n").reduce((n, line) => n + (Number.parseInt(line, 10) || 0), 0), all: !e || !/denied/i.test(err) })))
  let kb = await du("-k")
  if (!kb.all) { for (const p of places) await openUp(p, "u+rx"); kb = await du("-k") }
  return Math.max(kb.sum * 1024, (await du("--inodes")).sum * 4096)
}

/**
 * Says why this person's command can't start, or `watch`, which ends with why it has to stop.
 * Someone who has no room left can still start one that makes some, which is stopped if it adds to it instead.
 */
export async function openRoom(o: { folder: string; output: string; most?: number; free?: () => number }): Promise<{ why: string } | { watch(over: AbortSignal): Promise<string> }> {
  const most = o.most ?? roomEach, free = o.free ?? (() => { const s = fs.statfsSync(o.folder); return s.bavail * s.bsize })
  let used = await measure([o.folder])
  if (free() < leastFree) return { why: "Fenir's computer has almost no room left on its disk. Its owner has to make some" }
  if (used >= 2 * most) return { why: `Files from commands take ${inGb(used)} on Fenir's computer, and each person has room for ${inGb(most)}. Delete chats whose files aren't needed anymore` }
  const limit = Math.max(most, used + 1e7)
  return {
    async watch(over) {
      for (let then = free(), at = Date.now(), took = 0; ; await pause(lookMs, undefined, { signal: over })) {
        const now = free(), since = Date.now() - at
        if (now < leastFree) return "Fenir's computer has almost no room left on its disk. Its owner has to make some."
        // Measuring takes a while with many files, so it is done when something wrote enough to matter, and once a minute.
        if (since < 4 * took || (since < measureMs && then - now < Math.max((limit - used) / 2, 1e6))) continue
        then = now
        const begun = Date.now()
        used = await measure([o.folder, o.output])
        at = Date.now()
        took = at - begun
        if (used > limit) return `Files from commands take ${inGb(used)} on Fenir's computer, and each person has room for ${inGb(most)}. Delete files that aren't needed anymore, or chats whose files aren't.`
      }
    },
  }
}
