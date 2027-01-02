// Reminders: when something comes, and how often. The server works out each moment.
import { parseChat, parseChoice, type Chat, type Choice } from "./app.ts"
import { bad, id, integer, list, object, oneOf, text } from "./parse.ts"

const units = ["minute", "day", "week", "month", "year"] as const, missings = ["once", "skip"] as const
const scheduleStates = ["proposed", "on", "paused", "over", "canceled", "declined"] as const, wanted = ["change", "cancel", "pause", "resume"] as const, cameStates = ["came", "skipped"] as const
export const longestReminder = 500, longestJob = 8000
const tells = ["always", "news", "once"] as const, ends = ["done", "partly", "failed", "stopped", "nothing", "same"] as const
const places = ["inbox", "chat", "bot-chat", "history"] as const
/**
 * With it a schedule starts a task each time, called a run, and `words` say what it is to do. `to`: where what came of it goes: Inbox, the chat it was
 * asked for in, the Bot Chat, or only its own history. One that failed or waits for the person is in Inbox whatever this says. `act`: what the bot does
 * with the result. Null: nothing, so no model is asked. `by`: another bot does that, and may do only what both may. `tell`: "news" is only when there is something to tell, and "once" only until there was, which ends it. `model`: null for the one the bot has by then. A plan is only used if it was picked here.
 * `check`: a command that runs first, without a model. If it prints nothing and ends well, that was all. Otherwise a task starts, which has what it found, and
 * the bot does what `words` say. Without `words` it is only told, and no model is asked. "news" is then also only what isn't as it was the last time.
 */
export type Job = { title: string; to: (typeof places)[number]; act: string | null; /** Another bot that does that, in its own Bot Chat, for the one whose task it is. */ by?: string; tell: (typeof tells)[number]; model: Choice | null; /** To change code: each run works there, in a copy of its own that begins with the newest state. */ repository?: string; /** Where else what follows from a result may work, without asking them again. */ also?: string[]; check?: Check }
/** `sites`: what it may reach, where it runs in a box. `minutes`: after so many it is stopped. Null: never, it takes as long as it needs. */
export type Check = { command: string; sites: string[]; minutes: number | null }

/**
 * How often. `every`: 2 with "week" is every other week. `days`: on which days of the week, 1 for Monday, with "week". `nth`: with "month", the
 * first (1) to the fourth, or the last (-1), of the one day in `days`. `until`: the last day it can come, such as 2027-01-08.
 */
export type Repeat = { unit: (typeof units)[number]; every: number; days?: number[]; nth?: number; until?: string }
/** What a person or a bot sets. `at`: as a clock there shows it, such as 2027-01-08T15:00. `zone`: such as Europe/Lisbon. Null: the person's own, wherever that is by then. `missed`: what happens if Fenir was off. */
export type Planned = { words: string; at: string; zone: string | null; repeat: Repeat | null; missed: (typeof missings)[number]; /** Null for a reminder. */ job: Job | null }
/** One run. `task`: its chat, null once that is deleted. `inbox`: it is there. `delivered`: when what came of it went where it goes. `acted`: Fenir's message that asked the bot to act on it. `how`: how it came out, null until then. "nothing": there was nothing to tell. "same": a check found the same as before. `checking`: its check isn't over, see Checking. `asked`: when it began to wait for its turn. `began`: when its check's command started. `took`: how many milliseconds that ran. `used`: about how many tokens it took. `old`: the schedule was changed while it ran, which it still did as before. `tried`: the person had it done then, beside its times. */
export type Run = { task: string | null; to: Job["to"]; inbox: boolean; delivered: number | null; acted: string | null; how: (typeof ends)[number] | null; used: number; old: boolean; tried: boolean; checking: Checking | null; asked: number; began: number | null; took: number | null }
/** A check that runs, or waits for its computer. `away`: why nobody can say how it is, such as a computer that is out of reach. `late`: since when it takes much longer than it used to, which ends nothing. `stopping`: the person asked for that. */
export type Checking = { away: string | null; late: number | null; stopping: boolean }
/**
 * `chat`: where it comes. `zone`: by which `at` goes now, and `own`: whether that is the person's own. `next`: when it comes next, also after it was put off. `version`: goes up with each change.
 * `state`: "proposed": it counts once the person agrees. `wants`: what a bot would like to do with it, which counts only then too, as in `set` for a change.
 * `undo`: a bot changed it, and that can be taken back. `last`: when it came last, or didn't since Fenir was off.
 */
