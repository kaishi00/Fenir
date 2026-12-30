// How a bot sets reminders. What it saves counts at once only if the person asked for it in their own words and nothing from
// outside had a hand in it. Otherwise they see a card, and their tap counts. Either way they see the day, the time and the time
// zone as the server saved them.
import { randomUUID } from "node:crypto"
import { parseAt, parseRepeat, type Planned, type Schedule } from "@fenir/protocol"
import type { Tool } from "../answers.ts"
import type { Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { quoted } from "../memory/quotes.ts"
import { readable } from "../memory/readable.ts"
import { vouches } from "../memory/tools.ts"
import { askedBefore, askedByPerson, markOf } from "../outside.ts"
import type { Access, Db } from "../storage.ts"
import { hereZone, isHidden, ownZone, type Change, type Schedules } from "./store.ts"
import { clockIn, momentInWords, repeatInWords } from "./times.ts"

const listed = 40
const words = (description: string) => ({ type: "string", description })
/** The minute on the clock that many minutes after then. */
const minuteFrom = (then: number, minutes: number) => Math.ceil((then + minutes * 60_000) / 60_000) * 60_000
const codeOf = (id: string) => `r-${id.slice(0, 8)}`

function text(input: Record<string, unknown>, name: string): string | undefined {
  const v = input[name]
  if (v === undefined || v === null || v === "") return undefined
  if (typeof v !== "string") throw new Refused(`"${name}" has to be a text.`)
  return v.trim()
}

/** `reaches`: whether the person has a device that is told. */
export function reminderTool(chats: Chats, schedules: Schedules, reaches: (person: string) => boolean, now: () => number = Date.now): Tool {
  function find(a: Access, chat: string, code: string | undefined): Schedule {
    const { bot } = chats.get(a, chat), start = code?.replace(/^r-/, "") ?? "", all = start ? schedules.list(a, true).filter((s) => s.bot === bot && s.id.startsWith(start)) : []
    if (all.length !== 1) throw new Refused('There is no such reminder. Use "list" to see them.')
    return all[0]!
  }
  const line = (db: Db, s: Schedule) => {
    const when = s.next !== null ? momentInWords(s.next, s.zone) : s.state === "proposed" ? `${s.at} (${s.zone})` : ""
    return `${codeOf(s.id)} ${[isHidden(db, s.id) ? "[removed by the person]" : s.words, when, s.repeat && repeatInWords(s.repeat), s.state === "on" ? "" : s.state === "proposed" ? "waits for the person's yes" : s.state].filter(Boolean).join(", ")}`
  }
  /** What the tool was given, as far as it was. `old`: what is changed. */
  function given(db: Db, input: Record<string, unknown>, old?: Schedule): Change {
    const named = text(input, "zone"), at = text(input, "at"), minutes = input.in_minutes, missed = text(input, "missed"), said = text(input, "text")
    let repeat: Planned["repeat"] | undefined
    try { repeat = input.repeat === undefined ? undefined : parseRepeat(input.repeat) } catch { throw new Refused('"repeat" isn\'t right. For example {"unit": "week", "every": 2, "days": [2]} for every other Tuesday. "minute" goes from 15 on.') }
    if (missed !== undefined && missed !== "once" && missed !== "skip") throw new Refused('"missed" is once or skip.')
    // Something that happens once is where they are now, as far as their device knows. What repeats goes by their own time zone.
    const repeats = repeat === undefined ? old?.repeat ?? null : repeat, zone = named ?? (old ? undefined : repeats ? null : hereZone(db) ?? ownZone(db)), by = named ?? old?.zone ?? zone ?? ownZone(db)
    if (by === null) throw new Refused("It isn't known in which time zone the person is. Ask which city they are in, and give its zone, such as Europe/Lisbon.")
    let when: string | undefined
    if (minutes !== undefined) {
      if (typeof minutes !== "number" || !(minutes >= 1 && minutes <= 527_040)) throw new Refused('"in_minutes" is a number from 1 on.')
      try { when = clockIn(minuteFrom(now(), minutes), by) } catch { throw new Refused("There is no such time zone. Name one like Europe/Lisbon.") }
    } else if (at !== undefined) try { when = parseAt(at.replace(" ", "T").replace(/^(.{16}):\d\d(\.\d+)?$/, "$1")) } catch { throw new Refused('"at" is a day and time on the clock there, such as 2027-01-08T15:00, with nothing behind it.') }
    return { ...(said === undefined ? {} : { words: said }), ...(when === undefined ? {} : { at: when }), ...(zone === undefined ? {} : { zone }), ...(repeat === undefined ? {} : { repeat }), ...(missed === undefined ? {} : { missed }) }
  }

  return {
    name: "reminder",
    description: "Fenir notifies the person at a set time with a text. You do nothing then. Set one only if they ask. You know the date but not the time: for \"in 20 minutes\" use in_minutes. Ask if the day or time isn't clear. Say the day, time and time zone that come back.",
    input: {
      type: "object", required: ["do"], properties: {
        do: { type: "string", enum: ["set", "change", "cancel", "pause", "resume", "list"] }, code: words("Which one, such as r-1a2b3c4d"),
        text: words("What of, in their language"), at: words("Local time, of the first if it repeats: 2027-01-08T15:00"), in_minutes: { type: "number" },
        repeat: { type: "object", description: "week with every 2: every other week. days: 1 is Monday. nth, with month and one day: 1 to 4, or -1 for the last. until: last day", properties: { unit: { type: "string", enum: ["minute", "day", "week", "month", "year"] }, every: { type: "integer" }, days: { type: "array", items: { type: "integer" } }, nth: { type: "integer" }, until: { type: "string" } } },
        zone: words("Only if they name another place: Asia/Tokyo"), missed: { type: "string", enum: ["once", "skip"], description: "If Fenir was off: once it is back, or not at all" },
        quote: words("Their exact words that ask for this"),
      },
    },
    async run(a, chat, input) {
      const db = chats.open(a), what = text(input, "do"), { bot } = chats.get(a, chat), answer = db.prepare("SELECT id, created FROM messages WHERE chat = ? AND state = 'writing'").get(chat) as { id: string; created: number }
      if (what === "list") {
        const all = schedules.list(a).filter((s) => s.bot === bot)
        return { text: all.length ? [...all.slice(0, listed).map((s) => line(db, s)), ...(all.length > listed ? [`And ${all.length - listed} more, which the person sees in Fenir.`] : [])].join("\n") : "There are no reminders." }
      }
      /** Whether the person's own words, since the last answer, ask for something about this. */
      const asked = (about: string): boolean => {
        const mark = markOf(db, answer.id), quote = text(input, "quote"), read = readable(db), one = db.prepare("SELECT text FROM messages WHERE id = ?")
        return mark !== 2 && quote !== undefined && askedByPerson(db, chat, answer.created) && askedBefore(db, chat, answer.created).some((id) => quoted(read(id, one.get(id)!.text as string), quote)) && (mark === 0 || vouches(quote, [about], 0.5))
      }
      const waits = "Not done yet: the person sees a card for it now, and it counts once they agree. So don't say that it's done.", told = (s: Schedule) => `${line(db, s)}. It is ${momentInWords(now(), s.zone)} now.`
      const quiet = reaches(a.person) ? "" : " None of their devices has notifications on, so it only shows up in Fenir. Tell them so."
      if (what === "set") {
        const c = given(db, input)
        if (c.words === undefined) throw new Refused('Say in "text" what it is about.')
        if (c.at === undefined) throw new Refused('Say in "at" or "in_minutes" when.')
        const often = c.repeat?.unit === "minute", p: Planned = { words: c.words, at: c.at, zone: c.zone ?? null, repeat: c.repeat ?? null, missed: c.missed ?? (often ? "skip" : "once") }
        // Asked again after an answer that broke off, it is there already.
        // "In 20 minutes" is a later time by then, so what counts is when it was set, if that was for these same words of the person.
        const minutes = input.in_minutes, begun = db.prepare("SELECT min(created) AS at FROM messages WHERE id IN (SELECT value FROM json_each(?))").get(JSON.stringify(askedBefore(db, chat, answer.created)))!.at as number | null
        const already = (s: Schedule): boolean => { const set = db.prepare("SELECT created FROM schedules WHERE id = ?").get(s.id)!.created as number; return typeof minutes === "number" && begun !== null && set >= begun && s.at === clockIn(minuteFrom(set, minutes), s.zone) }
        const same = schedules.list(a).find((s) => s.bot === bot && (s.state === "on" || s.state === "proposed") && s.missed === p.missed && s.words === p.words && (s.at === p.at || already(s)) && s.own === (p.repeat !== null && !often && p.zone === null) && (p.zone === null || s.zone === p.zone) && JSON.stringify(s.repeat) === JSON.stringify(p.repeat))
        if (same?.state === "on") return { text: `It is set already: ${told(same)}`, did: { kind: "schedule", id: same.id } }
        const ok = asked(p.words), s = same ? (ok ? schedules.answer(a, same.id, true) : same) : schedules.set(a, randomUUID(), { ...p, bot, chat, proposed: !ok, outside: markOf(db, answer.id) > 0 }), here = hereZone(db)
        const other = s.own && here !== null && here !== s.zone ? ` It goes by the person's own time zone, though their device says ${here} now.` : ""
        return { text: ok ? `Set. ${told(s)}${other}${quiet}` : `${waits} ${told(s)}`, did: { kind: "schedule", id: s.id } }
      }
      const s = find(a, chat, text(input, "code")), did = { kind: "schedule" as const, id: s.id }
      if (what === "change") {
        const c = given(db, input, s)
        if (!Object.keys(c).length) throw new Refused("Say what to change.")
        if (s.state !== "proposed" && !asked(`${s.words}\n${c.words ?? ""}`)) { schedules.propose(a, s.id, "change", c); return { text: waits, did } }
        return { text: `${s.state === "proposed" ? `${waits} ` : "Changed. "}${told(schedules.change(a, s.id, c, { bot: true }))}`, did }
      }
      if (what !== "cancel" && what !== "pause" && what !== "resume") throw new Refused('"do" has to be set, change, cancel, pause, resume or list.')
      if (s.state === "proposed" && what === "cancel") return { text: `Taken back. ${line(db, schedules.turn(a, s.id, "cancel"))}`, did }
      if (!asked(s.words)) { schedules.propose(a, s.id, what); return { text: waits, did } }
      return { text: `Done. ${line(db, schedules.turn(a, s.id, what, { bot: true }))}`, did }
    },
  }
}
