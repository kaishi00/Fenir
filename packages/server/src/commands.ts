// Sending commands to runners, and working out what became of them.
//
// A command is only ever sent from `sync`, while the server holds the runner's
// full list of commands it hasn't confirmed. A lost connection or a timer
// changes nothing, so neither can cause a second send.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fenirHere, hasPublicName, type Fenir } from "@fenir/home"
import { type Away, Told, type Bot, type Card, type Command, type Gap, type Outcome, type Output, type Report, type SyncRequest, type SyncResponse } from "@fenir/protocol"
import { whoseRights } from "./handing.ts"
import { refusal, type Where } from "./limits.ts"
import { portionOf } from "./portion.ts"
import { codeOf, type Long } from "./long/store.ts"
import { forgotIn } from "./memory/readable.ts"
import { householdSays, householdWanted } from "./pairing.ts"
import { fenirSays, showAgain } from "./chats.ts"
import { noMore, noteReminder } from "./notices/store.ts"
import { NotFound, transaction, type Access, type Db, type Server } from "./storage.ts"
import { mayUseWeb } from "./web/pages.ts"

export type State = "queued" | "sent" | "received" | "running" | "settled"
export type Seen = "same" | "replaced"
export type Decision = "send" | "wait" | "take" | "unknown"
export type Connection = "connected" | "disconnected" | "shut-down"
/** Of a command from a chat: `shown` in its `output`, still `coming`, `saved` for the tool `read`, or `lost`, which is for good. */
export type Whole = "shown" | "coming" | "saved" | "lost"
/** `code`: what the tool `read` knows the whole output by, once it is saved. */
/** `trip`: of a command for which files go to another computer and come back. It isn't over before they are here. `on`: that computer's name. */
export type View = { trip?: { state: "going" | "there" | "back" | "done"; note: string }; on?: string; id: string; state: State; outcome?: Outcome; output?: Output; whole?: Whole; code?: string; /** While it runs: since when. */ began?: number; connection: Connection; waiting?: string; stopping?: true }

/** What a chat's command says of its place in there. `id`: made by whoever asks, so that the same one never starts a second. `part`: the call in the answer `message` that it came from, if one asked for it. */
export type Asked = { id: string; message?: string; part?: number }

export class Refused extends Told {}
/** The disk is full. The same can work later. */
export class NoSpace extends Refused {}
/** One that ends by itself, and when. */
export class Later extends Refused {
  readonly until: number
  constructor(said: Told["said"], until: number) { super(said); this.until = until }
}
/** What is to be saved looks like a password or a key. Whoever asks can say that it is to be saved all the same. */
export class HasSecret extends Refused {}

const longestHoldMs = 25_000
/** One that runs for so long is told to its person, once. It goes on. */
const lateMs = 3600_000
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

type Row = { id: string; runner: string; person: string; command: string; state: State; stop: number; outcome: string | null; output: string | null; chat: string | null; message: string | null; forgot: number | null; held: number; whole: Whole | null; away: Away | null; began: number | null; late: number | null }

