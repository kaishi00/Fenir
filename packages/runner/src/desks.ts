// What works on the files of each job, inside that job's box (desk/). One is started when it
// is first needed, answers quickly from then on, and ends when nobody used it for a while.
import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import path from "node:path"
import { createInterface } from "node:readline"
import { CantDo, NoBox } from "./asks.ts"
import type { Portion } from "@fenir/protocol"
import { endAll } from "./git.ts"
import { takeShare } from "./share.ts"

const main = path.join(import.meta.dirname, "desk", "main.ts")
/** Longer than any answer may be. Whatever goes on in the box can't fill this computer's memory. */
const longestLine = 4 << 20
type Desk = { child: ChildProcess; asked: Map<number, PromiseWithResolvers<unknown>>; ready: Promise<void>; idle: NodeJS.Timeout | undefined; gone: Promise<unknown> }

/** On Windows only this process would end, and its box go on. */
const kill = (c: ChildProcess, how: "SIGTERM" | "SIGKILL" = "SIGTERM") => { if (process.platform === "win32" && c.pid) endAll(c.pid); else c.kill(how) }

export function openDesks(o: { dir: string; shared?: boolean; idleMs?: number; /** What one person may take here now. */ portion?: () => Portion }) {
  const all = new Map<string, Desk>()
  let n = 0, closed = false
  /** How many need one to stay, also while nobody asks it anything. */
  const kept = new Map<string, number>()

  function start(space: string, job: string, key: string): Desk {
    const child = spawn(process.execPath, [main, o.dir, space, job], { stdio: ["pipe", "pipe", "ignore"], cwd: o.dir, windowsHide: true })
    child.on("error", () => {})
    child.stdin!.on("error", () => {})
    if (o.shared && child.pid) takeShare(space, o.portion?.(), child.pid)
    const asked: Desk["asked"] = new Map(), first = Promise.withResolvers<unknown>()
    asked.set(0, first)
    let waiting = 0
    child.stdout!.on("data", (d: Buffer) => { const end = d.lastIndexOf(10); waiting = end < 0 ? waiting + d.length : d.length - end; if (waiting > longestLine) kill(child, "SIGKILL") })
    createInterface({ input: child.stdout! }).on("line", (line) => {
      let x: { n: number; none?: unknown; result?: unknown }
      try { x = JSON.parse(line) } catch { return void kill(child, "SIGKILL") }
      const a = asked.get(x?.n)
      asked.delete(x?.n)
      if (x?.none !== undefined) a?.reject(new (x.n === 0 ? NoBox : CantDo)(String(x.none).slice(0, 2000)))
      else a?.resolve(x?.result)
    })
    const gone = once(child, "close").catch(() => {}).then(() => { if (all.get(key) === d) all.delete(key); clearTimeout(d.idle); for (const a of asked.values()) a.reject(new Error("It ended")) })
    const d: Desk = { child, asked, ready: first.promise as Promise<never>, idle: undefined, gone }
    d.ready.catch(() => {})
    return d
  }
  /** It ends if nobody uses it for a while from now on. */
  function rest(d: Desk, key: string): void {
    clearTimeout(d.idle)
    if (!d.asked.size && !kept.has(key)) d.idle = setTimeout(() => void end(key), o.idleMs ?? 60_000).unref()
  }
  async function end(key: string): Promise<void> {
    const d = all.get(key)
    if (!d) return
    d.child.stdin!.end()
    const late = setTimeout(() => kill(d.child), 5000)
    await d.gone
    clearTimeout(late)
  }

  return {
    /** Throws CantDo with what it says if it wasn't done. */
    async ask(space: string, job: string, what: object, signal: AbortSignal): Promise<unknown> {
      if (closed) throw new CantDo("This computer is shutting down")
      signal.throwIfAborted() // before one is started for it
      const key = `${space}/${job}`, d = all.getOrInsertComputed(key, () => start(space, job, key)), mine = ++n, done = Promise.withResolvers<unknown>()
      clearTimeout(d.idle)
      const stop = () => { if (d.asked.has(mine)) d.child.stdin!.write(`${JSON.stringify({ do: "stop", n: mine })}\n`); done.reject(signal.reason) }
      signal.addEventListener("abort", stop, { once: true })
      try {
        await Promise.race([d.ready, done.promise])
        d.asked.set(mine, done)
        d.child.stdin!.write(`${JSON.stringify({ ...what, n: mine })}\n`)
        return await done.promise
      } finally {
        signal.removeEventListener("abort", stop)
        d.asked.delete(mine)
        rest(d, key)
      }
    },
    /** The one of this job stays until what this gives is called, as a file that is open in it needs. */
    keep(space: string, job: string): () => void {
      const key = `${space}/${job}`, count = (by: number) => { const now = (kept.get(key) ?? 0) + by; now ? kept.set(key, now) : kept.delete(key) }
      count(1)
      clearTimeout(all.get(key)?.idle)
      return () => { count(-1); const d = all.get(key); if (d) rest(d, key) }
    },
    end: (space: string, job: string) => end(`${space}/${job}`),
    busy: () => all.size > 0,
    async close(): Promise<void> { closed = true; await Promise.all([...all.keys()].map(end)) },
  }
}
export type Desks = ReturnType<typeof openDesks>
