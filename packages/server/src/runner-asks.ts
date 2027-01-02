// Asks a runner for something at once, over a connection that it holds open.
// Nothing is saved: what was asked when the connection ends has an unknown
// outcome, and is never asked again from here.
import { randomUUID } from "node:crypto"
import type { ServerResponse } from "node:http"
import { askAliveMs, type AskAnswer, type AskLine } from "@fenir/protocol"
import { setTimeout as pause } from "node:timers/promises"
import { Refused, type Commands } from "./commands.ts"
import { NotFound, type Access, type Server } from "./storage.ts"

/** With this many bytes waiting for a runner, it isn't reading along anymore. */
const mostWaiting = 1 << 20

/** It isn't known whether it was done, or how much of it. */
export class OutcomeUnknown extends Error {
  constructor() { super("It isn't known whether the computer did this") }
}
/** It wasn't done, because the computer can't be asked now. Later it can. */
export class Away extends Refused {}
type Asked = { space: string; most: number; part: ((part: unknown) => Promise<void> | void) | undefined; done: PromiseWithResolvers<unknown> }
type Connection = { id: string; res: ServerResponse; allowed: () => boolean; asked: Map<number, Asked> }

/** `who`: who holds these connections and what they may be asked about, if not the paired computers. */
export function openRunnerAsks(server: Server, o: { aliveMs?: number; who?: { spaces(id: string): string[] } } = {}) {
  const connections = new Map<string, Connection>(), spacesOf = o.who ? o.who.spaces : server.runnerSpaces
  let n = 0
  const say = (c: Connection, line: AskLine) => { c.res.write(`${JSON.stringify(line)}\n`) }

  function end(runner: string, c: Connection): void {
    if (connections.get(runner) === c) connections.delete(runner)
    for (const a of c.asked.values()) a.done.reject(new OutcomeUnknown())
    c.asked.clear()
    c.res.destroy()
  }

  const looking = setInterval(() => {
    for (const [runner, c] of connections) {
      if (!c.allowed() || c.res.writableLength > mostWaiting) { end(runner, c); continue }
      const spaces = spacesOf(runner)
      for (const [i, a] of c.asked) if (!spaces.includes(a.space)) { c.asked.delete(i); say(c, { n: i, stop: true }); a.done.reject(new OutcomeUnknown()) }
      c.res.write("\n")
    }
  }, o.aliveMs ?? askAliveMs)
  looking.unref()

  return {
    /** `allowed`: whether this runner is still paired, and heard of lately. */
    connect(res: ServerResponse, runner: string, allowed: () => boolean): void {
      const old = connections.get(runner), c: Connection = { id: randomUUID(), res, allowed, asked: new Map() }
      connections.set(runner, c)
      if (old) end(runner, old)
      res.on("close", () => end(runner, c))
      res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" })
      say(c, { asks: c.id })
    },
    connected: (runner: string) => connections.has(runner),
    /** Whoever can be asked about this space, the newest last. */
    of: (space: string): string[] => [...connections.keys()].filter((id) => spacesOf(id).includes(space)),

    /** What a runner says about something that it was asked. Answered when a part was passed on, so the next one waits for that. */
    async answered(runner: string, m: AskAnswer, size: number): Promise<void> {
      const c = connections.get(runner), a = c?.id === m.asks ? c.asked.get(m.n) : undefined
      if (!a || !spacesOf(runner).includes(a.space)) throw new NotFound()
      if ("part" in m) {
        try { await a.part?.(m.part) } catch { throw new NotFound() } // nobody takes them anymore
        return
      }
      c!.asked.delete(m.n)
      if ("none" in m) a.done.reject(new Refused(m.none.slice(0, 500)))
      else if ("failed" in m || size > a.most) a.done.reject(new OutcomeUnknown())
      else a.done.resolve(m.result)
    },

    /**
     * Throws Refused if it wasn't done, and OutcomeUnknown if that isn't known. `most`: how many bytes the result may have.
     * When `signal` gives up on it, the runner is told, and its answer says how far it came.
     */
    async ask(a: Access, runner: string, to: string, what: unknown, how: { signal?: AbortSignal | undefined; part?: Asked["part"]; most?: number } = {}): Promise<unknown> {
      server.space(a) // throws unless they are still in it
      const c = connections.get(runner)
      if (!spacesOf(runner).includes(a.space)) throw new NotFound()
      if (!c) throw new Away("This computer isn't connected")
      if (how.signal?.aborted) throw new Refused("This was stopped")
      const mine = ++n, asked: Asked = { space: a.space, most: how.most ?? 1 << 16, part: how.part, done: Promise.withResolvers() }, stop = () => { if (c.asked.has(mine)) say(c, { n: mine, stop: true }) }
      c.asked.set(mine, asked)
      say(c, { n: mine, space: a.space, to, what })
      how.signal?.addEventListener("abort", stop, { once: true })
      try { return await asked.done.promise } finally { how.signal?.removeEventListener("abort", stop) }
    },
    close(): void {
      clearInterval(looking)
      for (const [runner, c] of [...connections]) end(runner, c)
    },
  }
}
/** The same for Fenir's app on a person's computer, which holds it as their signed-in device. So it is asked only about their own things, as long as it is signed in. */
export const openAppAsks = (server: Server, people: { personOf(session: string): string | undefined }, o: { aliveMs?: number } = {}) =>
  openRunnerAsks(server, { ...o, who: { spaces: (session) => { const person = people.personOf(session); return person === undefined ? [] : [server.personalSpace(person)] } } })
export type RunnerAsks = ReturnType<typeof openRunnerAsks>

const startMs = 60_000
/** The runner on Fenir's own computer that works for this person, once it can be asked something. */
export async function reach(commands: Pick<Commands, "ready">, asks: Pick<RunnerAsks, "connected">, a: Access, signal?: AbortSignal, now: () => number = Date.now): Promise<string> {
  const runner = commands.ready(a)
  for (const end = now() + startMs; !asks.connected(runner); await pause(100)) {
    if (signal?.aborted) throw new Refused("This was stopped")
    if (now() > end) throw new Away("The part of Fenir that works on this computer didn't start")
  }
  return runner
}
