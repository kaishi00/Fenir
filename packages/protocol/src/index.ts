// What the server and a runner say to each other. Both check everything they
// are sent, and keep only the fields named here.

import { parseMachineAt, type MachineAt } from "./machines.ts"
import { bad, id, integer, list, object, oneOf, text } from "./parse.ts"

export * from "./app.ts"
export * from "./asks.ts"
export * from "./browser.ts"
export * from "./code.ts"
export { charts, nameDrawings, readChart, type Chart } from "./chart.ts"
export * from "./machines.ts"
export * from "./outside.ts"
export * from "./media.ts"
export * from "./reach.ts"
export * from "./schedules.ts"
export * from "./follows.ts"
export * from "./skills.ts"
export * from "./words.ts"
export { personalities } from "./personalities.ts"
export { bad, id, integer, isId, list, object, oneOf, text, type Fields } from "./parse.ts"

export type Level = "contained" | "ask" | "trusted"
/** What one person's commands may take of a computer that several use. Null: no limit. `memory`: percent of what everyone's have there together. `disk`: GB for their files. `hours`: how long one may run. */
export type Portion = { memory: number | null; processes: number | null; disk: number | null; hours: number | null }
/** Until the owner says otherwise. */
export const usualPortion: Portion = { memory: 50, processes: 1024, disk: 10, hours: null }
const most: Portion = { memory: 100, processes: 4_000_000, disk: 1_000_000, hours: 24 * 365 }
export function parsePortion(x: unknown): Portion {
  const p = object(x, "portion"), one = (k: keyof Portion) => (p[k] === null ? null : integer(p[k], k, 1, most[k]!))
  return { memory: one("memory"), processes: one("processes"), disk: one("disk"), hours: one("hours") }
}
/** Why a command of someone else may not take this long there. */
export const tooLong = (hours: number): string => `Fenir's owner lets a command run for ${hours} ${hours === 1 ? "hour" : "hours"} at most`
export type Command = {
  id: string; space: string; job: string
  command: string; shell: "bash" | "powershell"
  level: Level; hosts: string[]; /** After that it is stopped. Without it, it runs until it ends or someone stops it. */ timeoutMs?: number
  /** Contained, it reaches every site outside the home too, and not only `hosts`. */
  web?: true
  /** Networks that are home besides those the runner sees for itself, as Fenir's owner says. */
  home?: string[]
  /** For someone else than Fenir's owner, on a computer of their own: what its person let it reach in that computer's network, and where Fenir is, which stays closed to it. Only ever on its way to a runner. */
  near?: { hosts: string[]; fenir: { port: number; doors: string[]; addresses: string[] } }
  /** Opens Fenir's administration while the command runs, for one whose bot may administer Fenir. Only ever on its way to a runner. */
  key?: string
  /** What its person may take, where several use that computer. */
  portion?: Portion
  /** Run there over SSH, and not on the runner's own computer. Only for its owner. */
  machine?: MachineAt
}
export type Outcome =
  | { kind: "ended"; exitCode: number }
  /** "disk": its person has no room left on that computer. What it printed ends with the reason. */
  | { kind: "stopped"; by: "person" | "timeout" | "disk" }
  | { kind: "refused"; why: string }
  /** The command's effect may or may not have happened. It is never run again automatically. */
  | { kind: "unknown"; why: "holder-lost" | "record-lost" | "stop-unconfirmed" | "shutdown" | "computer-removed" | "machine-lost" }
/** Of a short one, `head` is all of it. */
export type Output = { bytes: number; head: string; tail: string }
/** What of a very long output wasn't kept: its lines, if whole ones are missing, and its bytes. */
export type Gap = { from?: number; to?: number; bytes: number }
/** Said wherever someone reads or searches such an output, so that nobody takes the rest for all of it. */
export function notKept({ from, to, bytes }: Gap): string {
  const n = (x: number) => x.toLocaleString("en-US")
  return `NOT KEPT: ${from === undefined || to === undefined ? `${n(bytes)} bytes` : `${n(to - from + 1)} lines (${n(from)} to ${n(to)}, ${n(bytes)} bytes)`} from the middle. Nobody can read or search them.`
}
/** Of a command on another machine: that can't be reached, and nothing was sent yet (`before`) or it goes on there (`during`), or it can't end it (`left`). `ready`: it is there, and the command could begin now, if it still may. */
export type Away = (typeof aways)[number]
const aways = ["before", "during", "left", "ready"] as const
/** What a command has printed that still runs. `bytes`: where a later look goes on. `left`: what isn't here between `head` and `tail`, and from where on. */
export type SoFar = { bytes: number; head: string; left?: { from: number; bytes: number }; tail?: string }
export function parseSoFar(x: unknown): SoFar {
  const s = object(x, "output so far"), left = s.left === undefined ? undefined : object(s.left, "left")
  return { bytes: integer(s.bytes, "bytes"), head: text(s.head, "head"), ...(left ? { left: { from: integer(left.from, "from"), bytes: integer(left.bytes, "bytes") }, tail: text(s.tail, "tail") } : {}) }
}

export type Report = {
  id: string; space: string
  state: "received" | "running" | "settled"
  outcome?: Outcome; output?: Output
  away?: Away
  /** With `ready`: which connection asks. Only an answer to this one lets it begin. */
  ask?: string
  /** The runner knows that it is to be stopped, and goes on trying. */
  stopping?: true
}
/**
 * `reports` lists every command the server hasn't confirmed as settled.
 * `turn` orders the requests of one run of the runner, so one that got stuck on
 * the way can't undo a later one. `closing` is its last word before a normal shutdown.
 */
