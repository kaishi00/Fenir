// Reminders, and the person's time zone. What is asked here is the person's own doing, so it counts at once.
import { bad, id, integer, object, oneOf, parseAt, parseFails, parseJob, parseRepeat, text, type Planned } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }
const zone = (x: unknown): string => { const z = text(x, "zone"); try { new Intl.DateTimeFormat("en", { timeZone: z }) } catch { return bad("zone") } return z }
function given(b: ReturnType<typeof object>): Partial<Planned> {
  return {
    ...(b.words === undefined ? {} : { words: text(b.words, "words") }), ...(b.at === undefined ? {} : { at: parseAt(b.at) }), ...(b.zone === undefined ? {} : { zone: b.zone === null ? null : zone(b.zone) }),
    ...(b.repeat === undefined ? {} : { repeat: parseRepeat(b.repeat) }), ...(b.missed === undefined ? {} : { missed: oneOf(b.missed, "missed", ["once", "skip"]) }), ...(b.job === undefined ? {} : { job: parseJob(b.job) }),
  }
}
const version = (b: ReturnType<typeof object>) => (b.version === undefined ? {} : { version: integer(b.version, "version") })

/** `all`: also those that are over. */
route("schedules", "GET", "/v1/schedules", (c) => { const a = account(c); return { schedules: c.schedules.list(a, c.query.get("all") === "true"), zone: c.schedules.zones(a), fails: c.schedules.fails(a), checks: c.schedules.checking(a) } })
/** The app makes its ID. Asked again, there is still one. Without a `chat` it comes in the Bot Chat. `zone`: null for the person's own. */
route("schedule-set", "POST", "/v1/schedules", (c) => {
  const a = account(c), b = object(c.body, "body"), p = given(b)
  const isNew = !c.schedules.has(a, id(b.id)), s = c.schedules.set(a, id(b.id), { words: p.words ?? bad("words"), at: p.at ?? bad("at"), zone: p.zone ?? null, repeat: p.repeat ?? null, missed: p.missed ?? (p.repeat?.unit === "minute" ? "skip" : "once"), job: p.job ?? null, bot: id(b.bot, "bot"), ...(b.chat === undefined ? {} : { chat: id(b.chat, "chat") }) })
  if (isNew && s.job) c.kept.giveSaid(a, s.bot, s.words)
  return { schedule: s }
})
/** `fails`: after how many failures in a row one is paused, or null for never. */
route("schedule-fails", "PUT", "/v1/schedules/fails", (c) => { const b = object(c.body, "body"); return { fails: c.schedules.setFails(account(c), b.fails === undefined ? bad("fails") : parseFails(b.fails)) } })
/** What came of scheduled tasks. */
route("inbox", "GET", "/v1/inbox", (c) => c.schedules.inbox(account(c), c.query.get("before") ?? undefined))
/** One, and the times that it came. */
route("schedule", "GET", "/v1/schedules/:schedule", (c) => { const a = account(c), s = c.params.schedule!; return { schedule: c.schedules.get(a, s), comings: c.schedules.comings(a, s), used: c.schedules.used(a, s) } })
/** `version`: what it was when the person looked at it. If it is another by now, nothing changes. */
route("schedule-change", "PATCH", "/v1/schedules/:schedule", (c) => {
  const a = account(c), b = object(c.body, "body"), { words, job } = c.schedules.get(a, c.params.schedule!), to = given(b)
  if (to.job?.act && job?.by && object(b.job, "job").by === undefined) to.job.by = job.by // an app that doesn't know of it takes nothing away
  if (to.job && job?.repository && object(b.job, "job").repository === undefined) to.job.repository = job.repository
  if (to.job && job?.also && object(b.job, "job").also === undefined) to.job.also = job.also
  const s = c.schedules.change(a, c.params.schedule!, to, version(b))
  if (s.job && s.words !== words) c.kept.giveSaid(a, s.bot, s.words, words) // what was there before can be a bot's
  return { schedule: s }
})
/** "stop" ends the run that is under way, whatever was changed since. */
route("schedule-turn", "POST", "/v1/schedules/:schedule/turn", (c) => { const b = object(c.body, "body"), what = oneOf(b.what, "what", ["cancel", "pause", "resume", "try", "stop"]); return { schedule: what === "stop" ? c.schedules.stop(account(c), c.params.schedule!, b.due === undefined ? undefined : integer(b.due, "due")) : what === "try" ? c.schedules.tryNow(account(c), c.params.schedule!, version(b).version) : c.schedules.turn(account(c), c.params.schedule!, what, version(b)) } })
/** To what a bot would like to do. */
route("schedule-answer", "POST", "/v1/schedules/:schedule/answer", (c) => { const b = object(c.body, "body"); return { schedule: c.schedules.answer(account(c), c.params.schedule!, oneOf(b.answer, "answer", ["done", "declined"]) === "done", version(b).version) } })
/** Takes back what a bot changed. */
route("schedule-undo", "POST", "/v1/schedules/:schedule/undo", (c) => ({ schedule: c.schedules.undo(account(c), c.params.schedule!) }))
/** `due`: which time it was. */
route("schedule-done", "POST", "/v1/schedules/:schedule/done", (c) => ({ schedule: c.schedules.done(account(c), c.params.schedule!, integer(object(c.body, "body").due, "due")) }))
/** `at`: when it comes once more. */
route("schedule-put-off", "POST", "/v1/schedules/:schedule/put-off", (c) => ({ schedule: c.schedules.putOff(account(c), c.params.schedule!, integer(object(c.body, "body").at, "at")) }))
/** The person's own time zone. Without one theirs stays, though their device is in another now. */
route("zone", "PUT", "/v1/zone", (c) => { const a = account(c), b = object(c.body, "body"); return { zone: b.zone === undefined ? c.schedules.keepZone(a) : c.schedules.setZone(a, zone(b.zone)) } })