/** `hidden`: Fenir can't tell where its own computer is. `save`: keeps a long text for the tool `read`. `far`: why a command may not begin on another machine any more. `key`: what opens Fenir's administration to a command of the owner's, if anything does. `changed`: something is different about a command that a chat shows. */
export function openCommands(server: Server, o: { goneAfterMs?: number; now?: () => number; save?: Long["save"]; home?: () => string[]; fenir?: () => Fenir; hidden?: () => boolean; key?: (a: Access, c: Command, chat: string | null, message: string | null) => string | undefined; far?: (a: Access, c: Command, chat: string, message: string | null) => string | undefined; changed?: (space: string) => void; /** Something was noted for this person to be told. */ came?: (person: string) => void } = {}) {
  const { goneAfterMs = 60_000, now = Date.now, hidden = () => false } = o
  /** A waiting runner still has to be heard from in time. */
  const holdMs = Math.min(longestHoldMs, goneAfterMs / 2)
  const { db } = server
  const waiting = new Map<string, () => void>()
  const turns = new Map<string, { start: string; n: number }>()

  const wake = (runner: string) => waiting.get(runner)?.()
  const find = (space: Db, id: string) => space.prepare("SELECT * FROM commands WHERE id = ?").get(id) as Row | undefined
  const saving = new Map<string, Promise<void>>()
  /** How much of an output came at most in one try, and when something new came from a runner. */
  const got = new Map<string, number>(), heard = new Map<string, number>()
  /** What becomes of the whole of an output that came just now. */
  const wholeOf = (space: Db, row: Row, output?: Output): Whole | null =>
    row.chat === null || !output ? null : forgotIn(space, row.chat, row.message) !== row.forgot ? "lost" : Buffer.byteLength(output.head + output.tail) === output.bytes ? "shown" : "coming"
  const become = (space: Db, id: string, whole: Whole) => { if (space.prepare("UPDATE commands SET whole = ? WHERE id = ? AND whole = 'coming'").run(whole, id).changes) showAgain(space, id); got.delete(id) }
  /** By a command's ID: why its files take long. After a restart it is found out again. */
  const slow = new Map<string, string>()
  /** By a command's ID: who waits for it to change. */
  const watching = new Map<string, Set<() => void>>()
  /** After it is saved. What the chat shows was marked in the same transaction, see `settle`. */
  function changed(space: string, ids: string[]): void {
    if (!ids.length) return
    for (const id of ids) for (const f of [...watching.get(id) ?? []]) f()
    o.changed?.(space)
  }
  const settle = (space: Db, id: string, outcome: Outcome, output?: Output) => {
    space.prepare("UPDATE commands SET state = 'settled', outcome = ?, output = ?, command = iif(goes = 1, json_set(command, '$.command', NULL), command) WHERE id = ? AND state <> 'settled'")
      .run(JSON.stringify(outcome), output ? JSON.stringify(output) : null, id)
    noMore(space, id) // what was said about how long it takes
    showAgain(space, id)
  }
  /** Tells its person in its chat that it takes long. What runs for a schedule is told there. */
  function takesLong(space: Db, row: Row): boolean {
    const c = JSON.parse(row.command) as Command
    if (row.chat === null || row.late !== null || row.stop || row.began === null || now() - row.began < lateMs || c.job !== row.chat) return false
    space.prepare("UPDATE commands SET late = ? WHERE id = ?").run(now(), row.id)
    const { id } = fenirSays(space, row.chat, { kind: "going", command: row.id } satisfies Card, { now: now(), text: c.timeoutMs === undefined ? "A command has been running for an hour. It goes on until it ends, and you can stop it at any time." : "A command has been running for an hour. It goes on, and you can stop it at any time." })
    noteReminder(space, id, row.id, now())
    return true
  }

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
    if (!own) throw new Refused(role === "owner" ? withoutLocal : "On Fenir's own computer, only its owner can run commands until Fenir is installed there for the others too")
    return own.id as string
  }

  /** The household's runner only runs while someone needs it. The system starts it when this file is there (scripts/setup/server.sh). */
  const notFar = (space: string, row: Row, c: Command) => (c.machine && row.chat !== null ? o.far?.(server.access(row.person, space), c, row.chat, row.message) : undefined)
  const says = () => db.prepare("SELECT value FROM settings WHERE name = ?").get(householdSays)?.value as string | undefined
  const wanted = path.join(server.dir, householdWanted)
  const want = (runner: string) => { if (kindOf(runner) === "household") fs.writeFileSync(wanted, "") }

  return {
    connection,

    /** The runner that does this person's work. Starts nothing. */
    runnerOf(a: Access): string | undefined { try { return place(a) } catch (e) { if (e instanceof Refused) return undefined; throw e } },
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

    /** Why that runner isn't there yet, if it takes longer than a moment. */
    preparing: (runner: string): string | undefined => kindOf(runner) === "household" ? says() : undefined,
    /** Says why the household's commands wait, or with nothing that they don't. The chats that show one get it again. */
    sayWhy(what?: string): void {
      if (what === undefined) db.prepare("DELETE FROM settings WHERE name = ?").run(householdSays)
      else server.changeSetting(householdSays, what)
      const own = db.prepare("SELECT id FROM runners WHERE kind = 'household' AND fingerprint IS NOT NULL").get()?.id as string | undefined
      if (own) for (const space of server.runnerSpaces(own)) {
        const s = server.space(server.runnerAccess(own, space)), ids = s.prepare("SELECT id FROM commands WHERE runner = ? AND state <> 'settled'").all(own).map((r) => r.id as string)
        if (!ids.length) continue
        transaction(s, () => showAgain(s, ...ids))
        changed(space, ids)
      }
    },

    /** Without a runner, on the server's own computer. `chat`: the one that asked for it. It keeps the whole output, and the command goes with it. `start`: the state of the task's files that has to be there first (code/trips.ts). */
    queue(a: Access, runner: string | undefined, c: Omit<Command, "id" | "space">, chat?: string, asked?: Asked, start?: string): string {
      const s = server.space(a)
      if (asked && find(s, asked.id)) return asked.id // it was asked for before
      if (chat !== undefined && !s.prepare("SELECT 1 FROM chats WHERE id = ?").get(chat)) throw new NotFound()
      // Named, it is only the owner's to know about.
      if (runner === undefined ? isOff(runner = place(a)) : isOff(runner) && db.prepare("SELECT 1 FROM runners WHERE id = ? AND person = ?").get(runner, a.person)) throw new Refused(withoutLocal)
      server.runnerAccess(runner, a.space)
      const why = refusal(server, a.person, c, kindOf(runner) as Where, hidden())
      if (why) throw new Refused(why)
      const command: Command = { ...c, id: asked?.id ?? randomUUID(), space: a.space }
      want(runner) // first, so that a command isn't saved if this fails and the person tries again
      s.prepare("INSERT INTO commands (id, runner, person, created, command, chat, forgot, message, part) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(command.id, runner, a.person, now(), JSON.stringify(command), chat ?? null, chat === undefined ? null : forgotIn(s, chat, asked?.message ?? null), asked?.message ?? null, asked?.part ?? null)
      if (start !== undefined) {
        s.prepare("UPDATE commands SET held = 1 WHERE id = ?").run(command.id)
        s.prepare("INSERT INTO trips (command, chat, runner, start) VALUES (?, ?, ?, ?)").run(command.id, chat!, runner, start)
      }
      wake(runner)
      return command.id
    },

    /** `chat`: the one that it has to be of. */
    requestStop(a: Access, id: string, chat?: string): void {
      const s = server.space(a)
      const row = find(s, id)
      if (!row || (chat !== undefined && row.chat !== chat)) throw new NotFound()
      if (row.state === "settled") {
        // It is over, and nobody waits any more for what it changed on a computer that may be away.
        // Who brings it ends that, once it is known what came already.
        if (s.prepare("UPDATE trips SET stop = 1 WHERE command = ? AND state IN ('there', 'back')").run(id).changes) changed(a.space, [id])
        return
      }
      if (row.state === "queued") { transaction(s, () => { settle(s, id, { kind: "stopped", by: "person" }); s.prepare("UPDATE trips SET state = 'done' WHERE command = ?").run(id) }); return changed(a.space, [id]) }
      transaction(s, () => { s.prepare("UPDATE commands SET stop = 1 WHERE id = ?").run(id); if (row.away) showAgain(s, id) })
      if (row.away) changed(a.space, [id])
      want(row.runner)
      wake(row.runner)
    },
    /** The person no longer waits for a machine to say that it stopped this. Their computer goes on trying. */
    giveUp(a: Access, id: string, chat: string): void {
      const s = server.space(a), row = find(s, id)
      if (!row || row.chat !== chat) throw new NotFound()
      if (row.state === "settled") return
      if (!row.stop || !row.away) throw new Refused("Stop it first.")
      transaction(s, () => settle(s, id, { kind: "unknown", why: "stop-unconfirmed" }))
      changed(a.space, [id])
    },
    /** What may run on other machines was changed, so one that waits for its machine is looked at again. */
    lookAgainAt(a: Access): void { for (const r of server.space(a).prepare("SELECT DISTINCT runner FROM commands WHERE state <> 'settled'").all()) wake(r.runner as string) },

    /** A bot may do less now than when these were asked for, by it or for it. What its computer doesn't have yet doesn't start any more. */
    narrow(a: Access, bot: string, level: Exclude<Bot["commands"], "trusted">): void {
      const s = server.space(a), ids = s.prepare("SELECT c.id, c.chat, c.message FROM commands c JOIN chats h ON h.id = c.chat WHERE c.state = 'queued' AND (? = 'off' OR c.command ->> 'level' <> 'contained')").all(level).filter((r) => whoseRights(s, r.chat as string, "commands", undefined, r.message as string | null).includes(bot)).map((r) => r.id as string)
      transaction(s, () => { for (const id of ids) settle(s, id, { kind: "refused", why: "What its bot may do with commands was changed before this started" }) })
      changed(a.space, ids)
    },

    view(a: Access, id: string): View {
      const s = server.space(a), row = find(s, id)
      if (!row) throw new NotFound()
      const whole = row.whole === "saved" && !s.prepare("SELECT 1 FROM long WHERE id = ? AND whole = 1").get(id) ? "lost" : row.whole // it was forgotten since
      const c = connection(row.runner)
      const started = row.state !== "queued" && row.state !== "settled", away = row.state === "running" ? row.away : null, machine = away ? (JSON.parse(row.command) as Command).machine?.name : undefined
      const { kind, name } = db.prepare("SELECT kind, name FROM runners WHERE id = ?").get(row.runner) as { kind: string; name: string }, trip = s.prepare("SELECT state, note FROM trips WHERE command = ?").get(id) as View["trip"]
      return {
        id, state: row.state, connection: c, ...(kind === "remote" ? { on: name } : {}), ...(trip ? { trip } : {}),
        ...(row.outcome ? { outcome: JSON.parse(row.outcome) } : {}),
        ...(row.output ? { output: JSON.parse(row.output) } : {}),
        ...(whole ? { whole } : {}), ...(row.state === "running" && row.began !== null ? { began: row.began } : {}), ...(row.chat === null ? {} : { code: codeOf(id) }),
        ...(away && row.stop ? { stopping: true as const } : {}),
        ...(machine !== undefined && c === "connected" ? { waiting: away === "left" ? `${machine} couldn't end it yet. Fenir goes on trying.` : `${machine} is out of reach. ${row.stop ? "It is stopped there as soon as it is back." : away === "before" ? "It begins there as soon as it is back." : "It goes on there, and Fenir gets the result when it is back."}` } : slow.has(id) && (row.state === "settled" || c === "connected") ? { waiting: slow.get(id)! } : row.state === "settled" || c === "connected" ? {}
          : { waiting: isOff(row.runner) ? `${withoutLocal}.` : started && c === "disconnected" ? `${kind === "remote" ? name : "The computer"} is out of reach. This may still be running.` : kind === "household" ? says() ?? "This starts in a moment." : `${kind === "remote" ? name : "The computer"} is asleep or away. This starts when it is back.` }),
      }
    },

    /** What each person but the owner may take of Fenir's own computer. */
    portion: () => portionOf(server),
    /** Its files are there, so it may be sent. `note`: what the bot hears of that. */
    release(a: Access, id: string, note: string): void {
      const s = server.space(a)
      transaction(s, () => { if (s.prepare("UPDATE trips SET state = 'there', note = trim(note || char(10) || ?, char(10)) WHERE command = ? AND state = 'going'").run(note, id).changes) s.prepare("UPDATE commands SET held = 0 WHERE id = ?").run(id) })
      changed(a.space, [id])
      wake(find(s, id)!.runner)
    },
    /** One that was never sent can't be. */
    refuse(a: Access, id: string, why: string, also?: () => void): void {
      const s = server.space(a)
      transaction(s, () => { if (find(s, id)?.state === "queued") settle(s, id, { kind: "refused", why }); also?.() })
      changed(a.space, [id])
    },
    /** Says why its files take long, or without `why` that they don't any more. */
    slowed(a: Access, id: string, why?: string): void {
      if (slow.get(id) === why) return
      if (why === undefined) slow.delete(id); else slow.set(id, why)
      if (find(server.space(a), id)) this.tell(a, id)
    },
    /** Whoever waits for it looks again. */
    tell(a: Access, id: string): void { transaction(server.space(a), () => showAgain(server.space(a), id)); changed(a.space, [id]) },
    /** Why this may not run there for this person, before anyone is asked about it. `where` it would run. */
    refuses: (a: Access, c: Pick<Command, "level" | "hosts" | "timeoutMs" | "machine">, where: Where = "household"): string | undefined => refusal(server, a.person, c, where, hidden()),
    /** These were deleted, so whoever waits for one is told at once. */
    gone(ids: string[]): void { for (const id of ids) for (const f of [...watching.get(id) ?? []]) f() },
    /** Its state, as soon as `enough` says so, but no later than after `ms`, or once one of `ends` says that nobody waits any more. It asks no model and nobody's computer. */
    async wait(a: Access, id: string, enough: (v: View) => boolean, ms: number, ends: AbortSignal[]): Promise<View> {
      const over = AbortSignal.any([...ends, AbortSignal.timeout(Math.max(0, Math.round(ms)))])
      for (;;) {
        const news = Promise.withResolvers<void>(), all = watching.get(id) ?? new Set(), done = () => news.resolve()
        const v = this.view(a, id)
        if (over.aborted || enough(v)) return v
        watching.set(id, all.add(done))
        over.addEventListener("abort", done, { once: true })
        try { await news.promise } finally {
          over.removeEventListener("abort", done)
          all.delete(done)
          if (!all.size) watching.delete(id)
        }
      }
    },
    /** Those that a chat asked for and that haven't ended, the last one first. What a schedule of its bot runs isn't its own. */
    open: (a: Access, chat: string): string[] => server.space(a).prepare("SELECT id FROM commands WHERE chat = ?1 AND command ->> 'job' = ?1 AND (state <> 'settled' OR id IN (SELECT command FROM trips WHERE state <> 'done')) ORDER BY created DESC, rowid DESC").all({ 1: chat }).map((r) => r.id as string),

    /** One answer, without waiting. Everything it says is saved before it returns. */
    sync(runner: string, r: SyncRequest): SyncResponse {
      if (r.closing && r.reports.some((x) => x.state === "running")) throw new Refused("A runner that is closing can't have a command running")
      const before = db.prepare("SELECT record, changes, kind FROM runners WHERE id = ?").get(runner)
      if (!before) throw new NotFound()
      const record: Seen = before.record === null || (before.record === r.record.id && r.record.changes >= Number(before.changes)) ? "same" : "replaced"
      const answer: SyncResponse = { run: [], stop: [], settled: [], send: [], notFound: [] }
      const reports = new Map(r.reports.map((x) => [x.id, x])), other = new Map<string, string[]>(), tell = new Set<string>()

      for (const space of server.runnerSpaces(runner)) {
        const s = server.space(server.runnerAccess(runner, space)), news: string[] = []
        other.set(space, news)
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
            const set = (state: State) => { if (state !== row.state) { s.prepare("UPDATE commands SET state = ? WHERE id = ?").run(state, row.id); if (state === "running") { showAgain(s, row.id); news.push(row.id) } } }, end = (...x: Parameters<typeof settle>) => { settle(...x); news.push(row.id) }
            switch (decide(row.state, record, report?.state)) {
              case "send":
                if (row.held && !row.stop) break // its files aren't there yet
                if (row.stop && !report) end(s, row.id, { kind: "stopped", by: "person" }) // it never got there
                else if (row.stop) answer.stop.push(row.id)
                else if (!r.closing) {
                  // Asked again, since what its person may do can have changed while it waited. One that may have been sent is left to the runner.
                  const c = JSON.parse(row.command) as Command, waits = row.state === "queued" && !report, shared = before.kind === "household"
                  const why = !waits ? undefined : c.web && row.chat !== null && !mayUseWeb(s, row.chat, row.message) ? "The person turned the web off for this bot meanwhile" : refusal(server, row.person, c, before.kind as Where, hidden()) ?? notFar(space, row, c)
                  if (why) { end(s, row.id, { kind: "refused", why }); break }
                  set(report ? "received" : "sent")
                  const key = before.kind === "local" ? o.key?.(server.access(row.person, space), c, row.chat, row.message) : undefined
                  // What is in the home is the owner's to know, so it goes to Fenir's own computer and to theirs.
                  const owns = db.prepare("SELECT role FROM people WHERE id = ?").get(row.person)?.role === "owner", told = shared || (c.web && owns)
                  const sent = told ? { ...c, home: o.home?.() ?? [], ...(shared ? { portion: this.portion() } : {}) }
                    // Apart from the sites, so that a runner which doesn't know how Fenir stays closed opens nothing in the home. One that is sent again may open less by now.
                    : before.kind === "remote" && !owns ? { ...c, hosts: c.hosts.filter(hasPublicName), near: { hosts: hidden() ? [] : c.hosts.filter((h) => !hasPublicName(h)), fenir: (o.fenir ?? (() => fenirHere(0, [])))() } } : c
                  answer.run.push(key === undefined ? sent : { ...sent, key })
                } else if (report) set("received")
                break
              case "take":
                if (report!.state === "running") {
                  if (row.state !== "running") set("running")
                  if (report!.away !== "ready" && (report!.away ?? null) !== row.away) { s.prepare("UPDATE commands SET away = ? WHERE id = ?").run(report!.away ?? null, row.id); showAgain(s, row.id); news.push(row.id) }
                  const began = report!.away === "before" || report!.away === "ready" ? null : row.began ?? now() // on another machine, only once it was sent there
                  if (began !== row.began) { s.prepare("UPDATE commands SET began = ? WHERE id = ?").run(began, row.id); row.began = began; showAgain(s, row.id); news.push(row.id) }
                  // Nothing was sent yet, so what was changed meanwhile counts.
                  if ((report!.away === "before" || report!.away === "ready") && !row.stop && notFar(space, row, JSON.parse(row.command) as Command)) { s.prepare("UPDATE commands SET stop = 1 WHERE id = ?").run(row.id); row.stop = 1 }
                  if (row.stop && !report!.stopping) answer.stop.push(row.id)
                  if (!row.stop && report!.away === "ready" && report!.ask) (answer.go ??= []).push(report!.ask)
                  if (report!.away === undefined && takesLong(s, row)) { news.push(row.id); tell.add(row.person) }
                } else {
                  const whole = wholeOf(s, row, report!.output)
                  end(s, row.id, report!.outcome!, whole === "lost" ? undefined : report!.output) // what was forgotten meanwhile could be in it
                  s.prepare("UPDATE commands SET whole = ? WHERE id = ?").run(whole, row.id)
                  answer.settled.push(row.id)
                  if (whole === "coming") answer.send.push(row.id)
                }
                break
              case "unknown":
                end(s, row.id, { kind: "unknown", why: "record-lost" })
                if (report && !report.stopping) (report.state === "settled" ? answer.settled : answer.stop).push(row.id)
                break
              case "wait":
                if (report && !report.stopping) (report.state === "settled" ? answer.settled : answer.stop).push(row.id)
                if (report?.state === "settled" && row.whole === "coming") answer.send.push(row.id)
            }
          }
          // The old record is gone, and with it what it still had.
          if (record === "replaced") s.prepare("UPDATE commands SET whole = 'lost' WHERE runner = ? AND whole = 'coming' AND id NOT IN (SELECT value FROM json_each(?))").run(runner, JSON.stringify(answer.send))
        })
      }
      for (const x of reports.values()) if (!x.stopping) answer.notFound.push(x.id) // that one is being stopped already
      // Saved last: after a crash halfway, the same comparison is made again.
      db.prepare("UPDATE runners SET record = ?, changes = ?, seen = ?, closed = ? WHERE id = ?")
        .run(r.record.id, r.record.changes, now(), r.closing ? 1 : 0, runner)
      // One that is closing leaves it there, if something came that it no longer takes.
      if (!r.closing && kindOf(runner) === "household") fs.rmSync(wanted, { force: true })
      for (const [space, ids] of other) changed(space, ids)
      for (const person of tell) o.came?.(person)
      return answer
    },

    /** Hears how much of an output is here. A try that only brings what one before it had brought is nothing new. */
    arrives(runner: string, space: string, id: string): (size: number) => void {
      const row = find(server.space(server.runnerAccess(runner, space)), id)
      if (row?.runner !== runner || row.whole !== "coming") return () => {}
      return (size) => { if (size > (got.get(id) ?? 0)) { got.set(id, size); heard.set(runner, Date.now()) } }
    },
    /** When something new of an output last came from the computer of this command. It sends one after the other, so another's counts too. */
    heardAt(a: Access, id: string): number { const row = find(server.space(a), id); return (row && heard.get(row.runner)) ?? 0 },

    /** The whole output of a command, from the runner that ran it. Sent again, it changes nothing. `gap`: what of it is missing. */
    async keep(runner: string, space: string, id: string, text: string, gap?: Gap): Promise<void> {
      const s = server.space(server.runnerAccess(runner, space)), row = find(s, id)
      if (row?.runner !== runner || row.state !== "settled") throw new NotFound()
      if (row.whole !== "coming") return
      const save = async () => {
        const { chat, person, command, forgot } = row, bot = s.prepare("SELECT bot FROM chats WHERE id = ?").get(chat)!.bot as string
        if (s.prepare("SELECT 1 FROM long WHERE id = ? AND whole = 1").get(id)) return become(s, id, "saved") // the server stopped just before it said so
        if (forgotIn(s, chat!, row.message) !== forgot) return become(s, id, "lost") // what was forgotten could be in it
        try { await o.save!(server.access(person, space), { kind: "output", id, bot, chat: chat!, name: (JSON.parse(command) as Command).command, texts: [{ text }], ...(gap ? { gap } : {}) }) } catch (e) {
          if (e instanceof Refused) return become(s, id, "lost")
          throw e
        }
        become(s, id, "saved")
      }
      let one = saving.get(id)
      if (!one) saving.set(id, one = save().then(() => {}).finally(() => saving.delete(id)))
      await one
      changed(space, [id])
    },

    /** After a start: something may have been left with the household's runner, which isn't running then. */
    lookAgain(): void {
      const own = db.prepare("SELECT id FROM runners WHERE kind = 'household' AND fingerprint IS NOT NULL").get()?.id as string | undefined
      if (own && server.runnerSpaces(own).some((space) => server.space(server.runnerAccess(own, space)).prepare("SELECT 1 FROM commands WHERE runner = ? AND (state <> 'settled' OR whole = 'coming')").get(own))) want(own)
    },

    /** `sync`, held until there is something to say. A newer request from the same runner ends it. */
    async syncHeld(runner: string, r: SyncRequest, o: { gone: AbortSignal; allowed: () => boolean }): Promise<SyncResponse> {
      const last = turns.get(runner)
      if (last?.start === r.turn.start && last.n >= r.turn.n) throw new Refused("A later request from this runner already came")
      turns.set(runner, r.turn)
      wake(runner)
      for (const end = performance.now() + holdMs; ;) {
        const answer = this.sync(runner, r)
        const left = end - performance.now()
        if (r.closing || left <= 0 || Object.values(answer).some((x) => x !== undefined && x.length > 0)) return answer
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
        const s = server.space(server.runnerAccess(runner, space)), news: string[] = []
        transaction(s, () => {
          for (const { id, state } of s.prepare("SELECT id, state FROM commands WHERE runner = ? AND state <> 'settled'").all(runner) as Row[]) {
            news.push(id)
            settle(s, id, state === "queued" ? { kind: "refused", why: "The computer was removed before this started" } : { kind: "unknown", why: "computer-removed" })
          }
          s.prepare("UPDATE commands SET whole = 'lost' WHERE runner = ? AND whole = 'coming'").run(runner)
        })
        changed(space, news)
      }
      db.prepare("UPDATE runners SET fingerprint = NULL WHERE id = ?").run(runner)
      wake(runner)
    },
  }
}
export type Commands = ReturnType<typeof openCommands>
