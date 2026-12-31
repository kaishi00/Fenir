// What a person wrote about themselves, which all of their bots read, and the lines that a bot
// would like to have there or in its own personality. Only the person changes either: a
// suggestion does nothing until they agree.
import { randomUUID } from "node:crypto"
import { most, type Did, type Version } from "@fenir/protocol"
import type { Tool } from "./answers.ts"
import { alterBot, findBot, keep, textOf, unchanged, versionsOf, withoutSecret } from "./bots.ts"
import { showAgain, type Chats, type DidId } from "./chats.ts"
import { Refused } from "./commands.ts"
import { isAbout, leavesOpen } from "./memory/quotes.ts"
import { looksSecret } from "./memory/secrets.ts"
import { answersOne, notAsked } from "./memory/tools.ts"
import { NotFound, transaction, type Access, type Db } from "./storage.ts"

type Suggested = Extract<Did, { kind: "suggested" }>
export type Wish = { to: Suggested["to"]; line: string; replaces?: string }
type Row = { id: string; bot: string; chat: string; field: Suggested["to"]; line: string; replaces: string | null; answer: Suggested["answer"] }

export const profileOf = (db: Db): string => db.prepare("SELECT text FROM profile").get()!.text as string

/** A line without the mark of a list in front. */
const bare = (line: string) => line.replace(/^\s*(?:[-*•]\s+)?/, "").trim()
const at = (lines: string[], line: string) => lines.findIndex((l) => bare(l) === bare(line))
/** The text with a line in it once. Undefined if the one that it replaces isn't there. */
export function withLine(text: string, line: string, replaces: string | null): string | undefined {
  const lines = text ? text.split("\n") : [], old = replaces === null ? -1 : at(lines, replaces), there = at(lines, line)
  if (replaces !== null && old < 0) return undefined
  const like = (l: string) => /^\s*[-*•]\s+/.exec(l)?.[0] ?? ""
  if (old >= 0) lines.splice(old, 1, ...(there >= 0 && there !== old ? [] : [like(lines[old]!) + bare(line)]))
  else if (there < 0) lines.push(like(lines.findLast((l) => l.trim()) ?? "") + bare(line))
  return lines.join("\n")
}

