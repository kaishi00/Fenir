// Sending commands to runners, and working out what became of them.
//
// A command is only ever sent from `sync`, while the server holds the runner's
// full list of commands it hasn't confirmed. A lost connection or a timer
// changes nothing, so neither can cause a second send.
import { randomUUID } from "node:crypto"
import type { Command, Outcome, Output, Report, SyncRequest, SyncResponse } from "@fenir/protocol"
import { NotFound, transaction, type Access, type Db, type Server } from "./storage.ts"

export type State = "queued" | "sent" | "received" | "running" | "settled"
export type Seen = "same" | "replaced"
export type Decision = "send" | "wait" | "take" | "unknown"
export type Connection = "connected" | "disconnected" | "shut-down"
export type View = { id: string; state: State; outcome?: Outcome; output?: Output; connection: Connection; waiting?: string }

export class Refused extends Error {}

const longestHoldMs = 25_000
const withoutLocal = "Fenir was started without running commands on its own computer"

/** `replaced`: the runner's record isn't the one the server saw last, so it can't tell what already ran. */
export function decide(state: State, record: Seen, report?: Report["state"]): Decision {
  if (state === "settled") return "wait"
  if (state === "queued" && !report) return "send"
  if (record === "replaced") return "unknown"
  if (report === "running" || report === "settled") return "take"
  if (state === "running") return "unknown" // it was running, and the record no longer says so
  if (state === "received" && !report) return "unknown"
  return "send" // it never started. The runner starts an ID only once
}

type Row = { id: string; runner: string; command: string; state: State; stop: number; outcome: string | null; output: string | null }

