// How a bot comes to its skills in a chat: a short list, the few that stand out
// for a message, those that the person picked, and a tool to look for others and
// to open one. However many there are, what a request holds of them before one is
// opened stays under one size.
import type { Tool } from "../answers.ts"
import type { Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import type { Meaning } from "../memory/meaning.ts"
import { model } from "../memory/model.ts"
import { sentFrom } from "../reader/summaries.ts"
import type { Access, Db } from "../storage.ts"
import { estimate } from "../tokens.ts"
import { closest, fitting } from "./find.ts"
import { fitsNow } from "./needs.ts"
import { hinted, lineOf, opened, perPart, type Picked, type SkillRef } from "./shown.ts"
import { filesIn, textOf, type Row } from "./store.ts"

/** Tokens that the tool, the list and what goes with the messages take together, at most, until the chat has a new summary (Eric, 2026-12-30). */
export const ceiling = 450
/** How many the list has: those that the bot uses most. No more, so that there is room to name others with a message, since a model that isn't shown a name hardly ever looks (scripts/stage3/skills-worth.ts). */
const listed = 3
/** Of those that a search finds, as many at once. The next ones come as its next part. */
const atOnce = 5, meaningMs = 150, stuckMs = 60_000
const main = "SKILL.md"
/**
 * `more`: whether there are others than those that the list names. A skill is worth its tokens for what a model can't know. Told to open one even if
 * it could do without, it read them for sorting a list too, and the answers were no better (scripts/stage3/skills-worth.ts).
 */
const heading = (more: boolean) => `# Your skills\n\nHow the person wants certain work done, and what you can't know about it. If one is for what they ask, and you would have to guess without it, open it with the tool skill. What you know how to do, just do.${more ? " You don't see all of them: look with find." : ""}`

const described = {
  name: "skill", description: "Your skills: finds and opens saved instructions for certain work.",
  input: { type: "object", properties: {
    do: { type: "string", enum: ["find", "open"] }, words: { type: "string", description: "To find: what the work is" }, name: { type: "string" },
    file: { type: "string", description: "One of its other files" }, part: { type: "integer" },
  }, required: ["do"] },
}

/** The answer that is being written in a chat, and from when on its messages are sent. */
export function writing(db: Db, chat: string): { id: string; start: number } {
  const id = db.prepare("SELECT id FROM messages WHERE chat = ? AND state = 'writing'").get(chat)?.id as string | undefined
  if (id === undefined) throw new Refused("This answer has ended.")
  return { id, start: sentFrom(db, id) }
}

/** What a test tries. `standsOut`: how much one has to, to go along with a message by itself, see find.ts. `heading`: what a bot is told about when to use them. */
export type Tried = { listed?: number; standsOut?: number; heading?: typeof heading }
/** `has`: the tools that Fenir has now, by name. */
export function openSkillUse(chats: Chats, has: () => ReadonlySet<string>, meaning?: Meaning, o: { now?: () => number; skills?: Tried; /** The tokens that the model of a chat has room for. */ roomOf?: (a: Access, chat: string) => number; /** Those that the answer being written there can still take in, also once its older steps are in short. */ could?: (a: Access, chat: string) => number } = {}) {
  const { now = Date.now } = o, { listed: mostListed = listed, standsOut, heading: says = heading } = o.skills ?? {}
  const from = "FROM skills s JOIN skill_bots b ON b.skill = s.id WHERE b.bot = ?1 AND s.off = 0"
  /** Those that a bot can use now, one at a time, since most of what asks needs only a few. Whoever stops early has to close it, as `take`, `some` and `find` do: an open one locks the database. `rest`: which of them, and in what order. */
  function* usable(db: Db, bot: string, rest = "", ...values: string[]): Generator<Row> {
    const tools = has()
    for (const s of db.prepare(`SELECT s.* ${from} ${rest}`).iterate(bot, ...values) as Iterable<Row>) if (fitsNow(JSON.parse(s.needs), tools).how !== "not-yet") yield s
  }
  /** The ones a bot is most likely to need first. */
  const byUse = "ORDER BY s.pinned DESC, (SELECT count(*) FROM skill_uses u WHERE u.skill = s.id AND u.bot = ?1) DESC, s.changed DESC, s.id"
  const those = (db: Db, bot: string, ids: string[]): Map<string, Row> => new Map(usable(db, bot, "AND s.id IN (SELECT value FROM json_each(?2))", JSON.stringify(ids)).map((r) => [r.id, r]))
  const toolSize = estimate(JSON.stringify(described))
  const textOfList = (rows: { name: string; description: string }[], more: boolean) => (rows.length || more ? [says(more), ...(rows.length ? [rows.map((r) => lineOf(r)).join("\n")] : [])].join("\n\n") : "")

  /** Which ones the list names. The same until the chat has another summary, since a provider reads all again when it changes. The first skill of a bot changes its tools anyway. */
  function listIn(db: Db, chat: string, bot: string, summary: string | null): string[] {
    const saved = db.prepare("SELECT summary, skills FROM skill_lists WHERE chat = ?").get(chat), had = saved && saved.summary === summary ? JSON.parse(saved.skills as string) as string[] : []
    if (had.length || !mostListed) return had
    const some: Row[] = []
    for (const r of usable(db, bot, byUse).take(mostListed)) if (toolSize + estimate(textOfList([...some, r], true)) <= ceiling) some.push(r)
    return some.map((r) => r.id)
  }
  const inList = (db: Db, chat: string, bot: string, summary: string | null): { rows: Row[]; text: string } => {
    const ids = listIn(db, chat, bot, summary), all = those(db, bot, ids), rows = ids.flatMap((id) => all.get(id) ?? [])
    return { rows, text: textOfList(rows, ids.length >= mostListed && usable(db, bot).some((r) => !ids.includes(r.id))) }
  }

  /** What the skills that a bot has mean, as far as that is known. */
  const meanings = (db: Db, bot: string) => db.prepare(`SELECT v.skill AS id, v.vector ${from.replace("WHERE", "JOIN skill_meanings v ON v.skill = s.id AND v.version = s.version AND v.model = ?2 WHERE")}`).all(bot, model).map((r) => ({ id: r.id as string, vector: new Float32Array(new Uint8Array(r.vector as Uint8Array).buffer) }))
  const dbs = new Map<string, Db>(), filling = new Set<string>()
  /** Works out what a person's skills mean, one after another. Nobody waits for it. */
  async function fill(space: string): Promise<void> {
    if (!meaning?.ready() || filling.has(space)) return
    filling.add(space)
    const failed: string[] = []
    try {
      for (let db = dbs.get(space); db?.isOpen && meaning.ready();) {
        const s = db.prepare("SELECT id, name, description, version FROM skills s WHERE id NOT IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM skill_meanings WHERE skill = s.id AND version = s.version AND model = ?) LIMIT 1").get(JSON.stringify(failed), model) as Pick<Row, "id" | "name" | "description" | "version"> | undefined
        if (!s) return
        try {
          const vector = await meaning.of(`${s.name.replaceAll("-", " ")}. ${s.description}`.slice(0, 600), AbortSignal.timeout(stuckMs))
          // It can have been deleted meanwhile. One that was changed is read again.
          if (db.isOpen) db.prepare("INSERT OR REPLACE INTO skill_meanings (skill, version, model, vector) SELECT id, ?, ?, ? FROM skills WHERE id = ?").run(s.version, model, new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength), s.id)
        } catch (e) {
          failed.push(s.id)
          if ((e as Error).name === "TimeoutError") meaning.stuck()
          else if (db.isOpen) console.error(`What a skill means couldn't be worked out: ${(e as Error).name}`)
        }
      }
    } finally { filling.delete(space) }
  }
  meaning?.onReady(() => { for (const space of dbs.keys()) void fill(space) })
  chats.onOpen((db, space) => { dbs.set(space, db); setImmediate(() => void fill(space)) })

  /** What was given of skills in a chat. `now`: only what its model still has, and not what is in short by now. */
  const refsIn = (db: Db, chat: string, start: number, now: boolean): SkillRef[] =>
    db.prepare("SELECT p.skill FROM parts p JOIN messages m ON m.id = p.message LEFT JOIN shorter s ON s.message = m.id WHERE m.chat = ? AND m.created >= ? AND p.skill IS NOT NULL AND (? OR p.nr > coalesce(s.upto, 0))").all(chat, start, Number(!now)).map((r) => JSON.parse(r.skill as string) as SkillRef)
  /** How long the beginning was that went along with a message for which the person picked it. */
  const pickedIn = (db: Db, chat: string, start: number, skill: string): number[] =>
    db.prepare("SELECT s.per FROM skill_picks s JOIN messages m ON m.id = s.message WHERE m.chat = ? AND m.created >= ? AND s.skill = ? AND s.per > 0").all(chat, start, skill).map((r) => r.per as number)
  const room = (a: Access, chat: string) => o.roomOf?.(a, chat) ?? Infinity

  function open(a: Access, chat: string, input: Record<string, unknown>): { text: string; skill: SkillRef } {
    const db = chats.open(a), { bot } = chats.get(a, chat), name = typeof input.name === "string" ? input.name.trim() : "", path = typeof input.file === "string" && input.file ? input.file : main, part = Number.isSafeInteger(input.part) ? input.part as number : 1
    const same = (x: string) => x.normalize("NFC").toLowerCase(), s = usable(db, bot).find((r) => same(r.name) === same(name))
    if (!s) throw new Refused("You have no skill of this name. Look for one with find.")
    const file = filesIn(db, s.id, s.version).find((f) => f.path === path)
    if (!file) throw new Refused("This skill has no such file.")
    if (textOf(file.data) === undefined) throw new Refused("This file isn't a text, so you can't read it.")
    const per = perPart(room(a, chat)), text = opened(db, s.id, path, part, per)
    if (text === undefined) throw new Refused("This has no such part.")
    const now_ = writing(db, chat), ref: SkillRef = { open: s.id, path, part, size: estimate(text), ...(per === perPart(Infinity) ? {} : { per }), version: s.version }
    const picked = path === main && part === 1 && pickedIn(db, chat, now_.start, s.id).includes(per)
    if (picked || refsIn(db, chat, now_.start, true).some((r) => "open" in r && r.open === s.id && r.path === path && r.part === part && r.per === ref.per)) throw new Refused("This is open in this chat already. Follow it from there.")
    // Only what is measured counts, and no number of skills: what comes next has to fit beside the last round, and what is older can be put in short.
    if (ref.size > (o.could?.(a, chat) ?? Infinity)) throw new Refused("There is no room for this beside what you just got. Work with that first, and open this again in a later step. If it still doesn't fit then, tell the person: a model with more room can take it.")
    if (path === main && part === 1) used(db, s, bot, "bot")
    return { text: `Opened ${s.name}.`, skill: ref }
  }
  const used = (db: Db, s: Pick<Row, "id" | "tokens">, bot: string, by: "person" | "bot") => { db.prepare("INSERT INTO skill_uses (skill, bot, at, tokens, by) VALUES (?, ?, ?, ?, ?)").run(s.id, bot, now(), s.tokens, by) }
  async function find(a: Access, chat: string, words: unknown, part: number): Promise<{ text: string; skill?: SkillRef }> {
    if (typeof words !== "string" || !words.trim()) throw new Refused('Say in "words" what the work is.')
    const vector = await meaning?.of(words, AbortSignal.timeout(2000)).catch(() => undefined), db = chats.open(a), { bot } = chats.get(a, chat), known = new Map(meanings(db, bot).map((m) => [m.id, m.vector]))
    const found = closest(db, usable(db, bot).map(({ id, name, description }) => ({ id, name, description, vector: known.get(id) })).toArray(), words, vector).map((s) => s.id), now = found.slice((part - 1) * atOnce, part * atOnce)
    if (found.length && !now.length) return { text: "There are no more of them." }
    return found.length ? { text: "Looked for skills.", skill: { found: now, ...(found.length > part * atOnce ? { next: part + 1 } : {}) } } : { text: "No skill of yours stands out for that. Look with other words if you know that there is one, or do it without." }
  }

  const tool: Tool = {
    ...described, work: "too", reads: true,
    there: (a, chat) => usable(chats.open(a), chats.get(a, chat).bot).some(() => true),
    async run(a, chat, input) {
      if (input.do === "find") return find(a, chat, input.words, Number.isSafeInteger(input.part) && (input.part as number) > 0 ? input.part as number : 1)
      if (input.do !== "open") throw new Refused('"do" is find or open.')
      const { skill, ...given } = open(a, chat, input)
      return { ...given, skill, did: { kind: "skill", id: (skill as { open: string }).open } }
    },
  }
  /** Those that a chat has the instructions of, from then on: opened, picked by the person, or saved in it. Also one that is only named with their message. */
  const openIn = (db: Db, chat: string, start: number): string[] => [
    ...refsIn(db, chat, start, true).flatMap((ref) => ("open" in ref ? [ref.open] : "saved" in ref ? [ref.saved] : [])),
    ...db.prepare("SELECT s.skill FROM skill_picks s JOIN messages m ON m.id = s.message WHERE m.chat = ? AND m.created >= ? AND s.skill IS NOT NULL").all(chat, start).map((r) => r.skill as string),
  ]

  return {
    tool, meanings,
    /** Whether the chat has read all of its instructions: it wrote them itself, or each part was opened, also if some are in short by now, since a model with little room never has all of a long one at once. The person's pick gives the first. */
    isRead(db: Db, chat: string, start: number, skill: string): boolean {
      const refs = refsIn(db, chat, start, true), version = db.prepare("SELECT version FROM skills WHERE id = ?").get(skill)?.version, usual = perPart(Infinity)
      if (refs.some((r) => "saved" in r && r.saved === skill)) return true
      // Another model can have read it in parts of another length. Those of one length have to be all of it.
      const has = new Map<number, Set<number>>(), got = (per: number, part: number) => { has.set(per, (has.get(per) ?? new Set()).add(part)) }
      // What it still has is always the newest text. What is in short by now counts only if it was of that.
      for (const r of [...refs, ...refsIn(db, chat, start, false).filter((r) => "open" in r && r.version === version)]) if ("open" in r && r.open === skill && r.path === main) got(r.per ?? usual, r.part)
      for (const per of pickedIn(db, chat, start, skill)) got(per, 1)
      return has.entries().some(([per, parts]) => { for (let part = 1; opened(db, skill, main, part, per) !== undefined; part++) if (!parts.has(part)) return false; return true })
    },
    /** What a request says of them before the summary that it begins with. */
    list: (a: Access, chat: string) => (summary: string | null): string => { const db = chats.open(a); return inList(db, chat, chats.get(a, chat).bot, summary).text },
    /** Once a request has gone out with it. In the caller's transaction. */
    keepList(db: Db, chat: string, summary: string | null): void {
      const ids = listIn(db, chat, db.prepare("SELECT bot FROM chats WHERE id = ?").get(chat)!.bot as string, summary)
      db.prepare("INSERT INTO skill_lists (chat, summary, skills) VALUES (?, ?, ?) ON CONFLICT (chat) DO UPDATE SET summary = excluded.summary, skills = excluded.skills WHERE summary IS NOT excluded.summary OR skills <> excluded.skills").run(chat, summary, JSON.stringify(ids))
    },
    /** The same, for what it had of the skills that the person picked. What it no longer had of a message before that can be opened again. */
    keepPicked(db: Db, chat: string, all: Picked[]): void {
      db.prepare("UPDATE skill_picks SET per = NULL WHERE per IS NOT NULL AND message IN (SELECT id FROM messages WHERE chat = ?)").run(chat)
      for (const { message, per, nrs, named } of all) db.prepare("UPDATE skill_picks SET per = ? WHERE message = ? AND (? OR nr IN (SELECT value FROM json_each(?)))").run(named ? 0 : per, message, Number(named ?? false), JSON.stringify(nrs))
    },
    /** What stands out for a text, for `hint`. Undefined if all that the bot has are in the list, or nothing could say it in time. */
    before(a: Access, chat: string, text: string): (() => Promise<string[]>) | undefined {
      const db = chats.open(a), { bot } = chats.get(a, chat)
      if (!meaning?.ready() || Number(db.prepare(`SELECT count(*) AS n ${from}`).get(bot)!.n) <= mostListed) return undefined
      return async () => {
        const vector = await meaning.of(text, AbortSignal.timeout(meaningMs)).catch(() => undefined), now = chats.open(a)
        return vector ? fitting(meanings(now, bot), vector, standsOut) : []
      }
    },
    /** Saves with a message the skills that stand out for it, as far as there is room. `start`: from when on the chat's messages are sent. In the caller's transaction. */
    hint(db: Db, chat: string, message: string, ids: string[], start: number, summary: string | null): void {
      db.prepare("DELETE FROM skill_hints WHERE message = ?").run(message)
      if (!ids.length) return
      const before = db.prepare("SELECT h.message, h.skill FROM skill_hints h JOIN messages m ON m.id = h.message WHERE m.chat = ? AND m.created >= ?").all(chat, start) as { message: string; skill: string }[]
      const { bot } = db.prepare("SELECT bot FROM chats WHERE id = ?").get(chat) as { bot: string }, all = those(db, bot, [...ids, ...before.map((h) => h.skill)]), list = inList(db, chat, bot, summary)
      const has = new Set([...list.rows.map((r) => r.id), ...before.map((h) => h.skill), ...openIn(db, chat, start)])
      const line = (id: string) => { const r = all.get(id); return r ? `\n${lineOf(r)}` : "" }
      let size = toolSize + estimate(list.text) + new Set(before.map((h) => h.message)).size * estimate(hinted) + before.reduce((n, h) => n + estimate(line(h.skill)), 0) + estimate(hinted), nr = 0
      for (const id of ids) {
        if (has.has(id) || !all.has(id) || size + estimate(line(id)) > ceiling) continue
        size += estimate(line(id))
        db.prepare("INSERT INTO skill_hints (message, nr, skill) VALUES (?, ?, ?)").run(message, nr++, id)
      }
    },
    /** Saves with a message what the person picked for it. In the caller's transaction. `waited`: the message waited, and one that was deleted or turned off since holds up nothing. */
    pick(db: Db, chat: string, message: string, ids: string[], waited = false): void {
      const { bot } = db.prepare("SELECT bot FROM chats WHERE id = ?").get(chat) as { bot: string }
      for (const [nr, id] of [...new Set(ids)].entries()) {
        const s = db.prepare("SELECT s.id, s.tokens FROM skills s JOIN skill_bots b ON b.skill = s.id WHERE s.id = ? AND b.bot = ? AND s.off = 0").get(id, bot) as Pick<Row, "id" | "tokens"> | undefined
        if (!s && !waited) throw new Refused("This bot doesn't have that skill, or it is turned off.")
        db.prepare("INSERT INTO skill_picks (message, nr, skill) VALUES (?, ?, ?)").run(message, nr, s ? id : null)
        if (s) used(db, s, bot, "person")
      }
    },
    /** A person's skills have changed. */
    changed: (a: Access): void => { setImmediate(() => void fill(a.space)) },
  }
}
export type SkillUse = ReturnType<typeof openSkillUse>
