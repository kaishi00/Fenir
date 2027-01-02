// Reminders: what is saved of them, and the clock that lets them come. No model has a part in that. Each time that one comes is
// saved in the same transaction as its message and the notice of it, so after a stop at any moment it is there once or not yet.
// A change, a pause or a cancel sets the next time anew in one step, so nothing is left that could still come as it was before.
import { createHash } from "node:crypto"
import { longestJob, type Card, type Check, type Coming, type Did, type InInbox, type Choice, type Job, type Planned, type Run, type Schedule, type Zones } from "@fenir/protocol"
import { findBot } from "../bots.ts"
import { span } from "../days.ts"
import { fenirSays, isUnread, nextN, nextTime, readTo, showAgain, touch, type Chats } from "../chats.ts"
import type { Agreed, Checked, Checks } from "../checks.ts"
import { Refused } from "../commands.ts"
import { gives, handFiles } from "../handing.ts"
import { madeIn } from "../kept/rows.ts"
import { wentBack } from "../newer/copies.ts"
import { noMore, note, noteReminder } from "../notices/store.ts"
import { fingerprint, NotFound, transaction, type Access, type Db, type Server } from "../storage.ts"
import type { Outcome, Tasks } from "../tasks.ts"
import { isMarked } from "../outside.ts"
import { usedIn } from "../tokens.ts"
import { followsUp, mayUse } from "../follows/is.ts"
import { downFrom, grantsOf, slower } from "./follow.ts"
import { clockIn, dateIn, lastBy, momentInWords, nextAfter } from "./times.ts"

