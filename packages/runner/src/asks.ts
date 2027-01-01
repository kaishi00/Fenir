// Does at once what the server asks for, and answers. The server can't reach
// this computer, so the connection is opened from here and held.
import { askAliveMs, parseAskLine, type AskAnswer } from "@fenir/protocol"
import http from "node:http"
import https from "node:https"
import { setTimeout as pause } from "node:timers/promises"
import { checkAddress } from "./loop.ts"

/** This can't be done here, and nothing happened. Its message is for people. */
export class CantDo extends Error {}
/** There can be no box on this computer, so no command in one runs here either. */
export class NoBox extends CantDo {}
/** `part` resolves when the server took it. It fails if nobody wants it anymore. */
export type Doing = (space: string, what: unknown, how: { signal: AbortSignal; part(x: unknown): Promise<void> }) => Promise<unknown>

/** `up`: told when it can be asked, and when it can't anymore. `at` and `fetch`: where it asks and how, for Fenir's app, which is signed in as its person's and has no secret of its own. It goes wherever the person uses their Fenir, which at home can be without HTTPS. */
export function openAsks(o: { address: string; secret?: string; can: Record<string, Doing>; aliveMs?: number; at?: string; fetch?: typeof fetch; up?: (is: boolean) => void }) {
  const base = o.secret ? checkAddress(o.address) : new URL(o.address), { at = "/v1/runner", fetch = globalThis.fetch } = o, headers: Record<string, string> = o.secret ? { authorization: `Bearer ${o.secret}` } : {}, closing = new AbortController()
  const open = new Set<AbortController>()

  /** Until whoever gets it has room, which can be long. `fetch` gives up on an answer after five minutes. Who brings their own says how the server is reached. */
  function pass(a: AskAnswer, signal: AbortSignal): Promise<void> {
    const to = new URL(`${at}/answers`, base), body = JSON.stringify(a)
    return new Promise((done, fail) => {
      (to.protocol === "https:" ? https : http).request(to, { method: "POST", signal, headers: { ...headers, "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, (r) => {
        r.on("error", fail).resume()
        if (r.statusCode! >= 200 && r.statusCode! < 300) done()
        else fail(new Error(`The server answered ${r.statusCode}`))
      }).on("error", fail).end(body)
    })
  }
  async function say(a: AskAnswer, signal: AbortSignal): Promise<void> {
    if ("part" in a && !o.fetch) return pass(a, signal)
    for (let tries = 0; ; tries++) {
      // A part is answered once whoever it is for has taken it, which can be a phone that stands still. It ends with the connection.
      const r = await fetch(new URL(`${at}/answers`, base), {
        method: "POST", redirect: "error", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(a), signal: "part" in a ? signal : AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      }).catch((e) => { if (tries >= 3 || signal.aborted || "part" in a) throw e })
      if (r) {
        await r.body?.cancel()
        if (r.status === 404 && !("part" in a)) return // it was given up on, or a first try got there
        if (!r.ok) throw new Error(`The server answered ${r.status}`)
        return
      }
      await new Promise((next) => setTimeout(next, 200 * 2 ** tries))
    }
  }

  /** One connection, until it ends. */
  async function connection(): Promise<void> {
    const over = new AbortController(), signal = AbortSignal.any([over.signal, closing.signal]), asked = new Map<number, AbortController>()
    let asks = "", heard = Date.now(), late: number | undefined
    // Late, and nothing at all has come until the next look: when this computer stood still, the first look comes before what arrived meanwhile is read.
    const alive = setInterval(() => { const was = late; late = Date.now() - heard > 3 * (o.aliveMs ?? askAliveMs) ? heard : undefined; if (late !== undefined && late === was) over.abort() }, 1000)

    async function answer(n: number, space: string, to: string, what: unknown): Promise<void> {
      const stop = new AbortController(), which = { asks, n }, gone = AbortSignal.any([stop.signal, signal])
      asked.set(n, stop)
      open.add(stop)
      try {
        let said: AskAnswer
        try {
          const run = Object.hasOwn(o.can, to) ? o.can[to]! : undefined
          if (!run) throw new CantDo("This computer can't do this")
          said = { ...which, result: await run(space, what, { signal: gone, part: (part) => say({ ...which, part }, gone) }) ?? null }
        } catch (e) { said = e instanceof CantDo ? { ...which, none: e.message } : { ...which, failed: true } }
        await say(said, signal)
      } catch {
        over.abort() // the server takes it as unknown when the connection ends
      } finally { asked.delete(n); open.delete(stop) }
    }

    try {
      const r = await fetch(new URL(`${at}/asks`, base), { headers, redirect: "error", signal })
      if (!r.ok || !r.body) throw new Error(`The server answered ${r.status}`)
      let rest = ""
      for await (const text of r.body.pipeThrough(new TextDecoderStream())) {
        heard = Date.now()
        const lines = (rest + text).split("\n")
        rest = lines.pop()!
        for (const line of lines) {
          if (!line) continue
          const l = parseAskLine(JSON.parse(line))
          if ("asks" in l) { asks = l.asks; o.up?.(true) }
          else if ("stop" in l) asked.get(l.n)?.abort()
          else void answer(l.n, l.space, l.to, l.what)
        }
      }
    } finally {
      clearInterval(alive)
      over.abort() // nobody waits for what was asked over it anymore
      if (asks) o.up?.(false)
    }
  }

  const running = (async () => {
    for (let failures = 0; !closing.signal.aborted;) {
      const begun = Date.now()
      await connection().catch(() => {})
      // The sync says in the log when the server can't be reached.
      failures = Date.now() - begun > 10_000 ? 0 : failures + 1
      await pause(Math.min(250 * 2 ** failures, 30_000), undefined, { signal: closing.signal }).catch(() => {})
    }
  })()

  return {
    /** Something is being done, so the runner isn't idle. */
    busy: () => open.size > 0,
    async close(): Promise<void> { closing.abort(); await running },
  }
}