export type SyncRequest = {
  protocol: 1; record: { id: string; changes: number }; turn: { start: string; n: number }
  reports: Report[]; closing?: true
}
/**
 * `notFound`: reported commands this runner has no access to, or that don't exist. It isn't told which.
 * `send`: those of `settled` that the server wants the whole output of. The runner keeps them until it has sent that.
 */
export type SyncResponse = { run: Command[]; stop: string[]; settled: string[]; send: string[]; notFound: string[]; /** The `ask` of those that are `ready` and may begin. */ go?: string[] }

function parseNear(x: unknown): NonNullable<Command["near"]> {
  const n = object(x, "near"), f = object(n.fenir, "fenir")
  return { hosts: list(n.hosts, "hosts", (h) => text(h, "host")), fenir: { port: integer(f.port, "port"), doors: list(f.doors, "doors", (d) => text(d, "door")), addresses: list(f.addresses, "addresses", (a) => text(a, "address")) } }
}
export function parseCommand(x: unknown): Command {
  const c = object(x, "command")
  return {
    id: id(c.id), space: id(c.space, "space"), job: id(c.job, "job"),
    command: text(c.command, "command"),
    shell: oneOf(c.shell, "shell", ["bash", "powershell"]),
    level: oneOf(c.level, "level", ["contained", "ask", "trusted"]),
    hosts: list(c.hosts, "hosts", (h) => text(h, "host")),
    ...(c.timeoutMs === undefined ? {} : { timeoutMs: integer(c.timeoutMs, "timeoutMs", 1) }),
    ...(c.web === true ? { web: true as const } : {}),
    ...(c.home === undefined ? {} : { home: list(c.home, "home", (n) => text(n, "network")) }),
    ...(c.near === undefined ? {} : { near: parseNear(c.near) }),
    ...(c.key === undefined ? {} : { key: text(c.key, "key") }),
    ...(c.portion === undefined ? {} : { portion: parsePortion(c.portion) }),
    ...(c.machine === undefined ? {} : { machine: parseMachineAt(c.machine) }),
  }
}

export function parseOutcome(x: unknown): Outcome {
  const o = object(x, "outcome")
  const kind = oneOf(o.kind, "outcome kind", ["ended", "stopped", "refused", "unknown"])
  switch (kind) {
    // Windows exit codes go above 2^31, and some shells report negative ones.
    case "ended": return { kind, exitCode: integer(o.exitCode, "exitCode", Number.MIN_SAFE_INTEGER) }
    case "stopped": return { kind, by: oneOf(o.by, "by", ["person", "timeout", "disk"]) }
    case "refused": return { kind, why: text(o.why, "why") }
    case "unknown": return { kind, why: oneOf(o.why, "why", ["holder-lost", "record-lost", "stop-unconfirmed", "shutdown", "computer-removed", "machine-lost"]) }
  }
}

export function parseOutput(x: unknown): Output {
  const o = object(x, "output")
  return { bytes: integer(o.bytes, "bytes"), head: text(o.head, "head"), tail: text(o.tail, "tail") }
}

function parseReport(x: unknown): Report {
  const r = object(x, "report")
  const state = oneOf(r.state, "state", ["received", "running", "settled"])
  if ((state === "settled") !== (r.outcome !== undefined)) bad("an outcome goes with a settled command only")
  if (state !== "settled" && r.output !== undefined) bad("output goes with a settled command only")
  if ((r.away !== undefined || r.ask !== undefined || r.stopping !== undefined) && state !== "running") bad("away")
  return {
    id: id(r.id), space: id(r.space, "space"), state, ...(r.away === undefined ? {} : { away: oneOf(r.away, "away", aways) }), ...(r.ask === undefined ? {} : { ask: id(r.ask, "ask") }), ...(r.stopping === true ? { stopping: true } : {}),
    ...(r.outcome === undefined ? {} : { outcome: parseOutcome(r.outcome) }),
    ...(r.output === undefined ? {} : { output: parseOutput(r.output) }),
  }
}

export function parseSyncRequest(x: unknown): SyncRequest {
  const r = object(x, "request")
  if (r.protocol !== 1) bad("protocol")
  if (r.closing !== undefined && r.closing !== true) bad("closing")
  const record = object(r.record, "record")
  const turn = object(r.turn, "turn")
  return {
    protocol: 1,
    record: { id: id(record.id, "record id"), changes: integer(record.changes, "changes") },
    turn: { start: id(turn.start, "start"), n: integer(turn.n, "n") },
    reports: list(r.reports, "reports", parseReport),
    ...(r.closing ? { closing: true } : {}),
  }
}

export function parseSyncResponse(x: unknown): SyncResponse {
  const r = object(x, "answer")
  return {
    run: list(r.run, "run", parseCommand),
    stop: list(r.stop, "stop", (i) => id(i)),
    settled: list(r.settled, "settled", (i) => id(i)),
    send: list(r.send, "send", (i) => id(i)),
    notFound: list(r.notFound, "notFound", (i) => id(i)),
    ...(r.go === undefined ? {} : { go: list(r.go, "go", (i) => id(i)) }),
  }
}