/** So many of one person's can be on, so that a bot that goes wrong can't set them without an end. */
const longest = 500
/** So many letters of what a check printed are in its message. */
const longestFound = 8000
/** Why a check says nothing about what it looked at. */
function whyNot(end: Checked, { minutes }: Check): string | undefined {
  switch (end.kind) {
    case "ended": return undefined
    case "person": case "refused": return `It couldn't run. ${end.why.replace(/\.?$/, ".")}`
    case "stopped": return end.by === "timeout" ? (minutes === null ? "It took longer than Fenir's owner lets a command run, so it was stopped." : `It wasn't done after ${minutes === 1 ? "a minute" : `${minutes} minutes`}, so it was stopped, as it is set.`) : end.by === "disk" ? "It wrote too much, so it was stopped." : "It was stopped before it was done."
    case "unknown": return "Nobody knows how it ended, since the computer that ran it stopped in the middle. It wasn't run again by itself."
  }
}
/** One is worth a word to the person when it takes three times as long as the longest of the last ten, or an hour if there was none. It goes on all the same. */
const hourMs = 3600_000, leastLateMs = 600_000
const cut = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most - 1)}…` : text)
/** One that comes later than that was missed. */
export const lateMs = 120_000
/** It looks at the time at least so often, since a computer can sleep and its clock be set. */
const everyMs = 30_000

type Row = Omit<Planned, "repeat" | "job"> & { job: string | null; id: string; bot: string; chat: string | null; repeat: string | null; state: Schedule["state"]; version: number; next: number | null; again: number | null; last: string | null; was: string | null; wants: string | null; outside: number; created: number; parent: string | null; agreed: string | null; ended: number; yes: Agreed | null; follow: string | null }
/** `by`: the one that it was canceled with, which brings it back too. */
type Was = Planned & { yes?: Agreed | null; state: Schedule["state"]; again: number | null; last: string | null; ended?: number; by?: string }
type Wants = { what: "change" | "cancel" | "pause" | "resume"; set?: Planned }
export type Change = Partial<Planned>
/** Who does it. `onResult`: a bot, for what came of a scheduled task. `wake`: a bot, while it looks by itself at what is due. `version`: what it was when they looked at it. */
type By = { bot?: boolean; onResult?: boolean; wake?: string | undefined; version?: number | undefined }

export const ownZone = (db: Db): string | null => db.prepare("SELECT own FROM clock").get()!.own as string | null
export const hereZone = (db: Db): string | null => db.prepare("SELECT here FROM clock").get()!.here as string | null
const valuesOf = (r: Row): Planned => ({ words: r.words, at: r.at, zone: r.zone, repeat: r.repeat === null ? null : JSON.parse(r.repeat), missed: r.missed, job: r.job === null ? null : JSON.parse(r.job) })
/** So many runs in a row that fail pause what they are of, as the person wants it. null: none do. */
const mostFails = (db: Db): number | null => (db.prepare("SELECT fails FROM clock").get()!.fails as number) || null
/** A run's ID is made of its person, schedule and time, so the same one can't begin twice, and no two people's are the same though their apps chose the same ID. */
function runId(person: string, schedule: string, due: number): string {
  const h = createHash("sha256").update(`${person} ${schedule} ${due}`).digest("hex")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
const comingCells = "due, state, more, done, task, reaches, inbox, delivered, acted, how, old, tried, checking, at, began, took, away, late, busy"
type ComingRow = Omit<Coming, "run" | "busy"> & { task: string | null; reaches: Run["to"] | null; inbox: number; delivered: number | null; acted: string | null; how: Run["how"]; old: number; tried: number; checking: number; at: number; began: number | null; took: number | null; away: string | null; late: number | null; busy: number }
const comingOf = (db: Db, { due, state, more, done, task, reaches, inbox, delivered, acted, how, old, tried, checking, at, began, took, away, late, busy }: ComingRow): Coming => ({ due, state, more, busy: busy > 0, ...(busy === 2 ? { waits: true } : {}), done, run: reaches === null ? null : { task, to: reaches, inbox: inbox === 1, delivered, acted, how, used: task === null ? 0 : usedIn(db, task, delivered), old: old === 1, tried: tried === 1, checking: checking ? { away, late, stopping: checking === 2 } : null, asked: at, began, took } })
/** By which one's clock goes now. */
const zoneOf = (db: Db, r: { zone: string | null }): string => r.zone ?? ownZone(db) ?? "UTC"
/** Each time that the person had something forgotten which this says. */
const forgetsOf = (db: Db, id: string): string[] => db.prepare("SELECT f.id FROM schedule_forgets s JOIN forgets f ON f.id = s.forget WHERE s.schedule = ? AND f.undone = 0").all(id).map((f) => f.id as string)
export const isHidden = (db: Db, id: string): boolean => forgetsOf(db, id).length > 0
function wordsOf(text: string, job: Job | null): string {
  if (job) {
    const goal = text.trim(), command = job.check?.command
    if (command !== undefined && (!command.trim() || command.length > longestJob)) throw new Refused(`Say which command to run, in at most ${longestJob} characters.`)
    if ((!goal && command === undefined) || !job.title.trim()) throw new Refused("Say what the task is called and what it is to do.")
    if (goal.length > longestJob || (job.act?.length ?? 0) > longest) throw new Refused(`What a scheduled task is to do has at most ${longestJob} characters, and what its bot does with the result ${longest}.`)
    return goal
  }
  const words = text.replace(/\s+/g, " ").trim()
  if (!words) throw new Refused("Say what the reminder is about.")
  if (words.length > longest) throw new Refused(`A reminder has at most ${longest} characters.`)
  return words
}

/** What a look set or changed is as it was before, unless the person did something with it since. In the caller's transaction. */
export function takeBack(db: Db, wake: string, wants = false): void {
  for (const { schedule, before } of db.prepare("SELECT w.schedule, w.before FROM wake_set w JOIN schedules s ON s.id = w.schedule AND s.version = w.version WHERE w.wake = ?1 AND (?2 = 0 OR (w.before IS NOT NULL AND s.wants IS NOT NULL) OR s.state = 'proposed')").all({ 1: wake, 2: Number(wants) }) as { schedule: string; before: string | null }[]) {
    if (before === null) {
      db.prepare("UPDATE helps SET follow = '' WHERE task IN (SELECT task FROM comings WHERE schedule = ?)").run(schedule) // then a run that has begun ends too
      db.prepare("DELETE FROM schedules WHERE id = ?").run(schedule)
      continue
    }
    const { id: _, version: __, ...was } = JSON.parse(before) as Row, names = Object.keys(was)
    db.prepare(`UPDATE schedules SET ${names.map((n) => `${n} = ?`).join(", ")}, version = version + 1 WHERE id = ?`).run(...Object.values(was) as (string | number | null)[], schedule)
    showAgain(db, schedule)
  }
}

/** `tell`: says to a person's apps that something changed. `came`: something came, and their devices can be told. */
export function openSchedules(server: Server, chats: Chats, tasks: Pick<Tasks, "startIn" | "modelFor" | "hold" | "ends" | "stop" | "next" | "delivers">, checks: Checks, o: { tell?: (person: string) => void; came?: (person: string) => void; now?: () => number; clockEveryMs?: number; /** What else is due by the same clock. `next`: when the first of it is, or null. `then`: called once `next` can be asked again. */ also?: { next(a: Access): number | null; look(a: Access, then: () => void): void } } = {}) {
  const { now = Date.now, clockEveryMs = everyMs } = o
  const rowOf = (db: Db, id: string): Row => { const r = db.prepare("SELECT * FROM schedules WHERE id = ?").get(id) as Row | undefined; if (!r) throw new NotFound(); return r }
  const botChat = (db: Db, bot: string): string => db.prepare("SELECT id FROM chats WHERE bot = ? AND kind = 'bot-chat'").get(bot)!.id as string
  const chatOf = (db: Db, r: Row): string => r.chat ?? botChat(db, r.bot)

  /** With which model a run goes that has none of its own: that of its bot's tasks, its bot's, or else that of the chat where it was asked for. */
  const usual = (a: Access, bot: string, chat: string | null | undefined): Choice | null => tasks.modelFor(a, bot) ?? chats.modelOf(a, botChat(chats.open(a), bot)) ?? (chat ? chats.modelOf(a, chat) : null)
  /** The model of the chat in which a bot sets one, which stays with it. Null where the person chose one for the bot's tasks, which it follows. */
  const setsWith = (a: Access, bot: string, chat: string): Choice | null => (tasks.modelFor(a, bot) ? null : chats.modelOf(a, chat))

  function shown(db: Db, r: Row): Schedule {
    const last = db.prepare(`SELECT ${comingCells} FROM comings WHERE schedule = ? ORDER BY due DESC LIMIT 1`).get(r.id) as ComingRow | undefined, open = atWork(db, r.id), wants = r.wants === null ? null : JSON.parse(r.wants) as Wants
    const next = r.next === null ? r.again : r.again === null ? r.next : Math.min(r.next, r.again)
    return { ...valuesOf(r), id: r.id, bot: r.bot, chat: chatOf(db, r), zone: zoneOf(db, r), own: r.zone === null, state: r.state, version: r.version, next, undo: r.was !== null, wants: wants && { what: wants.what, ...(wants.set ? { set: wants.set } : {}) }, last: last ? comingOf(db, last) : null, now: open === undefined ? null : comingOf(db, db.prepare(`SELECT ${comingCells} FROM comings WHERE schedule = ? AND due = ?`).get(r.id, open) as unknown as ComingRow) }
  }
  chats.showsDid("schedule", (a, id): Did | undefined => { const db = chats.open(a), r = db.prepare("SELECT * FROM schedules WHERE id = ?").get(id) as Row | undefined; return r && { kind: "schedule", schedule: shown(db, r) } })
  chats.showsCard("reminder", (a, card) => {
    const c = card.schedule === null ? undefined : chats.open(a).prepare("SELECT done FROM comings WHERE schedule = ? AND due = ?").get(card.schedule, card.due)
    return { card: { ...card, ...(c ? { done: c.done as number | null } : { schedule: null }) } }
  })

  const tidy = (job: Job | null): Job | null => { if (!job) return job; const { by, also, ...rest } = job, act = job.act?.trim() || null, more = act ? [...new Set(also)].filter((r) => r !== job.repository) : []; return { ...rest, title: job.title.trim(), act, ...(more.length ? { also: more } : {}), ...(by && act ? { by } : {}) } }
  /** Another bot that acts on the result is this person's, and its own bot isn't another one. */
  const byWhom = (db: Db, bot: string, job: Job | null | undefined): void => { if (!job?.by) return; if (job.by === bot) delete job.by; else findBot(db, job.by) }
  /** Why a bot can't work in this repository, if so. */
  const noCode = (a: Access, bot: string, repository: string): string | undefined => (!chats.open(a).prepare("SELECT 1 FROM repositories WHERE id = ?").get(repository) ? "The repository that this is for was removed from Fenir." : !chats.hasBot(a, bot) ? "The bot that this was set up by is deleted, and it may do only what that one may." : checks.can(a, bot) ? undefined : "This bot can't work in repositories, since it may not run commands.")
  /** Whether its bot can have it now. */
  function mayCheck(a: Access, bot: string, job: Job | null): void {
    const none = job?.repository && noCode(a, bot, job.repository)
    if (none) throw new Refused(none)
    if (!job?.check) return
    if (!checks.can(a, bot)) throw new Refused("This bot can't run commands. Its settings say whether it may.")
    const never = checks.refuses(a, bot, job.check)
    if (never) throw new Refused(`${never}.`)
  }
  /** What a person or a bot sets, checked, with the moment it comes. */
  function check(db: Db, p: Planned, last: string | null = null): { values: Planned; next: number } {
    const words = wordsOf(p.words, p.job), { zone, at, repeat, missed, job } = p
    if (zone === null && ownZone(db) === null) throw new Refused("It isn't known in which time zone the person is. Name one, such as Europe/Lisbon.")
    const by = zoneOf(db, p)
    try { new Intl.DateTimeFormat("en", { timeZone: by }) } catch { throw new Refused("There is no such time zone. Name one like Europe/Lisbon.") }
    const next = nextAfter({ at, zone: by, repeat }, now(), last)
    if (next === undefined) throw new Refused(`That time has passed. It is ${momentInWords(now(), by)} now.`)
    return { values: { words, at, zone: repeat && repeat.unit !== "minute" ? zone : by, repeat, missed, job: tidy(job) }, next } // what happens once keeps its moment, wherever the person is by then, and what is counted in minutes its distance
  }
  /** In the caller's transaction. What was still to come of it is only what `at` says from here on, and a notice that nobody got yet goes. */
  function put(db: Db, id: string, v: Planned, state: Schedule["state"], at: { next: number | null; last: string | null; again?: number | null }, was: Was | null, yes: Agreed | null): void {
    const r = rowOf(db, id), timing = (x: Pick<Planned, "at" | "zone" | "repeat" | "missed">) => JSON.stringify([x.at, x.zone, x.repeat, x.missed])
    db.prepare("UPDATE schedules SET yes = ?, words = ?, at = ?, zone = ?, repeat = ?, missed = ?, job = ?, state = ?, version = version + 1, next = ?, again = ?, last = ?, was = ?, wants = NULL, fails = 0 WHERE id = ?")
      .run(yes, v.words, v.at, v.zone, v.repeat && JSON.stringify(v.repeat), v.missed, v.job && JSON.stringify(v.job), state, at.next, at.again ?? null, at.last, was && JSON.stringify(was), id)
    db.prepare("UPDATE comings SET act = NULL, old = 1 WHERE schedule = ? AND reaches IS NOT NULL AND delivered IS NULL").run(id) // a run that is under way ends as it was set, and nothing follows from it
    if (r.state !== state || timing(valuesOf(r)) !== timing(v)) nextOut(db, id) // other words alone leave out nothing
    noMore(db, id)
    showAgain(db, id)
  }
  function saved(a: Access): void { chats.saved(a.space); o.tell?.(a.person); wind(a) }
  const wasOf = (r: Row, byBot: boolean): Was | null => (byBot ? { ...valuesOf(r), state: r.state, again: r.again, last: r.last, ended: r.ended, yes: r.yes } : null)
  /** Another command takes back what the person agreed to, unless they saw it. */
  const stays = (r: Row | undefined, v: Planned): Agreed | null => (r && JSON.stringify(valuesOf(r).job?.check) === JSON.stringify(v.job?.check) ? r.yes : null)

  /** What a change makes of it. Other words alone move nothing. */
  function changed(db: Db, r: Row, c: Change): { values: Planned; state: Schedule["state"]; next: number | null; last: string | null; again: number | null } {
    const before = valuesOf(r), v = { ...before, ...c }
    if ((v.job === null) !== (before.job === null)) throw new Refused("A reminder can't become a scheduled task, or the other way round. Set another one.")
    if (r.state === "canceled" || r.state === "declined") throw new Refused("This reminder was canceled.")
    if (v.at === before.at && v.zone === before.zone && JSON.stringify(v.repeat) === JSON.stringify(before.repeat)) return { values: { ...before, words: wordsOf(v.words, v.job), missed: v.missed, job: tidy(v.job) }, state: r.state, next: r.next, last: r.last, again: r.again }
    // One that comes at another time now can come again on a day on which it came already.
    const { values, next } = check(db, v), state = r.state === "over" ? "on" : r.state
    return { values, state, next: state === "on" ? next : null, last: null, again: null }
  }
  /** One that the person changes stands on its own from then on, so what they allowed at what it came from goes along, except what they just took away here. */
  const withGrants = (db: Db, r: Row, to: Job | null | undefined): Job | null => { const had = valuesOf(r).job, job = to === undefined ? had : to; return job && { ...job, also: [...(job.also ?? []), ...grantsOf(db, r.id).filter((x) => !had?.also?.includes(x))] } }
  /** `seen`: the person had the command before their eyes, and this is how far their yes goes. `onResult`: a bot did it for what came of it, so what the person agreed to stays what it was. */
  function change(db: Db, r: Row, c: Change, byBot: boolean, seen?: Agreed | null, onResult = false): void { const { values, state, ...at } = changed(db, r, byBot || r.parent === null ? c : { ...c, job: withGrants(db, r, c.job) }); put(db, r.id, values, state, at, wasOf(r, byBot), seen === undefined ? stays(r, values) : seen); if (!byBot) db.prepare("UPDATE schedules SET parent = NULL, follow = NULL WHERE id = ?").run(r.id); db.prepare("UPDATE schedules SET agreed = ? WHERE id = ?").run(onResult ? r.agreed ?? JSON.stringify(valuesOf(r)) : null, r.id) }
  /** Canceled for itself, or with one that was, so the one that it was canceled with before doesn't bring it back. */
  const alone = (db: Db, id: string) => db.prepare("UPDATE schedules SET was = json_remove(was, '$.by') WHERE id = ?").run(id)
  function turn(db: Db, r: Row, what: "cancel" | "pause" | "resume", byBot: boolean, onResult = false): void {
    if (!onResult) db.prepare("UPDATE schedules SET ended = ? WHERE id = ?").run(Number(what !== "resume"), r.id) // what a result leads to never undoes what the person ended
    if (what === "cancel") { if (r.state !== "canceled") put(db, r.id, valuesOf(r), "canceled", { next: null, last: r.last }, wasOf(r, byBot), r.yes); else if (!onResult) alone(db, r.id); return }
    if (r.state !== "on" && r.state !== "paused") throw new Refused("This reminder doesn't come any more.")
    if ((what === "pause") === (r.state === "paused") && (what === "resume" || r.again === null)) return
    put(db, r.id, valuesOf(r), what === "pause" ? "paused" : "on", { next: what === "pause" ? null : check(db, valuesOf(r), r.last).next, last: r.last, again: what === "pause" ? null : r.again }, wasOf(r, byBot), r.yes)
  }
  /** Takes back what a bot did with it last. */
  function back(db: Db, r: Row): void {
    if (r.was === null) throw new Refused("There is nothing to take back.")
    const { state, again: put_off, last: before, ended = 0, by: _, yes = null, ...v } = JSON.parse(r.was) as Was, last = before !== null && (r.last === null || before > r.last) ? before : r.last // it doesn't come twice on a day
    const next = state === "on" ? nextAfter({ at: v.at, zone: zoneOf(db, v), repeat: v.repeat }, now(), last) ?? null : null, again = put_off !== null && put_off > now() ? put_off : null
    if (state === "on" && next === null && again === null) throw new Refused(`That time has passed. It is ${momentInWords(now(), zoneOf(db, v))} now.`)
    put(db, r.id, v, state, { next, last, again }, null, yes)
    db.prepare("UPDATE schedules SET ended = ? WHERE id = ?").run(ended, r.id)
  }
  function sameVersion(r: Row, version: number | undefined): void { if (version !== undefined && version !== r.version) throw new Refused("This reminder was changed in the meantime. Look at it again.") }
  /** What a bot did with one while it looked at what is due, so that it can be taken back with the rest of that look, see `takeBack`. */
  const didIn = (db: Db, wake: string, before: Row | undefined, id = before!.id): void => {
    if (db.prepare("SELECT state FROM wakes WHERE chat = ?").get(wake)?.state !== "open") throw new Refused("This is over.")
    db.prepare("INSERT INTO wake_set (wake, schedule, before, version) SELECT ?1, id, ?2, version FROM schedules WHERE id = ?3 ON CONFLICT DO UPDATE SET version = excluded.version").run({ 1: wake, 2: before ? JSON.stringify(before) : null, 3: id })
  }
  /** Saves something about one, and gives it as it is then. `version`: what it was when the person looked at it. */
  function edit(a: Access, id: string, f: (db: Db, r: Row) => void, version?: number, wake?: string): Schedule {
    const db = chats.open(a)
    transaction(db, () => {
      const r = rowOf(db, id)
      sameVersion(r, version)
      f(db, r)
      if (wake) didIn(db, wake, r)
    })
    saved(a)
    return shown(db, rowOf(db, id))
  }

  /** Nobody wants what a canceled one is still at. */
  function stopRun(a: Access, id: string): void {
    for (const { task } of chats.open(a).prepare("SELECT c.task FROM comings c JOIN tasks t ON t.chat = c.task WHERE c.schedule = ? AND t.state IN ('queued', 'running', 'waiting')").all(id)) tasks.stop(a, task as string)
    for (const { due } of chats.open(a).prepare("UPDATE comings SET checking = 2 WHERE schedule = ? AND checking > 0 RETURNING due").all(id)) checks.stop(a, checkId(a, id, due as number))
  }
  const checkId = (a: Access, schedule: string, due: number) => runId(a.person, `check ${schedule}`, due)

  /** The time that isn't over yet. */
  function atWork(db: Db, id: string): number | undefined { return db.prepare("SELECT due FROM comings WHERE schedule = ?1 AND checking > 0 UNION ALL SELECT c.due FROM comings c JOIN tasks t ON t.chat = c.task WHERE c.schedule = ?1 AND t.state IN ('queued', 'running', 'waiting') LIMIT 1").get({ 1: id })?.due as number | undefined }
  const isAtWork = (db: Db, id: string): boolean => atWork(db, id) !== undefined
  /** With whose model its Bot Chat answers. */
  const accountOf = (db: Db, bot: string) => db.prepare("SELECT coalesce(c.account, b.account) AS account FROM chats c JOIN bots b ON b.id = c.bot WHERE c.id = ?").get(botChat(db, bot))!.account as string | null
  /** Its bot set it while it followed up on something, and does nothing of the kind now. */
  const isOff = (db: Db, r: { follow: string | null; bot: string }): boolean => r.follow !== null && !followsUp(db, r.bot)
  /** One that waited for the one before doesn't come any more. */
  function nextOut(db: Db, id: string): void { db.prepare("UPDATE comings SET busy = 1 WHERE schedule = ? AND busy = 2").run(id) }
  /** Those of which one waited, and nothing of them is going on any more. */
  const canGoOn = (db: Db): string[] => db.prepare("SELECT DISTINCT schedule FROM comings WHERE busy = 2").all().map((c) => c.schedule as string).filter((id) => !isAtWork(db, id))
  /** Starts the task of one that came, or leaves it out: one of a schedule runs at a time, and one whose words were forgotten has nothing to do any more. */
  function run(a: Access, db: Db, r: Row, due: number, at: number, tried = false): boolean {
    const job = valuesOf(r).job
    if (isHidden(db, r.id) || isAtWork(db, r.id)) return false
    if (!job!.check) return begin(a, db, r, due, at, tried)
    db.prepare("UPDATE comings SET checking = 1, reaches = ?, act = ?, by = ?, tell = ?, tried = ? WHERE schedule = ? AND due = ?").run(job!.to, job!.act, job!.by ?? null, job!.tell, Number(tried), r.id, due)
    return true
  }
  /** `found`: by its check, which the bot has as information. Without anything to do for the bot, that is what came of it. */
  function begin(a: Access, db: Db, r: Row, due: number, at: number, tried: boolean, found?: { text: string; code: number | null; bad: boolean }): boolean {
    const job = valuesOf(r).job, only = found && (found.bad || !r.words), works = r.parent !== null && job!.by ? [job!.by] : [], none = !only && job!.repository ? [r.bot, ...works].map((bot) => noCode(a, bot, job!.repository!)).find((x) => x) : undefined, id = runId(a.person, r.id, due), from = botChat(db, r.bot), can = [job!.model, usual(a, r.bot, r.chat)].filter((m) => !!m)
    // What its bot set while it followed up on something uses a plan only as long as it may. Without another model it waits, see `mayNot`.
    const model = only || none ? null : can.find((m) => r.follow === null || tried || mayUse(db, r.bot, m.account)) ?? can[0] ?? null
    if (db.prepare("SELECT 1 FROM gone WHERE chat = ?").get(id)) return false
    // It is given what the last one had said, with that one's mark, see context.ts.
    const last = db.prepare("SELECT task, delivered FROM comings WHERE schedule = ? AND due < ? AND task IS NOT NULL AND how IN ('done', 'partly') ORDER BY due DESC LIMIT 1").get(r.id, due) as { task: string; delivered: number } | undefined, marked = last !== undefined && isMarked(db, last.task, 0, last.delivered)
    tasks.startIn(db, a, { id, from, goal: r.words || cut(`Check this: ${job!.check!.command}`, longestJob), title: job!.title, outside: r.outside > 0 || marked, model, ...(job!.repository && !only && !none ? { repository: job!.repository } : {}), works }) // what the one that acts set up for it does no more than that one may
    db.prepare("UPDATE comings SET task = ?, reaches = ?, act = ?, by = ?, tell = ?, tried = ? WHERE schedule = ? AND due = ?").run(id, job!.to, job!.act, job!.by ?? null, job!.tell, Number(tried), r.id, due)
    // It is work that the bot started by itself, so it ends with what it is for, see follows/wakes.ts.
    if (r.follow !== null && !tried) db.prepare("INSERT INTO helps (task, follow, wake, bot, at) VALUES (?, ?, '', ?, ?)").run(id, r.follow, r.bot, at)
    const says = found && fenirSays(db, id, { kind: "found", command: job!.check!.command, code: found.code }, { now: at, text: found.text, outside: 2 }).id
    if (only) tasks.ends(db, id, found.bad ? "failed" : "done", found.text, says!)
    else if (none) tasks.ends(db, id, "failed", `${none} So nothing was done. You can change that under Coming up.`)
    else if (!model) tasks.hold(db, id, "Its bot has no model. Choose one here, then write to go on.")
    return true
  }

  /** After an older copy of the data was put back and nobody could say what came since: until when all counts as if it had. */
  const cameBefore = Number(server.db.prepare("SELECT value FROM settings WHERE name = ?").get(wentBack)?.value ?? 0)
  /** Runs what is to be run first, and what a stop of the server left open. Each due time is one command, however often this looks. */
  const going = new Set<string>(), closing = new AbortController()
  function lookFirst(a: Access): void {
    if (closed) return
    for (const c of chats.open(a).prepare("SELECT schedule, due FROM comings WHERE checking > 0").all() as { schedule: string; due: number }[]) {
      const id = checkId(a, c.schedule, c.due)
      if (going.has(id)) continue
      going.add(id)
      void checkOne(a, c.schedule, c.due, id).catch((e: unknown) => { if (!(e instanceof NotFound)) failed(e) }).finally(() => going.delete(id))
    }
  }
  async function checkOne(a: Access, schedule: string, due: number, id: string): Promise<void> {
    const r = rowOf(chats.open(a), schedule), what = valuesOf(r).job?.check
    const mine = () => chats.open(a).prepare("SELECT old, checking FROM comings WHERE schedule = ? AND due = ?").get(schedule, due) as { old: number; checking: number } | undefined, was = mine()
    if (r.state === "canceled" || was?.checking === 2) checks.stop(a, id) // the server can have stopped before it asked for that
    // What was changed, paused or canceled before its command began doesn't begin any more.
    const dropped = !checks.begun(a, id) && (!what || was?.old === 1 || was?.checking === 2)
    let ended: number | undefined
    const end: Checked = dropped ? { kind: "stopped", by: "person" } : await checks.run(a, { id, bot: r.bot, schedule, ...what!, agreed: r.yes }, closing.signal, (what) => {
      if (what === "ended") { ended = now(); return } // how long its output takes to get here isn't how long it ran
      if (!chats.open(a).prepare("UPDATE comings SET began = ? WHERE schedule = ? AND due = ? AND began IS NULL").run(now(), schedule, due).changes) return
      transaction(chats.open(a), () => showAgain(chats.open(a), schedule))
      chats.saved(a.space)
      o.tell?.(a.person)
    }, () => mine()?.checking === 2), db = chats.open(a), at = now()
    transaction(db, () => {
      const c = db.prepare("UPDATE comings SET checking = 0, away = NULL, took = iif(?3, ?4 - coalesce(began, ?4), NULL) WHERE schedule = ?1 AND due = ?2 AND checking > 0 RETURNING old, tried").get({ 1: schedule, 2: due, 3: Number(end.kind === "ended"), 4: ended ?? at }) as { old: number; tried: number } | undefined, r = rowOf(db, schedule), job = valuesOf(r).job
      const over = (how: Run["how"], found: string | null) => db.prepare("UPDATE comings SET how = ?, delivered = ?, found = ? WHERE schedule = ? AND due = ?").run(how, at, found, schedule, due)
      if (!c) return
      noMore(db, schedule) // what was said about how long it takes
      if (end.kind === "stopped" && end.by === "person") { over("stopped", null); showAgain(db, schedule); return } // they know
      if (c.old || !job?.check || isHidden(db, schedule) || isOff(db, r)) { over("stopped", null); showAgain(db, schedule); return } // it was changed, paused or canceled meanwhile, so nothing follows from it
      const why = whyNot(end, job.check), printed = end.kind === "ended" ? end.printed.trim() : ""
      if (why === undefined && end.kind === "ended") {
        // What can't be compared is never the same. Nor is what its bot failed at, which gets another try, and what the person only tried is beside the others.
        const found = printed || end.exitCode || !end.whole ? fingerprint(`${end.exitCode} ${end.same ?? id}`) : "", last = db.prepare("SELECT found, how FROM comings WHERE schedule = ? AND due < ? AND found IS NOT NULL AND tried = 0 ORDER BY due DESC LIMIT 1").get(schedule, due)
        const same = found !== "" && job.tell !== "always" && !c.tried && last?.found === found && last.how !== "failed"
        if (!found || same) {
          over(same ? "same" : "nothing", found)
          if (!c.tried) db.prepare("UPDATE schedules SET fails = 0 WHERE id = ?").run(schedule) // with a bot after it, how that ends counts
        } else {
          db.prepare("UPDATE comings SET found = ? WHERE schedule = ? AND due = ?").run(found, schedule, due)
          begin(a, db, r, due, at, c.tried === 1, { text: !printed ? (end.whole ? `It printed nothing and ended with ${end.exitCode}.` : `It ended with ${end.exitCode}. What it printed wasn't kept, since something was forgotten meanwhile.`) : `${cut(printed, longestFound)}${end.whole && printed.length <= longestFound ? "" : `\n\nThis is only a part of it. ${end.code === undefined ? "The rest wasn't kept." : `The rest: ${end.code}`}`}`, code: end.exitCode, bad: false })
        }
      } else begin(a, db, r, due, at, c.tried === 1, { text: why!, code: null, bad: true })
      showAgain(db, schedule)
    })
    chats.saved(a.space)
    o.tell?.(a.person)
    o.came?.(a.person)
    tasks.next(a)
    wind(a) // the next one can have waited for it
  }

  /** One that is due comes, or is left out because Fenir was off. In the caller's transaction. */
  function come(a: Access, db: Db, r: Row, at: number): void {
    const { job } = valuesOf(r)
    const say = (due: number, more: number, again: boolean) => {
      const zone = zoneOf(db, r), { id } = fenirSays(db, chatOf(db, r), { kind: "reminder", schedule: r.id, due, zone, more, done: null, again }, { now: at, text: r.words, outside: r.outside > 0 })
      // What it says may have been forgotten since it was set. The person still gets it, and no model does.
      for (const forget of forgetsOf(db, r.id)) db.prepare("INSERT INTO hidden (message, start, length, forget) VALUES (?, 0, ?, ?)").run(id, r.words.length, forget)
      noteReminder(db, id, r.id, at)
      return id
    }
    const row = db.prepare("INSERT INTO comings (schedule, due, state, more, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING"), told = db.prepare("UPDATE comings SET message = ? WHERE schedule = ? AND due = ?")
    const all: { due: number; say: () => string }[] = []
    if (r.again !== null && r.again <= at && row.run(r.id, r.again, r.again <= cameBefore ? "skipped" : "came", 0, at).changes && r.again > cameBefore) all.push({ due: r.again, say: () => say(r.again!, 0, true) })
    let { next, last } = r, begins: number | undefined
    if (next !== null && next <= at) {
      const w = { at: r.at, zone: zoneOf(db, r), repeat: valuesOf(r).repeat }, { due, before } = lastBy(w, next, at), skip = (r.missed === "skip" && at - due > lateMs) || due <= cameBefore
      if (row.run(r.id, due, skip ? "skipped" : "came", before, at).changes && !skip) { if (!job) all.push({ due, say: () => say(due, before, false) }); else begins = due }
      last = dateIn(due, w.zone)
      next = nextAfter(w, at, last) ?? null
    }
    for (const x of all.sort((x, y) => x.due - y.due)) told.run(x.say(), r.id, x.due) // the notice of the last one stays
    const again = r.again !== null && r.again <= at ? null : r.again, over = next === null && again === null && r.state === "on"
    db.prepare("UPDATE schedules SET next = ?, last = ?, again = ?, state = ?, was = ? WHERE id = ?").run(next, last, again, over ? "over" : r.state, over ? null : r.was, r.id)
    if (begins !== undefined) leftOut(a, db, r, begins, at) // after that, since a run can fail at once, and that can pause it
    showAgain(db, r.id)
  }

  /** Begins it. While the one before isn't over it waits for that, or is left out, as its schedule says for what it misses. Only the newest waits, and those before it are one line with it, so that a long run doesn't bury what came before. */
  function leftOut(a: Access, db: Db, r: Row, due: number, at: number): void {
    const busy = isAtWork(db, r.id), runs = !isOff(db, r) && run(a, db, r, due, at)
    const before = db.prepare("SELECT due, more, busy FROM comings WHERE schedule = ? AND due < ? ORDER BY due DESC LIMIT 1").get(r.id, due) as { due: number; more: number; busy: number } | undefined, joins = before !== undefined && (busy ? before.busy > 0 : before.busy === 2)
    if (joins) db.prepare("DELETE FROM comings WHERE schedule = ? AND due = ?").run(r.id, before.due)
    db.prepare("UPDATE comings SET state = ?, busy = ?, more = more + ? WHERE schedule = ? AND due = ?").run(runs ? "came" : "skipped", runs || !busy ? 0 : r.missed === "once" ? 2 : 1, joins ? before.more + 1 : 0, r.id, due)
  }
  /** Begins the one that waited for the one before. */
  function goOn(a: Access, db: Db, id: string, at: number): void {
    const r = rowOf(db, id), { due } = db.prepare("SELECT max(due) AS due FROM comings WHERE schedule = ? AND busy = 2").get(id) as { due: number }
    if ((r.state === "on" || r.state === "over") && due > cameBefore && !isOff(db, r) && run(a, db, r, due, at)) db.prepare("UPDATE comings SET state = 'came', busy = 0, at = ? WHERE schedule = ? AND due = ?").run(at, id, due)
    nextOut(db, id)
    showAgain(db, id)
  }

  /** Looks at the checks that aren't over: whether their computer is there, and whether one takes much longer than it used to. It ends none. */
  function watch(a: Access): void {
    const db = chats.open(a), at = now(), all = db.prepare("SELECT schedule, due, at, began, away, late, checking FROM comings WHERE checking > 0").all() as { schedule: string; due: number; at: number; began: number | null; away: string | null; late: number | null; checking: number }[]
    let some = false
    for (const c of all) {
      const is = checks.now(a, checkId(a, c.schedule, c.due)), away = is?.away ?? null, since = at - (c.began ?? c.at)
      const longest = c.began === null ? null : db.prepare("SELECT max(took) AS most FROM (SELECT took FROM comings WHERE schedule = ? AND took IS NOT NULL ORDER BY due DESC LIMIT 10)").get(c.schedule)!.most as number | null
      const late = is !== undefined && c.late === null && c.checking === 1 && since >= (longest === null ? hourMs : Math.max(3 * longest, leastLateMs))
      if (away === c.away && !late) continue
      some = true
      transaction(db, () => {
        db.prepare("UPDATE comings SET away = ?, late = iif(?, ?, late) WHERE schedule = ? AND due = ?").run(away, Number(late), at, c.schedule, c.due)
        if (late) {
          const r = rowOf(db, c.schedule), name = isHidden(db, r.id) ? "A check" : `“${valuesOf(r).job!.title}”`
          const said = c.began === null ? `${name} hasn't started for ${span(since)}, because its computer isn't free or out of reach. It starts by itself when that is over.`
            : `${name} has been running for ${span(since)}. ${longest === null ? "" : `Before, it took ${longest < 60_000 ? "less than a minute" : `at most ${span(longest)}`}. `}${away === null ? "It goes on." : "Its computer is out of reach, so nobody knows how it is now."} You can stop it under Coming up.`
          const { id } = fenirSays(db, botChat(db, r.bot), { kind: "long", schedule: r.id }, { now: at, text: said, outside: r.outside > 0 })
          noteReminder(db, id, r.id, at)
        }
        showAgain(db, c.schedule)
      })
    }
    if (some) { chats.saved(a.space); o.tell?.(a.person); o.came?.(a.person) }
  }

  /** What a bot set for a result to repeat by the minute waits longer in between while it finds the same. What the person set keeps its times. */
  function slow(db: Db, id: string, at: number): void {
    const r = rowOf(db, id), repeat = valuesOf(r).repeat
    if ((r.parent === null && r.follow === null) || r.state !== "on" || r.next === null || repeat?.unit !== "minute") return
    const from = slower(db, id, at), next = from === undefined || from <= r.next ? undefined : nextAfter({ at: r.at, zone: zoneOf(db, r), repeat }, from - 1)
    if (next !== undefined) db.prepare("UPDATE schedules SET next = ? WHERE id = ?").run(next, id)
  }

  /** Where a run came to something that the person's apps haven't heard of. */
  const told = new WeakSet<Db>()
  /** What came of a run goes where its schedule wanted it, once. What the person has it do later in its own chat stays there. In the transaction in which it ended. */
  tasks.delivers((db, chat, { title, state, why, text, outside, message }: Outcome): boolean => {
    const c = db.prepare("SELECT c.schedule, c.due, c.reaches, c.act, c.by, c.tell, c.old, c.tried, c.delivered, s.bot, s.chat, s.state, s.fails, s.follow FROM comings c JOIN schedules s ON s.id = c.schedule WHERE c.task = ?").get(chat) as { schedule: string; due: number; reaches: Run["to"]; act: string | null; by: string | null; tell: Job["tell"]; old: number; tried: number; delivered: number | null; bot: string; chat: string | null; state: Schedule["state"]; fails: number; follow: string | null } | undefined
    if (!c) return false
    const at = now(), good = state === "done" || state === "partly", came = { task: chat, title, state, why }
    const set = (cells: string) => db.prepare(`UPDATE comings SET ${cells} WHERE task = ?`)
    /** It is in Inbox, and the person hears of it. */
    const here = (more?: string) => { set("inbox = 1").run(chat); note(db, more === undefined && message !== undefined ? message : fenirSays(db, chat, { kind: "task", result: true, ...came } satisfies Card, { now: at, text: more ?? text, outside }).id, good ? "done" : "failed", at) }
    if (state === "waiting") { here(); showAgain(db, c.schedule); told.add(db); return true }
    if (c.delivered !== null) { if (message !== undefined) note(db, message, good ? "done" : "failed", at); return true }
    const nothing = why === "nothing", counts = !c.old && !c.tried && c.state === "on" // one that ended as it was set before says nothing about how it is set now
    set("delivered = ?, how = ?").run(nextTime(db, chat, at), nothing ? "nothing" : state, chat) // so that its last words are from before that, also when the clock was set back
    told.add(db)
    if (counts && good) db.prepare("UPDATE schedules SET fails = 0 WHERE id = ?").run(c.schedule)
    if (nothing) { readTo(db, chat); slow(db, c.schedule, at); showAgain(db, c.schedule); return true }
    // Something that goes wrong each time would go on using tokens for nothing.
    const fails = counts && state === "failed" ? c.fails + 1 : 0, most = mostFails(db), stops = most !== null && fails >= most && db.prepare("SELECT 1 FROM schedules WHERE id = ? AND next IS NOT NULL").get(c.schedule) !== undefined
    if (fails) db.prepare("UPDATE schedules SET fails = ? WHERE id = ?").run(fails, c.schedule)
    if (stops) nextOut(db, c.schedule)
    if (stops) db.prepare("UPDATE schedules SET state = 'paused', next = NULL, again = NULL, fails = 0, was = NULL, version = version + 1 WHERE id = ?").run(c.schedule)
    // Part of it may have been what they wait for, so only all of it ends it.
    if (counts && c.tell === "once" && state === "done") nextOut(db, c.schedule)
    if (counts && c.tell === "once" && state === "done") db.prepare("UPDATE schedules SET state = 'over', next = NULL, again = NULL, was = NULL, wants = NULL, version = version + 1 WHERE id = ?").run(c.schedule)
    const wanted = good && c.act !== null && !isHidden(db, c.schedule) && !isOff(db, c), actor = c.by ?? c.bot, gone = wanted && !db.prepare("SELECT 1 FROM bots WHERE id = ?").get(actor)
    if (!good || c.reaches === "inbox" || gone) here(gone ? `${text}\n\nThe bot that was to act on this is deleted, so nothing was done with it. Choose another one under Coming up.`.trim() : stops ? `${fails === 1 ? "It failed" : `It failed ${fails} times in a row`}, so it is paused. Look at what went wrong above, and turn it on again under Coming up.` : undefined)
    const to = c.reaches === "chat" ? c.chat ?? botChat(db, c.bot) : botChat(db, c.bot), acts = wanted && !gone && (c.follow === null || mayUse(db, c.bot, accountOf(db, c.bot)))
    if (acts) {
      const there = botChat(db, actor), { id } = fenirSays(db, there, { kind: "result", schedule: c.schedule, for: c.bot, ...(actor === c.bot ? {} : { by: actor }), act: c.act!, ...came } satisfies Card, { now: at, text, wakes: true, outside: 2 })
      if (actor !== c.bot) { gives(db, id, c.bot); handFiles(db, there, madeIn(db, chat).map((f) => f.file!)) }
      set("acted = ?").run(id, chat)
    } // whoever wrote what is in it, it is never the person
    if ((c.reaches === "chat" || c.reaches === "bot-chat") && !(acts && to === botChat(db, actor))) { const { id } = fenirSays(db, to, { kind: "task", result: true, ...came } satisfies Card, { now: at, text, outside }); if (good) note(db, id, "done", at) }
    if (good && c.reaches === "history" && !gone) readTo(db, chat)
    slow(db, c.schedule, at)
    showAgain(db, c.schedule)
    return true
  }, (a) => { if (told.delete(chats.open(a))) { o.tell?.(a.person); wind(a) } })

  // One timer for everyone. By person: when the first of theirs is due, or Infinity while there is only something under way to look at.
  const first = new Map<string, { a: Access; at: number }>()
  let timer: NodeJS.Timeout | undefined, closed = false
  const failed = (e: unknown) => { if (!closed) console.error(`Reminders failed: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`) }
  function wind(a: Access): void {
    if (closed) return
    // A command has no end of its own. What its bot had set it for can be settled, which cancels it, or gone.
    for (const { id } of chats.open(a).prepare("SELECT s.id FROM comings c JOIN schedules s ON s.id = c.schedule WHERE c.checking = 1 AND s.follow IS NOT NULL AND (s.state = 'canceled' OR (s.state = 'over' AND c.old = 1))").all()) stopRun(a, id as string)
    checks.stopLeft(a)
    const set = chats.open(a).prepare("SELECT min(at) AS at FROM (SELECT min(next) AS at FROM schedules UNION ALL SELECT min(again) FROM schedules)").get()!.at as number | null, other = o.also?.next(a) ?? null
    const at = canGoOn(chats.open(a)).length ? 0 : set === null || other === null ? set ?? other : Math.min(set, other)
    if (at === null && !chats.open(a).prepare("SELECT 1 FROM comings WHERE checking > 0 UNION ALL SELECT 1 FROM comings WHERE busy = 2").get()) first.delete(a.person)
    else first.set(a.person, { a, at: at ?? Infinity })
    wait()
  }
  function wait(least = 0): void {
    clearTimeout(timer)
    if (closed || !first.size) return
    timer = setTimeout(look, Math.min(clockEveryMs, Math.max(least, Math.min(...first.values().map((x) => x.at)) - now()))).unref()
  }
  function look(): void {
    let bad = false
    for (const { a, at } of [...first.values()]) try { if (at <= now() || canGoOn(chats.open(a)).length) due(a); watch(a) } catch (e) {
      if (e instanceof NotFound) first.delete(a.person) // they are gone
      else { failed(e); bad = true }
    }
    wait(bad ? clockEveryMs : 0)
  }
  /** Lets all of a person's come that are due. */
  function due(a: Access): void {
    const db = chats.open(a), at = now()
    let some = false
    for (const { id } of db.prepare("SELECT id FROM schedules WHERE next <= ?1 OR again <= ?1 ORDER BY coalesce(min(next, again), next, again)").all({ 1: at })) { transaction(db, () => come(a, db, rowOf(db, id as string), at)); some = true }
    for (const id of canGoOn(db)) { transaction(db, () => goOn(a, db, id, at)); some = true }
    if (some) { chats.saved(a.space); o.tell?.(a.person); o.came?.(a.person); tasks.next(a) }
    o.also?.look(a, () => { try { wind(a) } catch (e) { if (!(e instanceof NotFound)) failed(e) } })
    lookFirst(a)
    wind(a)
  }

  return {
    /** Something may be due sooner now. */
    wind,
    /** Begins with what was due while the server was off. */
    async start(): Promise<void> {
      for (const p of server.db.prepare("SELECT id, space FROM people").all()) {
        if (closed) return
        try { due(server.access(p.id as string, p.space as string)) } catch (e) { failed(e) }
        await new Promise((r) => setImmediate(r)) // so that a person who is already there goes first
      }
    },
    close(): void { closed = true; clearTimeout(timer); closing.abort() },

    /** Those that can still come, the next one first, those whose last check still runs, and those that wait for the person's yes. `all`: also what is over. */
    list(a: Access, all = false): Schedule[] {
      const db = chats.open(a)
      return (db.prepare(`SELECT * FROM schedules WHERE ${all ? "state <> 'declined'" : "state IN ('proposed', 'on', 'paused') OR (state = 'over' AND id IN (SELECT schedule FROM comings WHERE checking > 0 UNION SELECT schedule FROM comings WHERE busy = 2))"} ORDER BY coalesce(min(next, again), next, again, 9e15), created DESC`).all() as Row[]).map((r) => shown(db, r))
    },
    /** Which of these the person paused, canceled or said no to, rather than a bot for what came of something. */
    unwanted(a: Access, ids: string[]): Schedule[] { const db = chats.open(a); return (db.prepare("SELECT * FROM schedules WHERE id IN (SELECT value FROM json_each(?)) AND (state = 'declined' OR (state IN ('paused', 'canceled') AND ended = 1))").all(JSON.stringify(ids)) as Row[]).map((r) => shown(db, r)) },
    get: (a: Access, id: string): Schedule => { const db = chats.open(a); return shown(db, rowOf(db, id)) },
    /** The times that it came, the last one first. */
    comings: (a: Access, id: string): Coming[] => { const db = chats.open(a); rowOf(db, id); return db.prepare(`SELECT ${comingCells} FROM comings WHERE schedule = ? ORDER BY due DESC LIMIT 50`).all(id).map((c) => comingOf(db, c as unknown as ComingRow)) },
    has: (a: Access, id: string): boolean => chats.open(a).prepare("SELECT 1 FROM schedules WHERE id = ?").get(id) !== undefined,

    /** The same ID again gives the one there is. `chat`: where it was asked for. `parent`: the one whose result led to it, see follow.ts. `follow`: what the bot looked at in `wake` when it set it. `proposed`: it counts only once the person agrees. */
    set(a: Access, id: string, p: Planned & { bot: string; chat?: string | undefined; proposed?: boolean; outside?: boolean; parent?: string | undefined; byBot?: boolean; follow?: string | undefined; wake?: string | undefined }): Schedule {
      const db = chats.open(a)
      const made = transaction(db, () => {
        const has = db.prepare("SELECT bot FROM schedules WHERE id = ?").get(id)
        if (has) { if (has.bot !== p.bot) throw new Refused("Another reminder already has this ID."); return false }
        findBot(db, p.bot)
        byWhom(db, p.bot, p.job)
        mayCheck(a, p.bot, p.job)
        if (p.chat !== undefined && !db.prepare("SELECT 1 FROM chats WHERE id = ? AND bot = ?").get(p.chat, p.bot)) throw new NotFound()
        const { values: v, next } = check(db, p)
        db.prepare("INSERT INTO schedules (id, bot, chat, words, at, zone, repeat, missed, job, state, next, outside, created, parent, yes, follow) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, coalesce(?16, (SELECT follow FROM schedules WHERE id = ?14)))")
          .run(id, p.bot, p.chat ?? null, v.words, v.at, v.zone, v.repeat && JSON.stringify(v.repeat), v.missed, v.job && JSON.stringify(v.job), p.proposed ? "proposed" : "on", p.proposed ? null : next, Number(p.outside ?? false), now(), p.parent ?? null, p.byBot ? stays(p.parent === undefined ? undefined : rowOf(db, p.parent), v) : checks.agrees(a, p.bot), p.follow ?? null)
        if (p.wake) didIn(db, p.wake, undefined, id)
        return true
      })
      if (made) saved(a)
      return shown(db, rowOf(db, id))
    },
    change: (a: Access, id: string, c: Change, by: By = {}): Schedule => edit(a, id, (db, r) => { if (c.job?.by !== valuesOf(r).job?.by) byWhom(db, r.bot, c.job); /* one that is deleted since stays, until they choose another */ mayCheck(a, r.bot, c.job ?? null); change(db, r, c, by.bot ?? false, by.bot || !c.job ? undefined : checks.agrees(a, r.bot), by.onResult) }, by.version, by.wake),
    turn(a: Access, id: string, what: "cancel" | "pause" | "resume", by: By = {}): Schedule {
      // What a bot set for it goes with it, unless the person made that their own or only a result ended it.
      const also = what === "cancel" && !by.onResult ? downFrom(chats.open(a), id).filter((x) => x !== id) : []
      const s = edit(a, id, (db, r) => { turn(db, r, what, by.bot ?? false, by.onResult); for (const x of also) { const c = rowOf(db, x); if (c.state === "on" || c.state === "paused" || c.state === "proposed") { turn(db, c, "cancel", by.bot ?? false); if (by.wake) didIn(db, by.wake, c); if (by.bot) db.prepare("UPDATE schedules SET was = json_set(was, '$.by', ?) WHERE id = ?").run(id, x) } else if (c.state === "canceled" && (JSON.parse(c.was ?? "{}") as Partial<Was>).by !== id) alone(db, x) } }, by.version, by.wake)
      if (s.state === "canceled") for (const x of [id, ...also]) stopRun(a, x)
      return s
    },
    /** Does it once now, as it is set, beside its times. */
    tryNow: (a: Access, id: string, version?: number): Schedule => {
      const s = edit(a, id, (db, r) => {
        if (r.job === null) throw new Refused("Only a scheduled task can be tried.")
        if (r.state === "canceled" || r.state === "declined" || r.state === "proposed") throw new Refused("This scheduled task isn't on.")
        if (isAtWork(db, id)) throw new Refused("It is being done already, or waits for you.")
        const at = now(), due = Math.max(at, 1 + Number(db.prepare("SELECT max(due) AS due FROM comings WHERE schedule = ? AND due <= ?").get(id, at)!.due ?? 0))
        db.prepare("INSERT INTO comings (schedule, due, state, more, at) VALUES (?, ?, 'came', 0, ?)").run(id, due, at)
        if (!run(a, db, r, due, at, true)) throw new Refused("What it was to do has been forgotten.")
        showAgain(db, id)
      }, version)
      tasks.next(a)
      lookFirst(a)
      wind(a)
      return s
    },
    /** Ends what of it is under way, and nothing else about it. `due`: the one that the person looked at, so that they never end the one after it. */
    stop(a: Access, id: string, due?: number): Schedule {
      const db = chats.open(a)
      rowOf(db, id)
      if (!isAtWork(db, id)) throw new Refused("Nothing of it is going on now.")
      if (due !== undefined && atWork(db, id) !== due) throw new Refused("That one is over. The next one is going on now.")
      stopRun(a, id)
      transaction(db, () => showAgain(db, id))
      saved(a)
      return shown(db, rowOf(db, id))
    },
    /** What its runs of the last 30 days took, as far as they are still there, without what was said there afterwards. */
    used: (a: Access, id: string): number => { const db = chats.open(a); return db.prepare("SELECT task, delivered FROM comings WHERE schedule = ? AND task IS NOT NULL AND at > ?").all(id, now() - 30 * 86_400_000).reduce((n, c) => n + usedIn(db, c.task as string, c.delivered as number | null), 0) },
    /** What a bot would like to do with it, for the person to answer. */
    propose(a: Access, id: string, what: Wants["what"], c: Change = {}, wake?: string): Schedule {
      return edit(a, id, (db, r) => {
        if (r.state === "canceled" || r.state === "declined" || r.state === "proposed") throw new Refused("This reminder isn't on.")
        if (r.state === "over" && (what === "pause" || what === "resume")) throw new Refused("This reminder doesn't come any more.")
        byWhom(db, r.bot, c.job)
        mayCheck(a, r.bot, c.job ?? null)
        const set = what === "change" ? changed(db, r, c).values : undefined
        db.prepare("UPDATE schedules SET wants = ?, version = version + 1 WHERE id = ?").run(JSON.stringify({ what, ...(set ? { set } : {}) } satisfies Wants), id)
        showAgain(db, id)
      }, undefined, wake)
    },
    /** The person's answer. A second one changes nothing. `version`: what it was when they looked at it, so that nobody agrees to something newer. */
    answer(a: Access, id: string, agreed: boolean, version?: number, byBot = false): Schedule { const s = edit(a, id, (db, r) => {
      const wants = r.wants === null ? undefined : JSON.parse(r.wants) as Wants
      if (r.state !== "proposed" && !wants) return
      sameVersion(r, version)
      if (r.state === "proposed") {
        const { values, next } = agreed ? check(db, valuesOf(r)) : { values: valuesOf(r), next: null }
        put(db, id, values, agreed ? "on" : "declined", { next, last: null }, null, agreed && !byBot ? checks.agrees(a, r.bot) : null)
        return
      }
      if (agreed && wants?.what === "change") change(db, r, wants.set!, false, JSON.stringify(wants.set!.job?.check) === JSON.stringify(valuesOf(r).job?.check) ? undefined : checks.agrees(a, r.bot)) // their card has the command if that is what changes
      else if (agreed) turn(db, r, wants!.what as "cancel", false)
      db.prepare("UPDATE schedules SET wants = NULL WHERE id = ?").run(id) // also if it is so already
      showAgain(db, id)
    }); if (s.state === "canceled") this.turn(a, id, "cancel"); return s },
    /** As it was before a bot changed it, with all that was canceled with it and still has a time to come. */
    undo: (a: Access, id: string): Schedule => edit(a, id, (db, r) => {
      const also = r.state === "canceled" ? downFrom(db, id).filter((x) => x !== id && (JSON.parse(rowOf(db, x).was ?? "{}") as Partial<Was>).by === id) : []
      back(db, r)
      for (const x of also) try { back(db, rowOf(db, x)) } catch (e) { if (!(e instanceof Refused)) throw e }
    }),
    setsWith,
    usual,
    /** When it would come first, or next after a change. Refuses what can't be. */
    nextOf: (a: Access, p: Planned): { next: number; zone: string } => { const db = chats.open(a), { values, next } = check(db, p); return { next, zone: zoneOf(db, values) } },
    /** Whether a bot's schedules can run a command first, and what of that would need the person's yes. */
    canCheck: checks.can,
    /** Which bots' can. */
    checking: (a: Access): string[] => chats.open(a).prepare("SELECT id FROM bots").all().map((b) => b.id as string).filter((b) => checks.can(a, b)),
    needsYes: (a: Access, bot: string, c: Check, from: string): string | undefined => checks.needs(a, bot, c, from),
    /** What came of the runs that go to Inbox, and all that failed or wait for the person, those that nobody has read first, then the newest first. Each is the run itself. */
    inbox(a: Access, before?: string): { runs: InInbox[]; next: string | null } {
      const [, fresh, row] = /^([01])_(\d{1,15})$/.exec(before ?? "") ?? []
      if (before !== undefined && row === undefined) throw new NotFound()
      const rows = chats.open(a).prepare(`SELECT * FROM (SELECT o.rowid AS row, o.schedule, o.due, o.task, ${isUnread("o.task")} AS fresh FROM comings o WHERE o.inbox = 1 AND o.task IS NOT NULL) WHERE (fresh, row) < (?, ?) ORDER BY fresh DESC, row DESC LIMIT 51`).all(fresh === undefined ? 2 : Number(fresh), Number(row ?? 0)) as { fresh: number; row: number; schedule: string; due: number; task: string }[], some = rows.slice(0, 50)
      return { runs: some.map((r) => ({ schedule: r.schedule, due: r.due, chat: chats.get(a, r.task), said: chats.saidIn(a, r.task) })), next: rows.length > 50 ? `${some.at(-1)!.fresh}_${some.at(-1)!.row}` : null }
    },
    /** The person did what it was about. */
    done: (a: Access, id: string, due: number): Schedule => edit(a, id, (db) => {
      const c = db.prepare("SELECT message, done FROM comings WHERE schedule = ? AND due = ? AND state = 'came' AND reaches IS NULL").get(id, due)
      if (!c) throw new NotFound()
      if (c.done !== null) return
      db.prepare("UPDATE comings SET done = ? WHERE schedule = ? AND due = ?").run(now(), id, due)
      if (db.prepare("SELECT max(due) AS due FROM comings WHERE schedule = ? AND state = 'came'").get(id)!.due === due) { // an older one says nothing about what came since
        db.prepare("UPDATE schedules SET again = NULL, version = version + 1, state = CASE WHEN next IS NULL AND state = 'on' THEN 'over' ELSE state END WHERE id = ?").run(id)
        noMore(db, id)
      }
      again(db, c.message as string | null)
    }),
    /** It comes once more, at `at`. Nothing else about it changes: a paused one comes this once, since the person asked for that after they paused it, and stays paused. */
    putOff: (a: Access, id: string, at: number): Schedule => edit(a, id, (db, r) => {
      if (r.state === "canceled" || !db.prepare("SELECT 1 FROM comings WHERE schedule = ? AND state = 'came' AND reaches IS NULL").get(id)) throw new Refused("This reminder can't be put off.")
      if (at <= now() || at > now() + 366 * 86_400_000) throw new Refused("Choose a time from now on, within a year.")
      db.prepare("UPDATE schedules SET again = ?, version = version + 1, state = CASE state WHEN 'over' THEN 'on' ELSE state END WHERE id = ?").run(at, id)
      noMore(db, id)
      showAgain(db, id)
    }),

    /** What the device says that the person wrote from. It is a hint: only the first one ever counts as theirs by itself. */
    seen(a: Access, zone: string): void {
      const db = chats.open(a)
      if (hereZone(db) === zone) return
      db.prepare("UPDATE clock SET here = ?1, own = coalesce(own, ?1), not_own = CASE WHEN not_own = ?1 THEN not_own END").run({ 1: zone })
      o.tell?.(a.person)
    },
    zones(a: Access): Zones {
      const { own, here, not_own } = chats.open(a).prepare("SELECT * FROM clock").get() as { own: string | null; here: string | null; not_own: string | null }
      const now_ = now(), same = own !== null && here !== null && Array.from({ length: 13 }, (_, i) => now_ + i * 30 * 86_400_000).every((t) => clockIn(t, own) === clockIn(t, here)) // all year
      return { own, here: here === own || here === not_own || same ? null : here }
    },
    /** After how many failures in a row one is paused. null: never. What failed until now counts. */
    fails: (a: Access): number | null => mostFails(chats.open(a)),
    setFails(a: Access, n: number | null): number | null { chats.open(a).prepare("UPDATE clock SET fails = ?").run(n ?? 0); o.tell?.(a.person); return this.fails(a) },
    /** The person's own zone. What goes by it moves with it. */
    setZone(a: Access, zone: string): Zones {
      const db = chats.open(a)
      transaction(db, () => {
        db.prepare("UPDATE clock SET own = ?, not_own = NULL").run(zone)
        for (const r of db.prepare("SELECT * FROM schedules WHERE zone IS NULL AND state IN ('proposed', 'on', 'paused')").all() as Row[]) {
          const next = r.state === "on" ? nextAfter({ at: r.at, zone, repeat: valuesOf(r).repeat }, now(), r.last) ?? null : null
          db.prepare("UPDATE schedules SET next = ?, version = version + 1, state = ? WHERE id = ?").run(next, r.state === "on" && next === null && r.again === null ? "over" : r.state, r.id)
          showAgain(db, r.id)
        }
      })
      saved(a)
      return this.zones(a)
    },
    /** Theirs stays, though they are in another one now. */
    keepZone(a: Access): Zones { chats.open(a).prepare("UPDATE clock SET not_own = here").run(); o.tell?.(a.person); return this.zones(a) },
  }
  function again(db: Db, message: string | null): void {
    const m = message && db.prepare("UPDATE messages SET n = ? WHERE id = ? RETURNING chat").get(nextN(db), message)
    if (m) touch(db, m.chat as string)
  }
}
export type Schedules = ReturnType<typeof openSchedules>