export type Schedule = Omit<Planned, "zone"> & {
  id: string; bot: string; chat: string; zone: string; own: boolean; state: (typeof scheduleStates)[number]; version: number; next: number | null; undo: boolean
  wants: { what: (typeof wanted)[number]; set?: Planned } | null; last: Coming | null; /** The one that isn't over yet. */ now: Coming | null
}
/** One time that it came. `due`: when it was meant for. `more`: how many times before it were left out, since Fenir was off. `busy`: it was left out, with those, because the one before wasn't over. `waits`: so far, and it comes once that one is. `done`: when the person marked it so. */
export type Coming = { due: number; state: (typeof cameStates)[number]; more: number; busy: boolean; waits?: true; done: number | null; run: Run | null }
/** `own`: the person's time zone. `here`: that of the device they wrote from last, if it is another one and they haven't said yet that theirs stays. Null: not known. */
export type Zones = { own: string | null; here: string | null }

export const parseAt = (x: unknown): string => { const t = text(x, "at"); return /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(t) ? t : bad("at") }
export function parseRepeat(x: unknown): Repeat | null {
  if (x === null || x === undefined) return null
  const r = object(x, "repeat"), unit = oneOf(r.unit, "unit", units), every = integer(r.every ?? (unit === "minute" ? 15 : 1), "every", 1, 1000)
  const days = r.days === undefined ? [] : [...new Set(list(r.days, "days", (d) => integer(d, "days", 1, 7)))].sort(), nth = r.nth === undefined ? undefined : integer(r.nth, "nth", -1, 4)
  if (days.length && unit !== "week" && !(unit === "month" && nth !== undefined && days.length === 1)) return bad("days")
  if (nth !== undefined && (nth === 0 || unit !== "month" || days.length !== 1)) return bad("nth")
  const until = r.until === undefined ? undefined : text(r.until, "until")
  if (until !== undefined && !/^\d{4}-\d\d-\d\d$/.test(until)) return bad("until")
  return { unit, every, ...(days.length ? { days } : {}), ...(nth === undefined ? {} : { nth }), ...(until === undefined ? {} : { until }) }
}
export function parseJob(x: unknown): Job | null {
  if (x === null || x === undefined) return null
  const j = object(x, "job"), check = j.check === undefined || j.check === null ? undefined : parseCheck(j.check)
  return { title: text(j.title, "title"), to: oneOf(j.to ?? "inbox", "to", places), act: j.act === null || j.act === undefined ? null : text(j.act, "act"), ...(j.by === null || j.by === undefined ? {} : { by: id(j.by, "by") }), tell: oneOf(j.tell ?? (check ? "news" : "always"), "tell", tells), model: j.model === null || j.model === undefined ? null : parseChoice(j.model), ...(j.repository === null || j.repository === undefined ? {} : { repository: id(j.repository, "repository") }), ...(j.also === null || j.also === undefined ? {} : { also: list(j.also, "also", (r) => id(r, "also")) }), ...(check ? { check } : {}) }
}
function parseCheck(x: unknown): Check {
  const c = object(x, "check"), sites = c.sites === undefined ? [] : list(c.sites, "sites", (s) => text(s, "sites"))
  return { command: text(c.command, "command"), sites, minutes: or(c.minutes, (m) => integer(m, "minutes", 1, Math.floor(Number.MAX_SAFE_INTEGER / 60_000))) }
}
export function parsePlanned(x: unknown): Planned {
  const s = object(x, "set")
  return { words: text(s.words, "words"), at: parseAt(s.at), zone: s.zone === null ? null : text(s.zone, "zone"), repeat: parseRepeat(s.repeat), missed: oneOf(s.missed, "missed", missings), job: parseJob(s.job) }
}
const or = <T>(x: unknown, f: (x: unknown) => T): T | null => (x === null || x === undefined ? null : f(x))
export function parseComing(x: unknown): Coming {
  const c = object(x, "coming")
  return { due: integer(c.due, "due"), state: oneOf(c.state, "state", cameStates), more: integer(c.more, "more"), busy: c.busy === true, ...(c.waits === true ? { waits: true as const } : {}), done: or(c.done, (d) => integer(d, "done")),
    run: or(c.run, (y) => { const r = object(y, "run"); return { task: or(r.task, (t) => id(t, "task")), to: oneOf(r.to, "to", places), inbox: r.inbox === true, delivered: or(r.delivered, (d) => integer(d, "delivered")), acted: or(r.acted, (m) => id(m, "acted")), how: or(r.how, (h) => oneOf(h, "how", ends)), used: integer(r.used, "used"), old: r.old === true, tried: r.tried === true, checking: or(r.checking, (k) => { const o = object(k, "checking"); return { away: or(o.away, (w) => text(w, "away")), late: or(o.late, (n) => integer(n, "late")), stopping: o.stopping === true } }), asked: integer(r.asked ?? c.due, "asked"), began: or(r.began, (b) => integer(b, "began")), took: or(r.took, (n) => integer(n, "took")) } }) }
}
export function parseSchedule(x: unknown): Schedule {
  const s = object(x, "schedule")
  return {
    ...parsePlanned(s), zone: text(s.zone, "zone"), id: id(s.id), bot: id(s.bot, "bot"), chat: id(s.chat, "chat"), own: s.own === true, state: oneOf(s.state, "state", scheduleStates), version: integer(s.version, "version"),
    next: or(s.next, (n) => integer(n, "next")), undo: s.undo === true, last: or(s.last, parseComing), now: or(s.now, parseComing),
    wants: or(s.wants, (w) => { const o = object(w, "wants"); return { what: oneOf(o.what, "what", wanted), ...(o.set === undefined ? {} : { set: parsePlanned(o.set) }) } }),
  }
}
/** After so many failures in a row a scheduled task is paused, unless the person wants another number. null: never. */
export const usualFails = 3
export const parseFails = (x: unknown): number | null => or(x, (n) => integer(n, "fails", 1, 1000))
export const parseSchedules = (x: unknown): { schedules: Schedule[]; zone: Zones; fails: number | null; /** The bots that can run a command first. */ checks: string[] } => {
  const o = object(x, "answer"), z = object(o.zone, "zone")
  return { schedules: list(o.schedules, "schedules", parseSchedule), zone: { own: or(z.own, (t) => text(t, "own")), here: or(z.here, (t) => text(t, "here")) }, fails: o.fails === undefined ? usualFails : parseFails(o.fails), checks: o.checks === undefined ? [] : list(o.checks, "checks", (b) => id(b, "bot")) }
}
/** What came of a run, as Inbox shows it. `chat`: the run itself, which one can go on with, and which says whether it was read. `said`: the first of its bot's last words. */
export type InInbox = { schedule: string; due: number; chat: Chat; said: string }
export const parseInbox = (x: unknown): { runs: InInbox[]; next: string | null } => {
  const o = object(x, "answer")
  return { runs: list(o.runs, "runs", (y) => { const r = object(y, "run"); return { schedule: id(r.schedule, "schedule"), due: integer(r.due, "due"), chat: parseChat(r.chat), said: text(r.said, "said") } }), next: or(o.next, (n) => text(n, "next")) }
}
