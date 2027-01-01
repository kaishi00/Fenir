// How much of the disk one person's commands may take, on a computer that
// several use. The system has no such limit that works everywhere without
// setting up its disks for it, so it is measured while a command runs. One that
// writes fast gets somewhat past it before it is stopped.
import { execFile } from "node:child_process"
import fs from "node:fs"
import { setTimeout as pause } from "node:timers/promises"
import { usualPortion } from "@fenir/protocol"
import { openUp } from "./jobs.ts"

const gb = 1e9
const roomEach = usualPortion.disk! * gb
/** With less than this left, the disk is as good as full for everyone, Fenir's server included. */
const leastFree = 1 * gb
const lookMs = 1000

const inGb = (bytes: number) => `${(bytes / gb).toLocaleString("en-US", { maximumFractionDigits: 1 })} GB`

/** What is in these. A file takes room even when it is empty. `open`: also in folders that a command shut, which are opened for it. */
async function measure(places: string[], open = false): Promise<number> {
  const du = (...how: string[]) => new Promise<{ sum: number; all: boolean }>((done, failed) => execFile("du", ["-s", ...how, ...places], { maxBuffer: 1 << 24, env: { ...process.env, LC_ALL: "C" } }, (e, out, err) =>
    e && typeof e.code !== "number" ? failed(new Error("Fenir can't tell how much room is left")) // it didn't run to its end
      : done({ sum: out.split("\n").reduce((n, line) => n + (Number.parseInt(line, 10) || 0), 0), all: !e || !/denied/i.test(err) })))
  let kb = await du("-k")
  if (!kb.all && open) { for (const p of places) await openUp(p, "u+rx"); kb = await du("-k") }
  return Math.max(kb.sum * 1024, (await du("--inodes")).sum * 4096)
}

/**
 * Says why this person's command can't start, or gives what looks after it while it runs.
 * Someone who has no room left can still start one that makes some, which is stopped if it adds to it instead.
 * `folder`: where all of theirs work. `outputs`: what theirs printed and is still here. `outside`: how much is left on the disk that this one is kept on, if it is a machine's inside another computer. `alone`: no other command of theirs runs, which could need its folders as they are.
 * What a command shut away while it ran counts from the next one on.
 */
export async function openRoom(o: { folder: string; outputs: () => string[]; alone?: boolean; /** Null: as much as there is. */ most?: number | null; free?: () => number; outside?: () => number }) {
  const most = o.most === null ? Infinity : o.most ?? roomEach, free = o.free ?? (() => { const s = fs.statfsSync(o.folder); return Math.min(s.bavail * s.bsize, o.outside?.() ?? Infinity) })
  const now = (open?: boolean) => measure([o.folder, ...o.outputs()], open)
  let used = await now(o.alone)
  if (free() < leastFree) return { why: "Fenir's computer has almost no room left on its disk. Its owner has to make some" }
  if (used >= 2 * most) return { why: `Files from commands take ${inGb(used)} on Fenir's computer, and each person has room for ${inGb(most)}. Clear the files of a chat that doesn't need them anymore, in its profile` }
  const limit = Math.max(most, used + 1e7)
  let then = free(), at = Date.now(), took = 0, looking: Promise<string | undefined> | undefined

  /** Why there is no room, if there isn't. Measuring takes a while with many files, so it gets a tenth of the time, and more when the disk filled up enough to matter. Someone else can make room at the same moment, so that alone doesn't tell. The `last` is only left out where it takes long. */
  async function look(last = false): Promise<string | undefined> {
    const left = free(), since = Date.now() - at
    if (left < leastFree) return "Fenir's computer has almost no room left on its disk. Its owner has to make some."
    if (since < 10 * took && !(last && took < lookMs) && !((last || since >= 4 * took) && then - left >= Math.max((limit - used) / 2, 1e6))) return undefined
    then = left
    const begun = Date.now()
    used = await now()
    at = Date.now()
    took = at - begun
    return used > limit ? `Files from commands take ${inGb(used)} on Fenir's computer, and each person has room for ${inGb(most)}. Delete files that aren't needed anymore, or clear those of a whole chat, in its profile.` : undefined
  }
  return {
    /** Ends with why the command has to stop. */
    async watch(over: AbortSignal): Promise<string> {
      for (; ; await pause(lookMs, undefined, { signal: over })) { const why = await (looking = look()); if (why) return why }
    },
    /** For one that ended by itself, perhaps before anyone looked. */
    after: async () => (await looking) ?? look(true), // a look that it ended in the middle of has its answer too
  }
}
