// What the checks on real computers share: asking a server, waiting, and saving what was seen.
import { execFileSync } from "node:child_process"
import path from "node:path"
import type { System } from "../contract/behaviors.ts"
import { record, type Check } from "../contract/checks.ts"

const root = path.join(import.meta.dirname, "..")

/** One that never gets an answer has to give up, or a check would wait for ever. */
export const answerWithin = 120_000
/** The server's own no, not a connection that broke. */
export class Answered extends Error {
  readonly status: number
  constructor(status: number, why: string) { super(why); this.status = status }
}
export type Api = (method: string, at: string, body?: unknown) => Promise<any>

/** Signs in, with a time limit for every request. `end` signs out. */
export async function signIn(address: string, name: string, password: string, device: string): Promise<{ api: Api; end(): Promise<void> }> {
  let secret = ""
  const api: Api = async (method, at, body) => {
    const r = await fetch(new URL(at, address), { method, signal: AbortSignal.timeout(answerWithin), headers: { connection: "close", ...(secret ? { authorization: `Bearer ${secret}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const answer = await r.json() as any
    if (!r.ok) throw new Answered(r.status, answer.error ?? `The server answered ${r.status}`)
    return answer
  }
  secret = (await api("POST", "/v1/sign-in", { name, password, device, keep: "secret" })).secret
  return { api, end: () => api("DELETE", "/v1/sign-in").catch(() => console.log(`This check is still signed in. End "${device}" under ${name}'s devices.`)) }
}

/**
 * Runs one check and saves what it showed. `shown`: the behaviors, by what was seen or by how it failed.
 * `failed`: which of those didn't hold although the check got to its end.
 */
export async function keep(file: string, system: System, check: string, go: () => Promise<string>, shown: (saw: string) => string[], failed: (id: string, saw: string) => boolean = () => false): Promise<void> {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim()
  const commit = `${git("rev-parse", "--short=7", "HEAD")}${git("status", "--porcelain", "--", "packages") ? " with changes" : ""}`
  let saw: string, broken = false
  try { saw = await go() } catch (e) {
    process.exitCode = 1
    if (!(e instanceof Broken)) return console.log(`\n${check}: this showed nothing, so nothing is saved. ${(e as Error).message}`)
    saw = `failed: ${e.message}`
    broken = true
  }
  const shows: Check["shows"] = Object.fromEntries(shown(saw).map((id) => [id, broken || failed(id, saw) ? "failed" : "passed"]))
  console.log(`\n${check}: ${saw}`)
  for (const [id, result] of Object.entries(shows)) console.log(`${id}: ${result}`)
  if (Object.values(shows).includes("failed")) process.exitCode = 1
  record(file, { system, check, date: new Date().toISOString().slice(0, 10), commit, saw, shows })
}

export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** `patience`: the most minutes to wait for anything, where nobody has to walk to a computer first. */
export async function until<T>({ patience = Infinity }: { patience?: number }, minutes: number, what: string, look: () => Promise<T | undefined | false>): Promise<T> {
  const most = Math.min(minutes, patience)
  let last = "nothing was asked yet"
  for (const end = Date.now() + most * 60_000; Date.now() < end; await pause(1000)) {
    try {
      const found = await look()
      if (found) return found
      last = "the server answered, and it hadn't happened"
    } catch (e) { last = (e as Error).message } // the way to the server can be what is being cut
  }
  throw new Error(`Gave up waiting ${most} minutes for ${what}. At the last look: ${last}`)
}
/** Fenir did something it shouldn't. Any other error means that the check showed nothing. */
export class Broken extends Error {}
export function must(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Broken(what)
}
export function needs(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(what)
}
