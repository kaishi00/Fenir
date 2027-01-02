// How a bot notes that it will come back to something, in the answer that says so, so that no promise hangs on being noticed later. It allows
// nothing: a note only has the bot look again, within what it may do then. A page can't start one, since each hangs on the person's own words.
import { randomUUID } from "node:crypto"
import type { Tool } from "../answers.ts"
import type { Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { zoneNow } from "../days.ts"
import { quotedWhole } from "../memory/quotes.ts"
import { readable } from "../memory/readable.ts"
import { vouches } from "../memory/tools.ts"
import { askedBefore, askedByPerson, gotOutside, markOf } from "../outside.ts"
import { clockIn, momentInWords } from "../schedules/times.ts"
import { transaction, type Db } from "../storage.ts"
import { codeOf, dismissFollow, followsUp, noteFollow, openIn, resolveFollow, rowOf, saveFollow, type FollowRow } from "./store.ts"

const listed = 40
const words = (description: string) => ({ type: "string", description })
function text(input: Record<string, unknown>, name: string): string | undefined {
  const v = input[name]
  if (v === undefined || v === null || v === "") return undefined
  if (typeof v !== "string") throw new Refused(`"${name}" has to be a text.`)
  return v.trim() || undefined
}
/** A day, or a time on it, as a model writes them. Seconds go up to the next minute, so that it is never early. Undefined if it is neither. */
export function whenOf(x: unknown): string | undefined {
  const [, day, time, seconds] = typeof x === "string" ? /^\s*(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d)(?::(\d\d(?:\.\d+)?))?)?\s*$/.exec(x) ?? [] : []
  if (day === undefined) return undefined
  try {
    const at = Temporal.PlainDateTime.from(`${day}T${time ?? "00:00"}`)
    return time === undefined ? day : at.add({ minutes: Number(Number(seconds ?? 0) > 0) }).toString({ smallestUnit: "minute" })
  } catch { return undefined }
}

export function comeBackTool(chats: Chats, now: () => number = Date.now): Tool {
  /** `answer`: the one that gets it, and carries on its mark. */
  const line = (db: Db, f: FollowRow, answer: string) => { if (f.outside) gotOutside(db, answer); return `${codeOf(f.id)} ${f.what}${f.next === null ? "" : `, next look ${momentInWords(f.next, zoneNow(db))}`}` }
  return {
    name: "come_back",
    description: "Notes what you come back to by yourself, and when. Use it whenever you say you'll check, ask or tell them later. Never promise that without it. For a plain text at a set time: reminder.",
    input: {
      type: "object", required: ["do"], properties: {
        do: { type: "string", enum: ["note", "change", "done", "drop", "list"] }, code: words("f-1a2b3c4d"),
        what: words("What and why, clear without this chat"), look: words("To check"),
        at: words("Local 2027-01-08T15:00, or a day"), until: words("Useless after"), quote: words("Their exact words"),
      },
    },
    there: (a, chat) => followsUp(chats.open(a), chats.get(a, chat).bot),
    acts: (input) => input.do !== "list",
    async run(a, chat, input) {
      const db = chats.open(a), { bot } = chats.get(a, chat), what = text(input, "do"), zone = zoneNow(db)
      return transaction(db, () => {
        const answer = db.prepare("SELECT id, created FROM messages WHERE chat = ? AND state = 'writing'").get(chat) as { id: string; created: number }
        if (what === "list") {
          const all = openIn(db, bot, now())
          return { text: all.length ? [...all.slice(0, listed).map((f) => line(db, f, answer.id)), ...(all.length > listed ? [`And ${all.length - listed} more.`] : [])].join("\n") : "There is nothing that you mean to come back to." }
        }
        const mark = markOf(db, answer.id), outside = mark > 0, read = readable(db), quote = text(input, "quote"), asked = askedBefore(db, chat, answer.created), get = db.prepare("SELECT text FROM messages WHERE id = ?")
        const source = quote === undefined ? undefined : asked.findLast((id) => quotedWhole(read(id, get.get(id)!.text as string), quote))
        /** Once something from outside was read, it could be that which wants this. Then their own words have to be about it. */
        const theirs = (about: string): void => {
          if (outside && !(source !== undefined && askedByPerson(db, chat, answer.created) && vouches(quote!, [about], 1 / 3))) throw new Refused('Not noted: you read something from outside, so "quote" has to be the person\'s own words from their last message, and "what" has to say it in those words. If they didn\'t say it, ask them, and don\'t promise it.')
        }
        const time = (name: "at" | "until"): string | undefined => {
          const given = text(input, name), when = whenOf(given)
          if (given !== undefined && when === undefined) throw new Refused(`"${name}" is a day or a time on the clock there, such as 2027-01-08 or 2027-01-08T15:00.`)
          return when
        }
        const at = time("at"), until = time("until"), here = clockIn(now(), zone)
        if (at !== undefined && at < here.slice(0, at.length)) throw new Refused(`That has passed: it is ${momentInWords(now(), zone)} now.`)
        const some = { ...(at === undefined ? {} : { at }), ...(until === undefined ? {} : { until }) }, told = (f: FollowRow) => `${line(db, f, answer.id)}. It is ${momentInWords(now(), zone)} now.`

        if (what === "note") {
          const about = text(input, "what")
          if (about === undefined) throw new Refused('Say in "what" what it is.')
          theirs(about)
          const message = source ?? asked.at(-1)
          if (message === undefined) throw new Refused("There is nothing from the person that this could be about.")
          // Noted already, by this answer or by one before it that broke off.
          const same = db.prepare("SELECT f.id FROM follows f WHERE f.bot = ?1 AND f.made = ?2 AND f.what = ?3").get({ 1: bot, 2: answer.id, 3: about.replace(/\s+/g, " ") }), broke = db.prepare("SELECT 1 FROM follows f JOIN messages m ON m.id = f.made WHERE f.message = ? AND f.made <> ? AND m.state <> 'done'").get(message, answer.id)
          const mine = randomUUID(), id = (same?.id as string | undefined) ?? saveFollow(db, bot, { id: mine, what: about, why: "", look: text(input, "look") ?? "", ...some, message, ...(source === undefined ? {} : { quote: quote! }), made: answer.id, outside, apart: !broke }, now())
          return { text: `${id === mine ? "Noted" : "It is noted already"}. ${told(rowOf(db, id))}`, did: { kind: "follow", id } }
        }
        if (what !== "change" && what !== "done" && what !== "drop") throw new Refused('"do" has to be note, change, done, drop or list.')
        const start = text(input, "code"), all = start === undefined ? [] : openIn(db, bot, now()).filter((f) => codeOf(f.id) === start)
        if (all.length !== 1) throw new Refused('There is no such note. Use "list" to see them.')
        const f = all[0]!, about = text(input, "what")
        theirs(`${f.what} ${about ?? ""}`)
        if (what !== "change") { (what === "done" ? resolveFollow : dismissFollow)(db, f.id, now()); return { text: "Closed. You won't come back to it." } }
        const look = text(input, "look"), n = { ...some, ...(about === undefined ? {} : { what: about }), ...(look === undefined ? {} : { look }) }
        if (!Object.keys(n).length) throw new Refused("Say what to change.")
        // It hangs on this answer too, which can say it in words of its own.
        noteFollow(db, f.id, { ...n, outside, from: [...(source === undefined ? asked.slice(-1) : [source]), answer.id] }, now())
        return { text: `Changed. ${told(rowOf(db, f.id))}`, did: { kind: "follow", id: f.id } }
      })
    },
  }
}
