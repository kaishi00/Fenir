// A person watching a bot's browser. Pictures only pass through, and are never
// saved. An app says which it has drawn, and has two at most on the way, so a
// slow connection shows the newest instead of falling behind.
import { randomUUID } from "node:crypto"
import type { ServerResponse } from "node:http"
import type { BrowserView } from "@fenir/protocol"
import type { BrowserOf } from "./browser.ts"
import { Refused } from "./commands.ts"
import { OutcomeUnknown } from "./runner-asks.ts"
import { NotFound, type Access } from "./storage.ts"

const mostOnTheWay = 2

export function openViews(browser: Pick<BrowserOf, "watch">, o: { lookEveryMs?: number } = {}) {
  const views = new Map<string, { person: string; seen: number; go: () => void; stop: AbortController }>()
  return {
    /** `allowed`: whether they are still signed in. */
    open(res: ServerResponse, a: Access, chat: string, allowed: () => boolean): void {
      const id = randomUUID(), stop = new AbortController(), v = { person: a.person, seen: 0, go: () => {}, stop }
      let n = 0
      const say = (x: BrowserView) => { if (!stop.signal.aborted) res.write(`data: ${JSON.stringify(x)}\n\n`) }
      views.set(id, v)
      const looking = setInterval(() => { if (allowed()) res.write(":\n\n"); else { stop.abort(); res.destroy() } }, o.lookEveryMs ?? 10_000).unref()
      stop.signal.addEventListener("abort", () => { clearInterval(looking); views.delete(id); v.go() }, { once: true })
      res.on("close", () => stop.abort())
      res.on("error", () => {}) // it closes too
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" })
      say({ view: id })
      const problem = (e?: unknown) => {
        if (e instanceof Refused || e instanceof NotFound) return e.message
        if (e && !(e instanceof OutcomeUnknown)) console.error(`Watching a browser failed: ${(e as Error).name}`)
        return "The connection to the browser was lost."
      }
      void browser.watch(a, chat, async ({ jpeg, ...rest }) => {
        say({ picture: { n: ++n, ...rest, ...(jpeg ? { jpeg: jpeg.toString("base64") } : {}) } })
        while (n - v.seen >= mostOnTheWay && !stop.signal.aborted) await new Promise<void>((go) => { v.go = go })
        if (stop.signal.aborted) throw new Error("Nobody watches")
      }, stop.signal).then(() => say({ problem: problem() }), (e) => say({ problem: problem(e) })).finally(() => { stop.abort(); res.end() })
    },
    seen(person: string, id: string, n: number): void {
      const v = views.get(id)
      if (v?.person !== person) throw new NotFound()
      v.seen = Math.max(v.seen, n)
      v.go()
    },
    close(): void { for (const v of [...views.values()]) v.stop.abort() },
  }
}
export type Views = ReturnType<typeof openViews>
