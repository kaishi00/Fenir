// The one connection that keeps this app current. It says nothing about a drop that is over in 3 seconds,
// and while it is gone, everything that is saved stays usable.
import { readUpdates, type Update } from "@fenir/protocol"
import { signedOut } from "../server.ts"
import { store } from "../store.ts"
import { note } from "./log.ts"
import { app, take } from "./state.ts"

/** `told`: it has been gone for long enough to say so. */
export type Line = { on: boolean; told: boolean }
export const line = store<Line>({ on: false, told: false })

const silent = 45_000, quiet = 3000, waits = [300, 1000, 2000, 4000, 8000, 15_000, 30_000]
/** `turn` goes up with each start and stop, so that one that was stopped never goes on. */
let turn = 0, tries = 0, running = false, now: AbortController | undefined, wake: (() => void) | undefined, last = 0, telling: ReturnType<typeof setTimeout> | undefined, gone = 0
/** What has come and isn't drawn yet. */
let waiting: { place?: string; update: Update }[] = []
const heard = new Set<(u: Update) => void>()
/** Called with each update, once it is in the state. */
export const onUpdate = (f: (u: Update) => void): void => { heard.add(f) }

let drawing = false
function flush(): void {
  drawing = false
  const some = waiting
  waiting = []
  if (!some.length || !running) return
  take(some)
  for (const { update } of some) for (const f of heard) f(update)
}
/** Once per picture, however fast an answer comes. Nobody sees a hidden page, so that one takes its time. */
function soon(): void {
  if (drawing) return
  drawing = true
  if (document.visibilityState === "visible") requestAnimationFrame(flush)
  else setTimeout(flush, 500)
}
document.addEventListener("visibilitychange", () => { if (drawing) flush() })

function lost(): void {
  if (line.get().on || !gone) { gone = Date.now(); line.set({ on: false, told: false }) }
  clearTimeout(telling)
  telling = setTimeout(() => line.set({ on: false, told: true }), Math.max(0, gone + quiet - Date.now()))
}

/** Safari can't read a body with `for await`. */
async function* parts(body: ReadableStream<Uint8Array>, each: (bytes: number) => void): AsyncGenerator<Uint8Array> {
  const r = body.getReader()
  try { for (;;) { const { done, value } = await r.read(); if (done) return; each(value.length); yield value } } finally { r.cancel().catch(() => {}) }
}

async function connect(run: number): Promise<boolean> {
  const mine = now = new AbortController(), at = Date.now(), place = app.get().place
  let bytes = 0, answered: number | null = null, end = "the server closed it", watch: ReturnType<typeof setTimeout> | undefined
  const alive = (n: number) => { bytes += n; last = Date.now(); clearTimeout(watch); watch = setTimeout(() => { end = "nothing came for 45 seconds"; mine.abort() }, silent) }
  alive(0)
  try {
    const res = await fetch(`/v1/updates${place === undefined ? "" : `?after=${encodeURIComponent(place)}`}`, { signal: mine.signal, cache: "no-store" })
    if (!res.ok || !res.body || !res.headers.get("content-type")?.startsWith("text/event-stream")) {
      end = `the answer was ${res.status}`
      if (res.status === 401 && typeof (await res.json().catch(() => null))?.error === "string") signedOut.tell()
      return false
    }
    answered = Date.now() - at
    clearTimeout(telling)
    gone = 0
    line.set({ on: true, told: false })
    for await (const u of readUpdates(parts(res.body, alive))) {
      if (run !== turn) return false
      waiting.push(u)
      soon()
    }
  } catch (e) {
    if (end === "the server closed it") end = mine.signal.aborted ? String(mine.signal.reason ?? "stopped") : navigator.onLine ? "it broke" : "this device was offline"
    if (!(e instanceof Error) && !(e instanceof DOMException)) end = String(e)
  } finally {
    clearTimeout(watch)
    if (run === turn) note({ what: "connection", at, answered, lasted: Date.now() - at, bytes, end })
  }
  return answered !== null
}

export async function start(): Promise<void> {
  const run = ++turn
  running = true
  tries = 0
  while (run === turn) {
    const good = await connect(run)
    if (run !== turn) return
    lost()
    tries = good ? 0 : tries + 1
    const wait = waits[Math.min(tries, waits.length - 1)]! * (0.8 + Math.random() * 0.4)
    await new Promise<void>((go) => { const t = setTimeout(go, wait); wake = () => { clearTimeout(t); go() } })
    wake = undefined
  }
}
export function stop(): void {
  turn++
  running = false
  waiting = []
  now?.abort("signed out")
  wake?.()
  clearTimeout(telling)
  gone = 0
  line.set({ on: false, told: false })
}
/** Someone is here, or the network is back. That is worth a try at once. */
function nudge(): void {
  tries = 0 // and if that one fails, the next come soon again
  if (wake) wake()
  // The server says something every 20 seconds. A phone that slept doesn't know that its connection is dead.
  else if (Date.now() - last > 25_000) now?.abort("this device woke up")
}
addEventListener("online", nudge)
addEventListener("offline", () => now?.abort("this device went offline"))
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") nudge() })
for (const e of ["pointerdown", "keydown"]) addEventListener(e, () => { if (line.get().told) nudge() }, { passive: true, capture: true })
