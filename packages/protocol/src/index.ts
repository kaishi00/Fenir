// What the server and a runner say to each other. Both check everything they
// are sent, and keep only the fields named here.

export type Level = "contained" | "ask" | "trusted"
export type Command = {
  id: string; space: string; job: string
  command: string; shell: "bash" | "powershell"
  level: Level; hosts: string[]; timeoutMs: number
}
export type Outcome =
  | { kind: "ended"; exitCode: number }
  | { kind: "stopped"; by: "person" | "timeout" }
  | { kind: "refused"; why: string }
  /** The command's effect may or may not have happened. It is never run again automatically. */
  | { kind: "unknown"; why: "holder-lost" | "record-lost" | "stop-unconfirmed" | "shutdown" | "computer-removed" }
export type Output = { bytes: number; head: string; tail: string }
export type Report = {
  id: string; space: string
  state: "received" | "running" | "settled"
  outcome?: Outcome; output?: Output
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
/** `notFound`: reported commands this runner has no access to, or that don't exist. It isn't told which. */
export type SyncResponse = { run: Command[]; stop: string[]; settled: string[]; notFound: string[] }

/** IDs become folder names, so they hold nothing a path could use. */
export function isId(x: unknown): x is string {
  return typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(x)
}

type Fields = Record<string, unknown>

function bad(what: string): never {
  throw new Error(`Not a valid message: ${what}`)
}
export function object(x: unknown, what: string): Fields {
  return typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Fields) : bad(what)
}
function list<T>(x: unknown, what: string, each: (x: unknown) => T): T[] {
  return Array.isArray(x) ? x.map(each) : bad(what)
}
export function id(x: unknown, what = "id"): string {
  return isId(x) ? x : bad(what)
}
export function text(x: unknown, what: string): string {
  return typeof x === "string" ? x : bad(what)
}
function integer(x: unknown, what: string, least = 0, most = Number.MAX_SAFE_INTEGER): number {
  return Number.isSafeInteger(x) && (x as number) >= least && (x as number) <= most ? (x as number) : bad(what)
}
function oneOf<const T extends string>(x: unknown, what: string, values: readonly T[]): T {
  return values.includes(x as T) ? (x as T) : bad(what)
}

export function parseCommand(x: unknown): Command {
  const c = object(x, "command")
  return {
    id: id(c.id), space: id(c.space, "space"), job: id(c.job, "job"),
    command: text(c.command, "command"),
    shell: oneOf(c.shell, "shell", ["bash", "powershell"]),
    level: oneOf(c.level, "level", ["contained", "ask", "trusted"]),
    hosts: list(c.hosts, "hosts", (h) => text(h, "host")),
    timeoutMs: integer(c.timeoutMs, "timeoutMs", 1, 2 ** 31 - 1), // the longest a timer can wait, 24 days
  }
}

export function parseOutcome(x: unknown): Outcome {
  const o = object(x, "outcome")
  const kind = oneOf(o.kind, "outcome kind", ["ended", "stopped", "refused", "unknown"])
  switch (kind) {
    // Windows exit codes go above 2^31, and some shells report negative ones.
    case "ended": return { kind, exitCode: integer(o.exitCode, "exitCode", Number.MIN_SAFE_INTEGER) }
    case "stopped": return { kind, by: oneOf(o.by, "by", ["person", "timeout"]) }
    case "refused": return { kind, why: text(o.why, "why") }
    case "unknown": return { kind, why: oneOf(o.why, "why", ["holder-lost", "record-lost", "stop-unconfirmed", "shutdown", "computer-removed"]) }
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
  return {
    id: id(r.id), space: id(r.space, "space"), state,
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
    notFound: list(r.notFound, "notFound", (i) => id(i)),
  }
}
