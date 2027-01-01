// Looks for a newer Fenir once a day, and has it installed when the owner says so or, if they turned that on, by itself in a
// quiet moment. `install` asks the one that may replace programs (apply.ts), which ends this server and leaves what came of it in `said`.
import fs from "node:fs"
import path from "node:path"
import type { Server } from "../storage.ts"
import type { Said } from "./apply.ts"
import { tidyCopies } from "./copies.ts"
import { get, installed, look, type Newer } from "./release.ts"
import { atFirst, inHours, mayStart, parseHours, type Hours, type May } from "./when.ts"
import { workIn, type Work } from "./work.ts"

const dayMs = 86_400_000
/** So many times its hours went by without a quiet moment, and the owner is told. Nothing is ever forced. */
export const mostMissed = 3

/** `waits`: what the one that was asked for, or that may come by itself, waits for. `missed`: how many times its hours went by. */
export type Status = { installed: string | null; newest: string | null; hours: Hours; asked: boolean; waits: Exclude<May, "go"> | null; work: Omit<Work, "next">; missed: number; noQuiet: boolean; problem: string | null
  /** It is being downloaded or handed over right now. */
  busy: boolean
  /** The newest one was tried and didn't start, or couldn't be installed. It isn't tried again until the owner asks. */
  failed: "back" | "failed" | null }

export function openKeeper(server: Server, o: { install: (newer: Newer, now: boolean) => Promise<void> | void; said?: () => Said | undefined; folder: string; at?: string; by?: string[]; than?: { version: string; system: string } | null; now?: () => number; everyMs?: number; looks?: boolean }) {
  const { now = Date.now, everyMs = 60_000, looks = true } = o, than = o.than === undefined ? installed() : o.than ?? undefined
  const from = { ...(o.at === undefined ? {} : { at: o.at }), ...(o.by === undefined ? {} : { by: o.by }) }, stop = new AbortController()
  const kept = <T>(name: string, first: T): T => { const v = server.db.prepare("SELECT value FROM settings WHERE name = ?").get(name)?.value as string | undefined; return v === undefined ? first : JSON.parse(v) as T }
  const keep = (name: string, value: unknown) => server.changeSetting(name, JSON.stringify(value))
  const hours = (): Hours => ({ ...atFirst, ...kept<Partial<Hours>>("update-hours", {}) })
  type Tries = { version: string; missed: number; within: boolean }
  /** What the owner asked for counts for that version, also after a restart. */
  const asked = () => newest !== undefined && kept<string | null>("update-asked", null) === newest.version
  let newest: Newer | undefined, looked = -Infinity, tidied = -Infinity, getting = false, problem: string | null = null, going: Promise<void> | undefined

  async function lookNow(): Promise<void> {
    if (!than) return
    looked = now()
    try { newest = await look(than, { ...from, signal: stop.signal }); problem = null } catch (e) {
      if (stop.signal.aborted) return
      problem = (e as Error).message
      looked = now() - dayMs + 3600_000 // in an hour again
    }
  }
  /** By its time, so that the same one can be asked for once more. */
  const failed = (): "back" | "failed" | null => {
    const s = o.said?.()
    return s && (s.version === newest?.version || !s.version) && (s.outcome === "back" || s.outcome === "failed") && kept<number>("update-forgiven", 0) < s.at ? s.outcome : null
  }
  const tries = (): Tries => { const t = kept<Tries | null>("update-tries", null); return t && t.version === newest?.version ? t : { version: newest?.version ?? "", missed: 0, within: false } }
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
    await o.install(it, whatever)
    return true
  }
  async function step(): Promise<void> {
    if (now() - tidied >= dayMs) { tidied = now(); tidyCopies(server.dir, hours(), now()) }
    if (looks && now() - looked >= dayMs) await lookNow()
    if (!newest || stop.signal.aborted || failed()) return
    const h = hours(), t = tries(), within = h.alone && inHours(h, now())
    if (within !== t.within) keep("update-tries", { ...t, within, missed: t.missed + (t.within ? 1 : 0) })
    if ((asked() || within) && may() === "go") await go()
  }
  /** One at a time. What goes wrong is said, and tried again later. */
  function run(f: () => Promise<unknown>): Promise<void> {
    going ??= f().then(() => {}, (e) => { if (!stop.signal.aborted) problem = (e as Error).message }).finally(() => { going = undefined })
    return going
  }
  function note(when: "idle" | "now" | "not"): void {
    if (when !== "not") keep("update-forgiven", now())
    keep("update-asked", when === "not" ? null : newest?.version ?? null)
  }
  async function act(when: "idle" | "now" | "not"): Promise<void> {
    await going
    if (when === "now") await run(() => go(true))
    if (when === "idle") await run(step)
  }
  const timer = setInterval(() => void run(step), everyMs).unref()

  return {
    start: () => run(step),
    look: async () => { await going; await run(lookNow) },
    status(): Status {
      const { next: _, ...work } = workIn(server.dir, now()), m = newest && (asked() || hours().alone) ? may() : null, t = tries()
      return { installed: than?.version ?? null, newest: newest?.version ?? null, hours: hours(), asked: asked(), waits: m === "go" ? null : m, work, missed: t.missed, noQuiet: t.missed >= mostMissed, problem, busy: getting, failed: failed() }
    },
    setHours(x: unknown): void { tidied = -Infinity; keep("update-hours", parseHours(x)); if (newest) keep("update-tries", { ...tries(), missed: 0, within: false }) },
    /** "idle": as soon as nothing runs, whatever the hours. "now": what runs is stopped. "not": they changed their mind. */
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
