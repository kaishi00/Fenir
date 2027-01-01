// Keeps the server and this computer's record in step. A command starts only
// because an answer from the server lists it, never from the record alone.
import { randomUUID } from "node:crypto"
import { parseSyncResponse, type Command, type Report, type SyncRequest, type SyncResponse } from "@fenir/protocol"
import { asks, away, letBegin, mayGoOn, seenThere, stopAsked } from "./far.ts"
import { askToStop, inTheWay, probe, readOutput, startHolder } from "./holder.ts"
import { wholeOutput } from "./output.ts"
import type { Records } from "./records.ts"

/** For one output, on a slow connection too. */
const sendMs = 20 * 60_000
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
async function until(ms: number, check: () => boolean): Promise<boolean> {
  for (const end = Date.now() + ms; !check(); await wait(50)) if (Date.now() > end) return false
  return true
}

/** The secret goes over the network, so only this computer may be reached without HTTPS. */
export function checkAddress(address: string): URL {
  const url = new URL(address)
  if (url.protocol === "https:" || (url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))) return url
  throw new Error("The server's address must start with https://")
}

export class Removed extends Error {
  constructor() { super("The server no longer knows this computer. Pair it again.") }
}

/** `late`: whether a command came after its chat was deleted. `waits`: whether it can't start yet. */
export async function runLoop(o: { address: string; secret: string; records: Records; closing: AbortSignal; local?: boolean; late?: (c: Command) => boolean; waits?: (c: Command) => boolean; idleMs?: number; busy?: () => boolean; log(line: string): void }): Promise<void> {
  const { records } = o
  const url = new URL("/v1/runner/sync", checkAddress(o.address))
  const start = randomUUID()
  let n = 0
  /** Commands that couldn't be written down, so they never started. */
  const refused = new Map<string, Report>()
  /** Commands that were given a holder. A slow one may not have claimed its command yet. */
  const started = new Set<string>()

  /** Commands whose whole output is on its way, one after the other. The server knows how they ended. */
  const sending = new Set<string>()
  let line = Promise.resolve()

  async function sendOutput(id: string): Promise<void> {
    for (let tries = 0; !o.closing.aborted; tries++) {
      try {
        const { text, gap = {} } = await wholeOutput(records, id), at = new URL(`/v1/runner/spaces/${records.command(id).space}/commands/${id}/output`, url)
        for (const [name, n] of Object.entries(gap)) at.searchParams.set(name, String(n))
        const r = await fetch(at, {
          method: "PUT", redirect: "error", signal: AbortSignal.any([o.closing, AbortSignal.timeout(sendMs)]),
          headers: { authorization: `Bearer ${o.secret}`, "content-type": "text/plain" }, body: text,
        })
        await r.arrayBuffer()
        if (r.status === 401) return
        if (r.ok || r.status === 404) return records.confirm([id]) // 404: it was deleted there
      } catch { /* tried again */ }
      const seconds = Math.min(2 ** tries, 60)
      for (const end = Date.now() + seconds * 1000; Date.now() < end && !o.closing.aborted;) await wait(100)
    }
  }

  const awayOf = (id: string) => away(records.folder(id))
  /** Commands for another machine that weren't seen there yet when their holder was lost. They could start, so the server is asked first whether they still may. */
  const unsure = new Set<string>()
  /** It goes on where it runs, so another holder takes it up. */
  async function takeUp(id: string): Promise<void> {
    startHolder(records.folder(id), true)
    for (const end = Date.now() + 5000; Date.now() < end && records.stage(id) !== "ended" && (await probe(records.folder(id)).catch(() => "gone")) === "gone";) await wait(100)
  }

  /** What became of every unconfirmed command, by its record and its holder. */
  async function survey(): Promise<Report[]> {
    const reports: Report[] = [...refused.values()]
    unsure.clear()
    for (const id of records.open()) {
      if (refused.has(id) || sending.has(id) || !records.known(id)) continue // or it was removed meanwhile
      const { space } = records.command(id)
      let stage = records.stage(id)
      if (stage === "claimed") {
        // A holder that can't be asked is taken as running. Only "gone" is certain.
        const holder = await probe(records.folder(id)).catch(() => "alive")
        stage = records.stage(id)
        if (stage === "claimed" && holder === "gone" && mayGoOn(records.command(id))) {
          if (seenThere(records.folder(id))) await takeUp(id) // nothing starts a second time from that
          else unsure.add(id)
          stage = records.stage(id)
        } else if (stage === "claimed" && holder === "gone") {
          records.settle(id, { kind: "unknown", why: "holder-lost" }, readOutput(records.folder(id)))
          stage = "ended"
        }
      }
      if (stage === "ended") reports.push({ id, space, state: "settled", ...records.outcome(id)! })
      else reports.push({ id, space, state: stage === "claimed" ? "running" : "received", ...(stage === "claimed" && unsure.has(id) ? { away: "ready" as const } : stage === "claimed" && awayOf(id) ? { away: awayOf(id)!, ...(awayOf(id) === "ready" && asks(records.folder(id)) ? { ask: asks(records.folder(id))! } : {}) } : {}), ...(stage === "claimed" && !unsure.has(id) && stopAsked(records.folder(id)) ? { stopping: true } : {}) })
    }
    return reports
  }

  async function post(reports: Report[], signal: AbortSignal, closing?: true): Promise<SyncResponse> {
    const body: SyncRequest = { protocol: 1, record: { id: records.id, changes: records.changes }, turn: { start, n: n++ }, reports, ...(closing ? { closing } : {}) }
    const r = await fetch(url, {
      method: "POST", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(closing ? 5000 : 40_000)]),
      headers: { authorization: `Bearer ${o.secret}`, "content-type": "application/json" }, body: JSON.stringify(body),
    })
    if (r.status === 401) throw new Removed()
    if (!r.ok) throw new Error(`The server answered ${r.status}`)
    return parseSyncResponse(await r.json())
  }

  /** Aborts a waiting request as soon as there is something new to say. */
  function watch(reports: Report[]): AbortController & { done(): void } {
    const news = new AbortController() as AbortController & { done(): void }
    const running = reports.filter((r) => r.state === "running").map((r) => r.id), was = new Map(reports.map((r) => [r.id, `${r.away} ${r.ask}`])), nowOf = (id: string) => `${awayOf(id)} ${awayOf(id) === "ready" ? asks(records.folder(id)) : undefined}`
    let round = 0
    const timer = setInterval(async () => {
      if (running.some((id) => records.stage(id) === "ended" || (!unsure.has(id) && nowOf(id) !== was.get(id)))) return news.abort()
      if (++round % 10) return
      for (const id of running) if (!unsure.has(id) && (await probe(records.folder(id)).catch(() => "alive")) === "gone") news.abort()
    }, 300)
    const close = () => news.abort()
    o.closing.addEventListener("abort", close)
    news.done = () => { clearInterval(timer); o.closing.removeEventListener("abort", close) }
    return news
  }

  async function begin(c: Command): Promise<void> {
    if (o.late?.(c) && records.stage(c.id) === "none") return void refused.set(c.id, { id: c.id, space: c.space, state: "settled", outcome: { kind: "refused", why: "Its chat was deleted" } })
    try {
      records.receive(c)
      if (records.stage(c.id) !== "received") return // it started before, so the next request says how it went
      records.noteStart(c.id)
    } catch (e) {
      refused.set(c.id, { id: c.id, space: c.space, state: "settled", outcome: { kind: "refused", why: `This computer couldn't save the command: ${(e as Error).message}` } })
      return
    }
    started.add(c.id)
    startHolder(records.folder(c.id))
    await until(5000, () => records.stage(c.id) !== "received")
  }

  /** The server has saved how these ended, and wants nothing more of them. */
  const done = (a: SyncResponse) => records.confirm(a.settled.filter((id) => !a.send.includes(id)))

  async function follow(a: SyncResponse): Promise<void> {
    done(a)
    for (const id of a.send) {
      if (sending.has(id) || records.stage(id) !== "ended") continue
      sending.add(id)
      line = line.then(() => sendOutput(id)).catch((e) => o.log(`Couldn't send an output: ${(e as Error).message}`)).finally(() => sending.delete(id))
    }
    for (const id of [...a.settled, ...a.notFound]) refused.delete(id)
    for (const id of a.settled) started.delete(id)
    for (const id of [...a.stop, ...a.notFound]) {
      if (records.stage(id) === "none") continue
      try { await askToStop(records.folder(id), "person") } catch (e) { o.log(`Couldn't stop a command yet: ${(e as Error).message}`) }
    }
    records.confirm(a.notFound) // those that have ended. The rest are asked about again
    for (const id of a.go?.length ? records.open() : []) {
      const ask = asks(records.folder(id)) // read once, since the next connection can ask meanwhile
      if (ask && a.go!.includes(ask) && records.stage(id) === "claimed") letBegin(records.folder(id), ask)
    }
    for (const id of unsure) if (records.stage(id) === "claimed") await takeUp(id)
    let later = false
    for (const c of a.run) {
      if (o.closing.aborted) return
      // Not taken yet, so the server lists it again.
      if (o.waits?.(c) || inTheWay(records, c, started).length) later = true
      else await begin(c)
    }
    if (later) await wait(1000)
  }

  async function stopAll(by: "person" | "shutdown"): Promise<boolean> {
    // One that was received and given no holder can safely start later, so it is left alone.
    const held = records.open().filter((id) => records.stage(id) === "claimed" || (started.has(id) && records.stage(id) === "received"))
    await Promise.all(held.map((id) => askToStop(records.folder(id), by).catch(() => {})))
    return until(10_000, () => held.every((id) => records.stage(id) === "ended"))
  }

  let failures = 0, busy = Date.now()
  // One that is started when it is needed ends after a while with nothing to do. `busy`: whether something else than a command is.
  const idle = () => o.idleMs !== undefined && !failures && Date.now() - busy > o.idleMs && !o.busy?.() && !records.open().length
  while (!o.closing.aborted && !idle()) {
    const reports = await survey()
    const news = watch(reports)
    try {
      const answer = await post(reports, news.signal)
      if (failures) o.log("Connected again")
      failures = 0
      news.done()
      await follow(answer)
      if (reports.length || answer.run.length || sending.size || o.busy?.()) busy = Date.now()
      await wait(100)
    } catch (e) {
      news.done()
      // The server's own computer is never removed. Nobody has set Fenir up yet, or it runs nothing there for now.
      if (e instanceof Removed && !o.local) {
        await stopAll("person")
        throw e
      }
      if (news.signal.aborted) continue
      const seconds = Math.min(2 ** failures++, o.local ? 5 : 30) // here the server is back soon, and someone may be setting it up
      o.log(`No answer from the server, trying again in ${seconds} s`)
      for (const end = Date.now() + seconds * 1000; Date.now() < end && !o.closing.aborted;) await wait(100)
    }
  }

  await stopAll("shutdown")
  const last = await survey()
  if (last.some((r) => r.state === "running")) return // not a confirmed shutdown, so the server isn't told it is one
  await post(last, new AbortController().signal, true).then(done) // what it wants the output of is reported again at the next start
    .catch(() => o.log("The server didn't hear about this shutdown. It learns the rest at the next start"))
}
