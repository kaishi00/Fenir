// Looks for a newer Fenir once a day, and has it installed when the owner says so or, if they turned that on, by itself in a
// quiet moment. How it is installed is each system's own business and is given as `install`, which ends this server.
import type { Server } from "../storage.ts"
import { get, installed, look, type Newer } from "./release.ts"
import { atFirst, inHours, mayStart, parseHours, type Hours, type May } from "./when.ts"
import { workIn, type Work } from "./work.ts"

const dayMs = 86_400_000
/** So many times its hours went by without a quiet moment, and the owner is told. Nothing is ever forced. */
export const mostMissed = 3

/** `waits`: what the one that was asked for, or that may come by itself, waits for. `missed`: how many times its hours went by. */
export type Status = { installed: string | null; newest: string | null; hours: Hours; asked: boolean; waits: Exclude<May, "go"> | null; work: Omit<Work, "next">; missed: number; noQuiet: boolean; problem: string | null }

export function openKeeper(server: Server, o: { install: (version: string, file: string) => Promise<void> | void; folder: string; at?: string; by?: string[]; than?: { version: string; system: string } | null; now?: () => number; everyMs?: number; looks?: boolean }) {
  const { now = Date.now, everyMs = 60_000, looks = true } = o, than = o.than === undefined ? installed() : o.than ?? undefined
  const from = { ...(o.at === undefined ? {} : { at: o.at }), ...(o.by === undefined ? {} : { by: o.by }) }, stop = new AbortController()
  const kept = <T>(name: string, first: T): T => { const v = server.db.prepare("SELECT value FROM settings WHERE name = ?").get(name)?.value as string | undefined; return v === undefined ? first : JSON.parse(v) as T }
  const keep = (name: string, value: unknown) => server.changeSetting(name, JSON.stringify(value))
  const hours = () => kept<Hours>("update-hours", atFirst)
  type Tries = { version: string; missed: number; within: boolean }
  /** What the owner asked for counts for that version, also after a restart. */
  const asked = () => newest !== undefined && kept<string | null>("update-asked", null) === newest.version
  let newest: Newer | undefined, looked = -Infinity, problem: string | null = null, going: Promise<void> | undefined

  async function lookNow(): Promise<void> {
    if (!than) return
    looked = now()
    try { newest = await look(than, { ...from, signal: stop.signal }); problem = null } catch (e) {
      if (stop.signal.aborted) return
      problem = (e as Error).message
      looked = now() - dayMs + 3600_000 // in an hour again
    }
  }
  const tries = (): Tries => { const t = kept<Tries | null>("update-tries", null); return t && t.version === newest?.version ? t : { version: newest?.version ?? "", missed: 0, within: false } }
  /** `now`: whatever runs. The owner saw what that is. */
  const may = (): May => mayStart(workIn(server.dir, now()), now(), asked() ? undefined : hours())
  async function go(whatever = false): Promise<boolean> {
    if (!newest) return false
    const it = newest, file = await get(it, o.folder, { ...from, signal: stop.signal })
    if (stop.signal.aborted || newest !== it || (!whatever && may() !== "go")) return false // it took a while, and something can have begun
    keep("update-asked", null)
    await o.install(it.version, file)
    return true
  }
  async function step(): Promise<void> {
    if (looks && now() - looked >= dayMs) await lookNow()
    if (!newest || stop.signal.aborted) return
    const h = hours(), t = tries(), within = h.alone && inHours(h, now())
    if (within !== t.within) keep("update-tries", { ...t, within, missed: t.missed + (t.within ? 1 : 0) })
    if ((asked() || within) && may() === "go") await go()
  }
  /** One at a time. What goes wrong is said, and tried again later. */
  function run(f: () => Promise<unknown>): Promise<void> {
    going ??= f().then(() => {}, (e) => { if (!stop.signal.aborted) problem = (e as Error).message }).finally(() => { going = undefined })
    return going
  }
  const timer = setInterval(() => void run(step), everyMs).unref()

  return {
    start: () => run(step),
    look: async () => { await going; await run(lookNow) },
    status(): Status {
      const { next: _, ...work } = workIn(server.dir, now()), m = newest && (asked() || hours().alone) ? may() : null, t = tries()
      return { installed: than?.version ?? null, newest: newest?.version ?? null, hours: hours(), asked: asked(), waits: m === "go" ? null : m, work, missed: t.missed, noQuiet: t.missed >= mostMissed, problem }
    },
    setHours(x: unknown): void { keep("update-hours", parseHours(x)); if (newest) keep("update-tries", { ...tries(), missed: 0, within: false }) },
    /** "idle": as soon as nothing runs, whatever the hours. "now": what runs is stopped. "not": they changed their mind. */
    async update(when: "idle" | "now" | "not"): Promise<void> {
      keep("update-asked", when === "not" ? null : newest?.version ?? null)
      await going
      if (when === "now") await run(() => go(true))
      if (when === "idle") await run(step)
    },
    close(): void { stop.abort(); clearInterval(timer) },
  }
}
export type Keeper = ReturnType<typeof openKeeper>
