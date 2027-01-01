// Looks for a newer Fenir once a day, and has it installed when the owner says so or, if they turned that on, by itself in a
// quiet moment. `install` asks the one that may replace programs (apply.ts), which ends this server and leaves what came of it in `said`.
import fs from "node:fs"
import path from "node:path"
import type { Server } from "../storage.ts"
import type { Said } from "./apply.ts"
import { tidyCopies } from "./copies.ts"
import { get, installed, look, type Newer } from "./release.ts"
import { hoursOf, inHours, kept as keptIn, mayStart, parseHours, type Hours, type May } from "./when.ts"
import { workIn, type Work } from "./work.ts"

const dayMs = 86_400_000
/** So many times its hours went by without a quiet moment, and the owner is told. Nothing is ever forced. */
export const mostMissed = 3
/** So long after it was handed over, nothing is coming anymore, as when the computer was turned off meanwhile. An installation is a matter of minutes. */
const lostMs = 3 * 3_600_000

/** `waits`: what the one that was asked for, or that may come by itself, waits for. `missed`: how many times its hours went by. */
export type Status = { installed: string | null; newest: string | null; hours: Hours; asked: boolean; waits: Exclude<May, "go"> | null; work: Omit<Work, "next">; missed: number; noQuiet: boolean; problem: string | null
  /** It is being downloaded or installed right now. */
  busy: boolean
  /** The newest one was tried and didn't start, or couldn't be installed. It isn't tried again until the owner asks. */
  failed: "back" | "failed" | null }