const names = /\b(to|in|into|from|on) (my |your |the )?["“']?(about you|profile|personality)\b/i
/** Whether a message can be why a bot suggests this line. What only a page wants isn't put before the person, see outside.ts. */
const calls = (message: string, line: string) => isAbout(message, line) || leavesOpen(message, "remember") || names.test(message)

/** `tell`: says to a person's apps that the profile changed. */
export function openProfile(chats: Chats, tell: (person: string) => void, now: () => number = Date.now) {
  function put(db: Db, text: string, was?: string): boolean {
    const there = profileOf(db), next = textOf("profile", text)
    unchanged("profile", there, was, next)
    withoutSecret(next, there)
    keep(db, "profile", null, there, next, now())
    if (next !== there) db.prepare("UPDATE profile SET text = ?").run(next)
    return next !== there
  }
  const find = (db: Db, id: string) => db.prepare("SELECT * FROM suggestions WHERE id = ?").get(id) as Row | undefined
  const shown = (r: Row): Suggested => ({ kind: "suggested", id: r.id, to: r.field, line: r.line, replaces: r.replaces, answer: r.answer })
  const textIn = (db: Db, r: Pick<Row, "field" | "bot">) => (r.field === "profile" ? profileOf(db) : findBot(db, r.bot).personality)
  chats.showsDid("suggested", (a, id) => { const r = find(chats.open(a), id); return r && shown(r) })

  function lineOf(x: string): string {
    const line = bare(x.normalize("NFC").replace(/\s+/g, " "))
    if (!line) throw new Refused("There is nothing in this line.")
    if (line.length > most.line) throw new Refused(`One line has at most ${most.line} characters.`)
    return line
  }

  /** Saves what a chat's bot would like to have in a text, for the person to answer. Whoever calls this shows it in one of the chat's answers. */
  function suggest(a: Access, chat: string, { to, line: given, replaces }: Wish): DidId {
    const db = chats.open(a), { bot } = chats.get(a, chat), line = lineOf(given)
    if (looksSecret(line)) throw new Refused("This looks like a password, a key or a card number. It would go to the model with every message, so it can't be suggested.")
    const lines = textIn(db, { field: to, bot }).split("\n"), old = replaces === undefined ? undefined : lines[at(lines, replaces)]
    if (replaces !== undefined && (old === undefined || !bare(replaces))) throw new Refused("The line that this would replace isn't there.")
    if (at(lines, line) >= 0) throw new Refused("This line is there already.")
    // One that no message shows was saved just before the server stopped, and nobody could answer it.
    const before = (db.prepare("SELECT * FROM suggestions s WHERE bot = ? AND field = ? AND line = ? AND (answer = 'declined' OR (answer = 'open' AND EXISTS (SELECT 1 FROM messages m, json_each(m.did) WHERE m.chat = s.chat AND value ->> 'id' = s.id)))").all(bot, to, line) as Row[]).map((r) => r.answer)
    if (before.includes("declined")) throw new Refused("The person was asked about this line before and doesn't want it.")
    if (before.includes("open")) throw new Refused("The person has this suggestion already and hasn't answered it yet.")
    const id = randomUUID()
    db.prepare("INSERT INTO suggestions (id, bot, chat, field, line, replaces) VALUES (?, ?, ?, ?, ?, ?)").run(id, bot, chat, to, line, old === undefined ? null : bare(old))
    return { kind: "suggested", id }
  }

  return {
    get: (a: Access): string => profileOf(chats.open(a)),
    /** `was`: what was there when the person began to change it. */
    put(a: Access, text: string, was?: string): string {
      const db = chats.open(a)
      if (transaction(db, () => put(db, text, was))) tell(a.person)
      return profileOf(db)
    },
    versions: (a: Access): Version[] => versionsOf(chats.open(a), "profile", null),

    suggest,
    /**
     * The person's answer, which counts once: a second one gets the first. The line goes into the text as it is by then.
     * `line`: as they changed it. `anew`: it no longer has to replace anything. `missing`: what it would replace isn't there, so nothing was done.
     */
    answer(a: Access, id: string, o: { add: boolean; line?: string; anew?: boolean }): { suggestion: Suggested; text: string; missing?: true } {
      const db = chats.open(a)
      const { missing, profile } = transaction(db, () => {
        const r = find(db, id)
        if (!r) throw new NotFound()
        if (r.answer !== "open") return {}
        const line = o.line === undefined ? r.line : lineOf(o.line), replaces = o.anew ? null : r.replaces
        if (o.add) {
          const next = withLine(textIn(db, r), line, replaces)
          if (next === undefined) return { missing: true as const }
          if (r.field === "profile") put(db, next)
          else alterBot(db, r.bot, { personality: next }, now())
        }
        db.prepare("UPDATE suggestions SET answer = ?, line = ?, replaces = ? WHERE id = ?").run(o.add ? "added" : "declined", o.add ? line : r.line, replaces, id)
        showAgain(db, id)
        return { profile: o.add && r.field === "profile" }
      })
      chats.saved(a.space)
      if (profile) tell(a.person)
      const r = find(db, id)!
      return { suggestion: shown(r), text: textIn(db, r), ...(missing ? { missing } : {}) }
    },

    tool: {
      name: "suggest_change",
      description: "Suggests one line. It counts once they agree. personality is yours: for lasting wishes about how you talk. profile is for what all of their bots should know. What only you keep goes into remember.",
      input: {
        type: "object", required: ["to", "line"],
        properties: { to: { type: "string", enum: ["personality", "profile"] }, line: { type: "string", description: "One short sentence" }, replaces: { type: "string", description: "The line it replaces, word for word" } },
      },
      async run(a, chat, { to, line, replaces }) {
        if ((to !== "personality" && to !== "profile") || typeof line !== "string" || (replaces !== undefined && typeof replaces !== "string")) throw new Refused("`to` is personality or profile, and `line` is a text.")
        if (!answersOne(chats.open(a), chat, (m) => calls(m, line))) throw new Refused(notAsked)
        return { text: "The person sees this as a card now. Nothing is changed or added yet, and it counts only once they agree. So don't say that it's done.", did: suggest(a, chat, { to, line, ...(replaces === undefined ? {} : { replaces }) }) }
      },
    } satisfies Tool as Tool,
  }
}
export type Profile = ReturnType<typeof openProfile>
