// Finding what says the same in other words. It needs a small model, which
// Fenir downloads unless the owner turns it off. Everything works without it, and
// goes on with words alone whenever it isn't there, fails or takes too long.
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { Worker } from "node:worker_threads"
import type { MeaningState } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import type { Server } from "../storage.ts"
import { files, model, type File } from "./model.ts"

export type Asked = { nr: number; text: string }
export type Answered = { nr: number; vector: Float32Array } | { nr: number; failed: string }

/** More of a text says little more about what it means, and takes longer. */
const longest = 2000
/** How long a download may stand still. */
const stillMs = 30_000

/** How long after a download that failed it tries again, then after the next. The last one goes on. */
const againMs = [60_000, 600_000, 3_600_000]

/** `first`: whether it is on until the owner says otherwise. The rest: others than the real ones, for tests. */
export type Options = { first?: boolean; files?: File[]; worker?: URL; againMs?: number[] }
/** `changed`: called when its state is another, apart from how far a download is. */
export function openMeaning(server: Server, o: Options = {}, changed: () => void = () => {}) {
  const needed = o.files ?? files, size = needed.reduce((n, f) => n + f.size, 0), all = path.join(server.dir, "meaning"), dir = path.join(all, createHash("sha256").update(model).digest("hex").slice(0, 16))
  const on = () => server.setting("meaning", () => (o.first ? "on" : "off")) === "on"
  const asked = new Map<string, Promise<Float32Array>>()
  const waiting = new Map<number, PromiseWithResolvers<Float32Array>>(), whenReady: (() => void)[] = []
  let worker: Worker | undefined, ready = false, last = 0, got = 0, problem: string | undefined, loading: AbortController | undefined, closed = false, ending: Promise<unknown> = Promise.resolve(), downloading: Promise<void> = Promise.resolve(), turning: Promise<void> = Promise.resolve(), failed = 0, again: NodeJS.Timeout | undefined

  function end(why: string): void {
    const w = worker
    worker = undefined
    ready = false
    for (const p of waiting.values()) p.reject(new Error(why))
    waiting.clear()
    if (w) ending = Promise.all([ending, w.terminate()])
  }
  function broke(): void {
    end("It ended early")
    problem = "It stopped working. Turn it off and on again."
    console.error("Search by meaning ended early")
    changed()
  }
  function start(): void {
    const w = worker = new Worker(o.worker ?? new URL("./meaning-worker.ts", import.meta.url), { workerData: { dir } })
    w.unref()
    const over = () => { if (worker === w) broke() }
    w.on("message", (a: Answered | "ready") => {
      if (worker !== w) return
      if (a === "ready") { ready = true; for (const f of whenReady) f(); changed(); return }
      const p = waiting.get(a.nr)
      waiting.delete(a.nr)
      if ("failed" in a) p?.reject(new Error(`What a text means couldn't be worked out: ${a.failed}`))
      else p?.resolve(a.vector)
    })
    w.on("error", over)
    w.on("exit", over)
  }

  /** One file, under its own name only once all of it is there and is what it should be. */
  async function fetchOne(f: File, signal: AbortSignal): Promise<void> {
    const to = path.join(dir, f.name), part = `${to}.part`, hash = createHash("sha256"), still = new AbortController()
    if (fs.existsSync(to)) { got += f.size; return }
    const out = await fs.promises.open(part, "w"), timer = setTimeout(() => still.abort(), stillMs)
    let n = 0
    try {
      const res = await fetch(f.from, { signal: AbortSignal.any([signal, still.signal]) })
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
      for await (const piece of res.body) {
        timer.refresh()
        if ((n += piece.length) > f.size) throw new Error("too long")
        hash.update(piece)
        await out.writeFile(piece) // all of it, where write can stop halfway
        got += piece.length
      }
      await out.sync()
      if (n !== f.size || hash.digest("hex") !== f.sha256) throw new Error("not the right file")
      signal.throwIfAborted()
    } catch (e) { await out.close().catch(() => {}); fs.rmSync(part, { force: true }); throw e } finally { clearTimeout(timer) }
    await out.close()
    fs.renameSync(part, to)
  }
  async function load(): Promise<void> {
    if (loading || worker || closed) return
    const mine = loading = new AbortController()
    clearTimeout(again)
    if (problem !== undefined) { problem = undefined; changed() }
    got = 0
    try {
      fs.mkdirSync(dir, { recursive: true })
      for (const old of fs.readdirSync(all)) if (old !== path.basename(dir)) fs.rmSync(path.join(all, old), { recursive: true, force: true }) // what another model needed
      for (const f of needed) await fetchOne(f, mine.signal)
      if (!mine.signal.aborted) { failed = 0; start() }
    } catch (e) {
      if (mine.signal.aborted) return
      console.error(`Search by meaning couldn't be downloaded: ${(e as Error).message}`)
      problem = "The download didn't finish. Fenir tries again by itself."
      const waits = o.againMs ?? againMs
      again = setTimeout(() => { if (on()) downloading = load() }, waits[Math.min(failed++, waits.length - 1)]!).unref()
      changed()
    } finally {
      if (loading === mine) loading = undefined
    }
  }
  if (on()) downloading = load()

  return {
    state: (): MeaningState => ({ on: on(), ready, size, got: worker ? size : loading ? Math.min(got, size) : 0, ...(problem === undefined ? {} : { problem }) }),
    /** Off also deletes the files. */
    async allow(person: string, yes: boolean): Promise<void> {
      if (server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") throw new Refused("Only the owner can change this.")
      server.changeSetting("meaning", yes ? "on" : "off")
      problem = undefined
      failed = 0
      clearTimeout(again)
      changed()
      // One after the other, however fast someone changes it. What it is by then counts.
      if (yes) { turning = turning.then(() => { if (on()) downloading = load() }); return }
      loading?.abort()
      end("It was turned off")
      await (turning = turning.then(async () => {
        await Promise.all([ending, downloading])
        if (!on()) fs.rmSync(all, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      }))
    },
    ready: () => ready,
    /** It doesn't answer any more. */
    stuck: (): void => { if (worker) broke() },
    onReady(f: () => void): void { whenReady.push(f) },
    /** What a text means, as numbers. Who asks for the same while that is worked out gets the same. */
    of(text: string, signal?: AbortSignal): Promise<Float32Array> {
      if (!worker || !ready) return Promise.reject(new Error("It isn't there"))
      const same = asked.get(text)
      if (same) return same
      const p = Promise.withResolvers<Float32Array>(), nr = ++last, done = () => { asked.delete(text) }
      asked.set(text, p.promise)
      p.promise.then(done, done)
      waiting.set(nr, p)
      signal?.addEventListener("abort", () => { waiting.delete(nr); p.reject(signal.reason) }, { once: true })
      worker.postMessage({ nr, text: text.slice(0, longest) } satisfies Asked)
      return p.promise
    },
    async close(): Promise<void> { closed = true; clearTimeout(again); loading?.abort(); end("Fenir is stopping"); await Promise.all([ending, downloading]) },
  }
}
export type Meaning = ReturnType<typeof openMeaning>