export function openKeeper(server: Server, o: { install: (newer: Newer, now: boolean) => Promise<void> | void; said?: () => Said | undefined; folder: string; at?: string; by?: string[]; than?: { version: string; system: string } | null; now?: () => number; everyMs?: number; looks?: boolean }) {
  const { now = Date.now, everyMs = 60_000, looks = true } = o, than = o.than === undefined ? installed() : o.than ?? undefined
  const from = { ...(o.at === undefined ? {} : { at: o.at }), ...(o.by === undefined ? {} : { by: o.by }) }, stop = new AbortController()
  const kept = <T>(name: string, first: T): T => keptIn(server.db, name, first)
  const keep = (name: string, value: unknown) => server.changeSetting(name, JSON.stringify(value))
  const hours = (): Hours => hoursOf(server.db)
  /** `since`: when its hours began, or the day in them that is now. */
  type Tries = { version: string; missed: number; since: number | null }
  /** What the owner asked for counts for that version, also after a restart. */
  const asked = () => newest !== undefined && kept<string | null>("update-asked", null) === newest.version
  let newest: Newer | undefined, looked = -Infinity, tidied = -Infinity, getting = false, problem: string | null = null, going: Promise<void> | undefined, pause = 60_000, next = -Infinity

  async function lookNow(): Promise<void> {
    if (!than) return
    looked = now()
    try { newest = await look(than, { ...from, signal: stop.signal }); problem = null } catch (e) {
      if (stop.signal.aborted) return
      problem = (e as Error).message
      looked = now() - dayMs + 3600_000 // in an hour again
    }
  }
  /** The one that was given to what installs it, until that says what came of it. Kept, since this server is ended meanwhile. */
  const handed = () => { const h = kept<{ version: string; at: number } | null>("update-handed", null); return h?.version === newest?.version ? h : null }
  const installs = (): boolean => { const h = handed(); return h !== null && !((o.said?.()?.at ?? -Infinity) >= h.at) && now() - h.at < lostMs }
  /** By its time, so that the same one can be asked for once more. One without a version is of the last that was handed over. */
  const failed = (): "back" | "failed" | null => {
    const s = o.said?.()
    const h = handed(), of = s && (s.version || (h && s.at >= h.at ? h.version : undefined))
    return s && newest && of === newest.version && (s.outcome === "back" || s.outcome === "failed") && kept<number>("update-forgiven", 0) < s.at ? s.outcome : null
  }
  const tries = (): Tries => { const t = kept<Tries | null>("update-tries", null); return t && t.version === newest?.version ? t : { version: newest?.version ?? "", missed: 0, since: null } }
  /** `now`: whatever runs. The owner saw what that is. */
  const may = (): May => mayStart(workIn(server.dir, now()), now(), hours(), asked())
  async function go(whatever = false): Promise<boolean> {
    if (!newest) return false
    fs.mkdirSync(o.folder, { recursive: true, mode: 0o700 })
    for (const old of fs.readdirSync(o.folder)) if (old !== newest.file.name) fs.rmSync(path.join(o.folder, old), { force: true })
    const it = newest
    getting = true
    try { await get(it, o.folder, { ...from, signal: stop.signal }) } finally { getting = false }
    if (stop.signal.aborted || newest !== it || (!whatever && may() !== "go")) return false // it took a while, and something can have begun
    problem = null
    keep("update-handed", { version: it.version, at: now() })
    try { await o.install(it, whatever) } catch (e) { keep("update-handed", null); throw e }
    return true
  }
  async function step(): Promise<void> {
    if (now() - tidied >= dayMs) { tidied = now(); tidyCopies(server.dir, hours(), now()) }
    if (looks && now() - looked >= dayMs) await lookNow()
    if (!newest || stop.signal.aborted || failed()) return
    const h = hours(), t = tries(), within = h.alone && inHours(h, now())
    if (within ? t.since === null || now() - t.since >= dayMs : t.since !== null) keep("update-tries", { ...t, since: within ? now() : null, missed: t.missed + (t.since === null ? 0 : 1) })
    if (installs() || now() < next || !(asked() || within) || may() !== "go") return
    // One that can't be had is tried less and less often, since each time can be all of it.
    try { await go(); pause = 60_000 } catch (e) { next = now() + pause; pause = Math.min(pause * 2, 3600_000); throw e }
  }
  /** One at a time. What goes wrong is said, and tried again later. */
  function run(f: () => Promise<unknown>): Promise<void> {
    going ??= f().then(() => {}, (e) => { if (!stop.signal.aborted) problem = (e as Error).message }).finally(() => { going = undefined })
    return going
  }
  function note(when: "idle" | "now" | "not"): void {
    if (when !== "not") { keep("update-forgiven", now()); next = -Infinity } else problem = null
    // It can still be there, where what installs it looks once a minute.
    const wanted = path.join(o.folder, "wanted.json")
    if (when === "not" && fs.existsSync(wanted)) { fs.rmSync(wanted, { force: true }); keep("update-handed", null) }
    keep("update-asked", when === "not" ? null : newest?.version ?? null)
  }
  async function act(when: "idle" | "now" | "not"): Promise<void> {
    await going
    if (when === "now") await run(async () => { if (!installs()) await go(true) })
    if (when === "idle") await run(step)
  }
  const timer = setInterval(() => void run(step), everyMs).unref()

  return {
    start: () => run(step),
    look: async () => { await going; await run(lookNow) },
    status(): Status {
      const { next: _, ...work } = workIn(server.dir, now()), bad = failed(), busy = getting || installs(), m = newest && !bad && !busy && (asked() || hours().alone) ? may() : null, t = tries()
      return { installed: than?.version ?? null, newest: newest?.version ?? null, hours: hours(), asked: asked() && !bad, waits: m === "go" ? null : m, work, missed: t.missed, noQuiet: t.missed >= mostMissed, problem, busy, failed: bad }
    },
    setHours(x: unknown): void { tidied = -Infinity; keep("update-hours", parseHours(x)); if (newest) keep("update-tries", { ...tries(), missed: 0, since: null }) },
    /** "idle": as soon as nothing runs, whatever the hours. "now": what runs is interrupted. "not": they changed their mind. */
    async update(when: "idle" | "now" | "not"): Promise<void> {
      note(when)
      await act(when)
    },
    /** The same, without waiting for the download. */
    ask(when: "idle" | "now" | "not"): void { note(when); void act(when) },
    close(): void { stop.abort(); clearInterval(timer) },
  }
}
export type Keeper = ReturnType<typeof openKeeper>
