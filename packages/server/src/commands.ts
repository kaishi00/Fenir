// Sending commands to runners, and working out what became of them.
//
// A command is only ever sent from `sync`, while the server holds the runner's
// full list of commands it hasn't confirmed. A lost connection or a timer
// changes nothing, so neither can cause a second send.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type { Command, Outcome, Output, Report, SyncRequest, SyncResponse } from "@fenir/protocol"
import { refusal } from "./limits.ts"
import { householdWanted } from "./pairing.ts"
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

type Row = { id: string; runner: string; person: string; command: string; state: State; stop: number; outcome: string | null; output: string | null }

export function openCommands(server: Server, o: { goneAfterMs?: number; now?: () => number; home?: () => string[] } = {}) {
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

  const kindOf = (runner: string) => db.prepare("SELECT kind FROM runners WHERE id = ?").get(runner)?.kind
  const isOff = (runner: string) => db.prepare("SELECT 1 FROM runners WHERE id = ? AND kind <> 'remote' AND fingerprint IS NULL").get(runner) !== undefined

  /** The computer for a command that names none: Fenir's own, where the owner and everyone else have a runner each. */
  function place(a: Access): string {
    const role = db.prepare("SELECT role FROM people WHERE id = ?").get(a.person)?.role
    if (server.personalSpace(a.person) !== a.space) throw new Refused("Fenir's own computer runs commands only in a person's own space")
    const own = db.prepare("SELECT id FROM runners WHERE kind = ?").get(role === "owner" ? "local" : "household")
    if (!own) throw new Refused(role === "owner" ? withoutLocal : "On Fenir's own computer, only its owner can run commands until Fenir is installed there under an account of its own")
    return own.id as string
  }

  /** The household's runner only runs while someone needs it. The system starts it when this file is there (scripts/setup/server.sh). */
  const wanted = path.join(server.dir, householdWanted)
  const want = (runner: string) => { if (kindOf(runner) === "household") fs.writeFileSync(wanted, "") }

  return {
    connection,

    /** What Fenir's own computer runs on, if it works for this person. Starts nothing. */
    platform(a: Access): string | undefined {
      try { const runner = place(a); return isOff(runner) ? undefined : db.prepare("SELECT platform FROM runners WHERE id = ?").get(runner)?.platform as string | undefined } catch (e) { if (e instanceof Refused) return undefined; throw e }
    },
    /** The runner on Fenir's own computer that works for this person. It is started if it has to be. */
    ready(a: Access): string {
      server.space(a)
      const runner = place(a)
      if (isOff(runner)) throw new Refused(withoutLocal)
      want(runner)
      return runner
    },

    /** Without a runner, on the server's own computer. */
    queue(a: Access, runner: string | undefined, c: Omit<Command, "id" | "space">): string {
      const s = server.space(a)
      // Named, it is only the owner's to know about.
      if (runner === undefined ? isOff(runner = place(a)) : isOff(runner) && db.prepare("SELECT 1 FROM runners WHERE id = ? AND person = ?").get(runner, a.person)) throw new Refused(withoutLocal)
      server.runnerAccess(runner, a.space)
      const why = refusal(server, a.person, c)
      if (why) throw new Refused(why)
      const command: Command = { ...c, id: randomUUID(), space: a.space }
      want(runner) // first, so that a command isn't saved if this fails and the person tries again
      s.prepare("INSERT INTO commands (id, runner, person, created, command) VALUES (?, ?, ?, ?, ?)")
        .run(command.id, runner, a.person, now(), JSON.stringify(command))
      wake(runner)
      return command.id
    },

    requestStop(a: Access, id: string): void {
      const s = server.space(a)
      const row = find(s, id)
      if (!row) throw new NotFound()
      if (row.state === "settled") return
      if (row.state === "queued") return void settle(s, id, { kind: "stopped", by: "person" })
      s.prepare("UPDATE commands SET stop = 1 WHERE id = ?").run(id)
      want(row.runner)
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
          : { waiting: isOff(row.runner) ? `${withoutLocal}.` : started && c === "disconnected" ? "The computer is out of reach. This may still be running." : kindOf(row.runner) === "household" ? "This starts in a moment." : "This starts when the computer is back." }),
      }
    },

    /** One answer, without waiting. Everything it says is saved before it returns. */
    sync(runner: string, r: SyncRequest): SyncResponse {
      if (r.closing && r.reports.some((x) => x.state === "running")) throw new Refused("A runner that is closing can't have a command running")
      const before = db.prepare("SELECT record, changes, kind FROM runners WHERE id = ?").get(runner)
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
                  // Asked again, since what its person may do can have changed while it waited. One that may have been sent is left to the runner.
                  const c = JSON.parse(row.command) as Command, why = row.state === "queued" && !report ? refusal(server, row.person, c) : undefined
                  if (why) { settle(s, row.id, { kind: "refused", why }); break }
                  set(report ? "received" : "sent")
                  answer.run.push(before.kind === "household" ? { ...c, home: o.home?.() ?? [] } : c)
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
      // One that is closing leaves it there, if something came that it no longer takes.
      if (!r.closing && kindOf(runner) === "household") fs.rmSync(wanted, { force: true })
      return answer
    },

    /** After a start: something may have been left with the household's runner, which isn't running then. */
    lookAgain(): void {
      const own = db.prepare("SELECT id FROM runners WHERE kind = 'household' AND fingerprint IS NOT NULL").get()?.id as string | undefined
      if (own && server.runnerSpaces(own).some((space) => server.space(server.runnerAccess(own, space)).prepare("SELECT 1 FROM commands WHERE runner = ? AND state <> 'settled'").get(own))) want(own)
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

    removeRunner(runner: string): void {
      if (kindOf(runner) !== "remote") throw new Refused("Fenir's own computer can't be removed")
      for (const space of server.runnerSpaces(runner)) {
        const s = server.space(server.runnerAccess(runner, space))
        transaction(s, () => {
          for (const { id, state } of s.prepare("SELECT id, state FROM commands WHERE runner = ? AND state <> 'settled'").all(runner) as Row[])
            settle(s, id, state === "queued" ? { kind: "refused", why: "The computer was removed before this started" } : { kind: "unknown", why: "computer-removed" })
        })
      }
      db.prepare("UPDATE runners SET fingerprint = NULL WHERE id = ?").run(runner)
      wake(runner)
    },
  }
}
export type Commands = ReturnType<typeof openCommands>