export function openCommands(server: Server, o: { goneAfterMs?: number; now?: () => number } = {}) {
  const { goneAfterMs = 60_000, now = Date.now } = o
  /** A waiting runner still has to be heard from in time. */
  const holdMs = Math.min(longestHoldMs, goneAfterMs / 2)
  const { db } = server
  const waiting = new Map<string, () => void>()
  const turns = new Map<string, { start: string; n: number }>()

  const wake = (runner: string) => waiting.get(runner)?.()
  const find = (space: Db, id: string) => space.prepare("SELECT * FROM commands WHERE id = ?").get(id) as Row | undefined
  const settle = (space: Db, id: string, outcome: Outcome, output?: Output) =>
    space.prepare("UPDATE commands SET state = 'settled', outcome = ?, output = ? WHERE id = ? AND state <> 'settled'")
      .run(JSON.stringify(outcome), output ? JSON.stringify(output) : null, id)

  function connection(runner: string): Connection {
    const r = db.prepare("SELECT seen, closed FROM runners WHERE id = ? AND fingerprint IS NOT NULL").get(runner)
    if (r?.closed) return "shut-down"
    return r && r.seen !== null && now() - Number(r.seen) < goneAfterMs ? "connected" : "disconnected"
  }

  /** Gives up on a runner's commands in one space. */
  function abandon(runner: string, space: string): void {
    const s = server.space(server.runnerAccess(runner, space))
    transaction(s, () => {
      for (const { id, state } of s.prepare("SELECT id, state FROM commands WHERE runner = ? AND state <> 'settled'").all(runner) as Row[])
        settle(s, id, state === "queued" ? { kind: "refused", why: "The computer was removed before this started" } : { kind: "unknown", why: "computer-removed" })
    })
  }

  const localOff = (runner: string) => db.prepare("SELECT 1 FROM runners WHERE id = ? AND fingerprint = 'off'").get(runner) !== undefined
  const isLocal = (runner: string) => db.prepare("SELECT 1 FROM runners WHERE id = ? AND kind = 'local'").get(runner) !== undefined

  /** The computer for a command that names none. */
  function place(a: Access): string {
    const role = db.prepare("SELECT role FROM people WHERE id = ?").get(a.person)?.role
    if (role !== "owner" || server.personalSpace(a.person) !== a.space) throw new Refused("Fenir's own computer runs commands only for its owner, in their own space")
    const local = db.prepare("SELECT id FROM runners WHERE kind = 'local'").get()
    if (!local) throw new Refused(withoutLocal)
    return local.id as string
  }

  /** Why this space's commands can't run there, if they can't. */
  function unusable(runner: string, space: string): string | undefined {
    // All contained commands on a Windows computer run as one account, whose own folders and settings they share.
    const { platform, person } = db.prepare("SELECT platform, person FROM runners WHERE id = ?").get(runner)!
    if (platform === "win32" && db.prepare("SELECT 1 FROM members WHERE space = ? AND person <> ?").get(space, person!))
      return "A Windows computer can't keep two people's commands apart yet, so a project they share can't use it"
  }

  return {
    connection,
    unusable,

    /** Without a runner, on the server's own computer. */
    queue(a: Access, runner: string | undefined, c: Omit<Command, "id" | "space">): string {
      const s = server.space(a)
      runner ??= place(a)
      const { person } = server.runnerAccess(runner, a.space)
      if (localOff(runner)) throw new Refused(withoutLocal)
      // Anything less than contained can reach all its owner can, so only they may ask for it, and only for themselves.
      if (c.level !== "contained" && (a.person !== person || server.personalSpace(person) !== a.space))
        throw new Refused("Only the computer's owner can run this without containment, in their own space")
      // The server's data has the same account there, and anything less than contained could read it.
      if (c.level !== "contained" && isLocal(runner)) throw new Refused("Commands on Fenir's own computer are always contained for now")
      const why = unusable(runner, a.space)
      if (why) throw new Refused(why)
      const command: Command = { ...c, id: randomUUID(), space: a.space }
      s.prepare("INSERT INTO commands (id, runner, person, created, command) VALUES (?, ?, ?, ?, ?)")
        .run(command.id, runner, a.person, now(), JSON.stringify(command))
      wake(runner)
      return command.id
    },

    requestStop(a: Access, id: string): void {
      const s = server.space(a)
      const row = find(s, id)
      if (!row) throw new NotFound()
      if (row.state === "queued") settle(s, id, { kind: "stopped", by: "person" })
      else if (row.state !== "settled") s.prepare("UPDATE commands SET stop = 1 WHERE id = ?").run(id)
      wake(row.runner)
    },

    view(a: Access, id: string): View {
      const row = find(server.space(a), id)
      if (!row) throw new NotFound()
      const c = connection(row.runner)
      const started = row.state !== "queued" && row.state !== "settled"
      return {
        id, state: row.state, connection: c,
        ...(row.outcome ? { outcome: JSON.parse(row.outcome) } : {}),
        ...(row.output ? { output: JSON.parse(row.output) } : {}),
        ...(row.state === "settled" || c === "connected" ? {}
          : { waiting: started && c === "disconnected" ? "The computer is out of reach. This may still be running." : "This starts when the computer is back." }),
      }
    },

    /** One answer, without waiting. Everything it says is saved before it returns. */
    sync(runner: string, r: SyncRequest): SyncResponse {
      if (r.closing && r.reports.some((x) => x.state === "running")) throw new Refused("A runner that is closing can't have a command running")
      const before = db.prepare("SELECT record, changes FROM runners WHERE id = ?").get(runner)
      if (!before) throw new NotFound()
      const record: Seen = before.record === null || (before.record === r.record.id && r.record.changes >= Number(before.changes)) ? "same" : "replaced"
      const answer: SyncResponse = { run: [], stop: [], settled: [], notFound: [] }
      const reports = new Map(r.reports.map((x) => [x.id, x]))

      for (const space of server.runnerSpaces(runner)) {
        const s = server.space(server.runnerAccess(runner, space))
        transaction(s, () => {
          const rows = new Map((s.prepare("SELECT * FROM commands WHERE runner = ? AND state <> 'settled' ORDER BY created, rowid").all(runner) as Row[]).map((x) => [x.id, x]))
          for (const x of r.reports) {
            if (x.space !== space || rows.has(x.id)) continue
            const row = find(s, x.id)
            if (row?.runner === runner) rows.set(x.id, row)
          }
          for (const row of rows.values()) {
            const report = reports.get(row.id)
            reports.delete(row.id)
            const set = (state: State) => s.prepare("UPDATE commands SET state = ? WHERE id = ?").run(state, row.id)
            switch (decide(row.state, record, report?.state)) {
              case "send":
                if (row.stop && !report) settle(s, row.id, { kind: "stopped", by: "person" }) // it never got there
                else if (row.stop) answer.stop.push(row.id)
                else if (!r.closing) {
                  set(report ? "received" : "sent")
                  answer.run.push(JSON.parse(row.command))
                } else if (report) set("received")
                break
              case "take":
                if (report!.state === "running") {
                  if (row.state !== "running") set("running")
                  if (row.stop) answer.stop.push(row.id)
                } else {
                  settle(s, row.id, report!.outcome!, report!.output)
                  answer.settled.push(row.id)
                }
                break
              case "unknown":
                settle(s, row.id, { kind: "unknown", why: "record-lost" })
                if (report) (report.state === "settled" ? answer.settled : answer.stop).push(row.id)
                break
              case "wait":
                if (report) (report.state === "settled" ? answer.settled : answer.stop).push(row.id)
            }
          }
        })
      }
      answer.notFound.push(...reports.keys())
      // Saved last: after a crash halfway, the same comparison is made again.
      db.prepare("UPDATE runners SET record = ?, changes = ?, seen = ?, closed = ? WHERE id = ?")
        .run(r.record.id, r.record.changes, now(), r.closing ? 1 : 0, runner)
      return answer
    },

    /** `sync`, held until there is something to say. A newer request from the same runner ends it. */
    async syncHeld(runner: string, r: SyncRequest, o: { gone: AbortSignal; allowed: () => boolean }): Promise<SyncResponse> {
      const last = turns.get(runner)
      if (last?.start === r.turn.start && last.n >= r.turn.n) throw new Refused("A later request from this runner already came")
      turns.set(runner, r.turn)
      wake(runner)
      for (const end = now() + holdMs; ;) {
        const answer = this.sync(runner, r)
        const left = end - now()
        if (r.closing || left <= 0 || Object.values(answer).some((x) => x.length > 0)) return answer
        await new Promise<void>((done) => {
          const timer = setTimeout(finish, left)
          function finish() {
            clearTimeout(timer)
            o.gone.removeEventListener("abort", finish)
            if (waiting.get(runner) === finish) waiting.delete(runner)
            done()
          }
          waiting.set(runner, finish)
          o.gone.addEventListener("abort", finish)
        })
        if (o.gone.aborted || turns.get(runner) !== r.turn) throw new Refused("A later request from this runner already came")
        if (!o.allowed()) throw new NotFound()
      }
    },

    offer(a: Access, runner: string): void {
      if (isLocal(runner)) throw new Refused("Fenir's own computer works for its owner alone")
      db.prepare("INSERT OR IGNORE INTO offers (runner, space) VALUES (?, ?)").run(runner, a.space)
    },
    withdraw(runner: string, space: string): void {
      if (!db.prepare("SELECT 1 FROM offers WHERE runner = ? AND space = ?").get(runner, space)) throw new NotFound()
      abandon(runner, space)
      db.prepare("DELETE FROM offers WHERE runner = ? AND space = ?").run(runner, space)
      wake(runner)
    },
    removeRunner(runner: string): void {
      if (isLocal(runner)) throw new Refused("Fenir's own computer can't be removed")
      for (const space of server.runnerSpaces(runner)) abandon(runner, space)
      transaction(db, () => {
        db.prepare("DELETE FROM offers WHERE runner = ?").run(runner)
        db.prepare("UPDATE runners SET fingerprint = NULL WHERE id = ?").run(runner)
      })
      wake(runner)
    },
  }
}
export type Commands = ReturnType<typeof openCommands>
