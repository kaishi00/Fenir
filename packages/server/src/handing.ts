// Work that one bot hands to another one of the same person. The other does it with its own
// model and skills, in a task that belongs to the first one's chat, and may do only what both
// may, unless the person allowed more. What each may do is looked up at every use, so a right
// that is taken from either counts at once. Nothing that a model writes makes an exception.
import { randomUUID } from "node:crypto"
import { handedRights, type Exception } from "@fenir/protocol"
import { findBot } from "./bots.ts"
import type { Chats } from "./chats.ts"
import { Refused } from "./commands.ts"
import { NotFound, transaction, type Access, type Db } from "./storage.ts"

type Right = Exception["of"]
/** The bot that a chat belongs to, and those that it works for, if those are others. The server saves that when a task begins, and its helpers have the same. Elsewhere it is so for one answer, until the next one begins, see `beginsFor`. `message`: the answer that it is about, if that isn't the last one, or null for what the bot does by itself. `giver`: the first of them. */
export function worksFor(db: Db, chat: string, message?: string | null): { bot: string; giver: string | null; givers: string[]; /** Only its last answer does. */ once: boolean } | undefined {
  const c = db.prepare("SELECT c.bot, t.giver, t.chat IS NOT NULL AS task FROM chats c LEFT JOIN tasks t ON t.chat = c.id WHERE c.id = ?").get(chat) as { bot: string; giver: string | null; task: number } | undefined
  if (!c) return undefined
  const more = c.task ? db.prepare("SELECT giver FROM works_for WHERE chat = ? ORDER BY rowid").all(chat) : message === null ? [] : message !== undefined ? db.prepare("SELECT giver FROM works_for WHERE message = ? ORDER BY rowid").all(message) : db.prepare("SELECT giver FROM works_for WHERE message = (SELECT id FROM messages WHERE chat = ? AND sender = 'model' ORDER BY created DESC LIMIT 1) ORDER BY rowid").all(chat)
  const givers = [...new Set([...(c.giver === null ? [] : [c.giver]), ...more.map((r) => r.giver as string)])].filter((g) => g !== c.bot)
  return { bot: c.bot, giver: givers[0] ?? null, givers, once: !c.task && givers.length > 0 }
}
/** For whom an answer was, or a task. */
export const giversOf = (db: Db, message: string): string[] => { const c = db.prepare("SELECT m.chat, t.chat IS NOT NULL AS task FROM messages m LEFT JOIN tasks t ON t.chat = m.chat WHERE m.id = ?").get(message); return !c ? [] : c.task ? worksFor(db, c.chat as string)?.givers ?? [] : db.prepare("SELECT giver FROM works_for WHERE message = ? ORDER BY rowid").all(message).map((r) => r.giver as string) }
const forMessage = (db: Db, message: string, giver: string) => { db.prepare("INSERT OR IGNORE INTO works_for (giver, message) VALUES (?, ?)").run(giver, message) }
/** A task, or a run, works for these too. */
export const taskFor = (db: Db, chat: string, givers: string[]): void => { for (const g of givers) db.prepare("INSERT OR IGNORE INTO works_for (giver, chat) VALUES (?, ?)").run(g, chat) }
/** How a question to the person begins, with all that the work is for. */
export function forWhom(db: Db, chat: string): string {
  const names = (worksFor(db, chat)?.givers ?? []).map((g) => (db.prepare("SELECT name FROM bots WHERE id = ?").get(g)?.name ?? "a bot that is deleted") as string)
  return names.length ? `For ${names.join(" and ")}, ` : ""
}
/** Fenir gives a bot something of another one to act on. */
export const gives = (db: Db, message: string, giver: string): void => forMessage(db, message, giver)
/** An answer that begins is for the bots whose results woke it, and one that goes on with tasks of such an answer is too. What the person writes is for its own bot again. In the caller's transaction, once the answer is there. */
export function beginsFor(db: Db, chat: string, answer: string): void {
  const woke = db.prepare(`SELECT id, sender, iif(card ->> 'kind' = 'then', card ->> 'group', NULL) AS began FROM messages WHERE chat = ?1 AND (sender = 'person' OR wakes = 1) AND created < (SELECT created FROM messages WHERE id = ?2)
    AND created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'model' AND state = 'done'), 0) ORDER BY created DESC`).all({ 1: chat, 2: answer }) as { id: string; sender: string; began: string | null }[]
  if (woke[0]?.sender !== "fenir") return
  for (const m of woke) for (const of of [m.id, ...(m.began === null ? [] : [m.began])]) for (const r of db.prepare("SELECT giver FROM works_for WHERE message = ?").all(of)) forMessage(db, answer, r.giver as string)
}
/** A condition with one value, a bot: whether chat `c` is its own or has work that it handed over. `m`: the ID of a message there, which can be for it alone. */
export const ofBot = (c: string, m?: string) => `? IN (SELECT ${c}.bot UNION ALL SELECT giver FROM tasks WHERE chat = ${c}.id UNION ALL SELECT giver FROM works_for WHERE chat = ${c}.id${m === undefined ? "" : ` UNION ALL SELECT giver FROM works_for WHERE message = ${m}`})`
/** The bots whose rights count in a chat: its own, and beside it the one that it works for, unless the person made an exception. `doer`: in work that this chat's bot hands to that one. */
export function whoseRights(db: Db, chat: string, of: Right, doer?: string, message?: string | null): string[] {
  const own = worksFor(db, chat, message), w = own && doer !== undefined && doer !== own.bot ? { bot: doer, givers: [own.bot, ...own.givers.filter((g) => g !== doer)] } : own
  if (!w) return []
  const but = db.prepare("SELECT 1 FROM exceptions WHERE giver = ? AND doer = ? AND of = ? AND back IS NULL")
  return [w.bot, ...w.givers.filter((g) => !but.get(g, w.bot, of))]
}
/** Whether a chat may use the web, or its bot's browser. That browser has sign-ins which the bot that it works for never had, so the person is asked about it once for these two (Eric, 2027-01-01), see `askPair`. Their yes is about that alone and is no exception. */
export function bothMay(db: Db, chat: string, of: "web" | "browser", message?: string | null): boolean {
  const all = whoseRights(db, chat, of, undefined, message)
  return all.length > 0 && all.every((bot) => db.prepare(`SELECT ${of === "browser" ? "browser IS NOT 0" : of} AS may FROM bots WHERE id = ?`).get(bot)?.may === 1) // a bot has a browser unless its person said no
}
/** Whether another bot may do something for this chat's bot, by an exception, that a task has a use for: then a bot that may do none of it itself can still hand it over. */
export const mayHand = (db: Db, chat: string): boolean => !!db.prepare(`SELECT 1 FROM chats c JOIN exceptions h ON h.giver = c.bot AND h.back IS NULL JOIN bots b ON b.id = h.doer
  WHERE c.id = ? AND CASE h.of WHEN 'commands' THEN b.commands <> 'off' WHEN 'web' THEN b.web = 1 ELSE b.browser IS NOT 0 END LIMIT 1`).get(chat)
/** Saves which exception a chat used, so that the person sees it, also once that is taken back. */
export function useOf(db: Db, chat: string, of: Right): void {
  const w = worksFor(db, chat)
  for (const giver of w?.givers ?? []) db.prepare("INSERT OR IGNORE INTO exceptions_used (chat, exception) SELECT ?, id FROM exceptions WHERE giver = ? AND doer = ? AND of = ? AND back IS NULL").run(chat, giver, w!.bot, of)
}

/** Gives a chat these files of another bot, with what can be read of them. A picture has nothing to read, and is still a file that it can use. */
export function handFiles(db: Db, to: string, files: string[]): void {
  for (const file of files) db.prepare("INSERT OR IGNORE INTO handed_files (chat, file) SELECT ?, id FROM files WHERE id = ?").run(to, file)
  handText(db, to, files)
}
/** Lets a chat read these texts of another bot, and no other chat of its own. The caller knows that whoever names them may read them. */
export function handText(db: Db, to: string, texts: string[]): void {
  for (const long of texts) db.prepare("INSERT OR IGNORE INTO handed (chat, long) SELECT c.id, l.id FROM chats c JOIN long l ON l.id = ? AND l.bot <> c.bot WHERE c.id = ?").run(long, to)
}

export function openHanding(chats: Chats, now: () => number = Date.now) {
  const shown = (r: Record<string, unknown>): Exception => ({ id: r.id as string, giver: r.giver as string, doer: r.doer as string, of: r.of as Right, at: r.at as number })
  return {
    /** Those that count now, the oldest first. */
    list: (a: Access): Exception[] => chats.open(a).prepare("SELECT * FROM exceptions WHERE back IS NULL ORDER BY at, rowid").all().map(shown),
    /** The person lets one bot do for another what it may do itself, though the other may not. The same twice is one. */
    allow(a: Access, giver: string, doer: string, of: Right): Exception {
      const db = chats.open(a)
      if (!handedRights.includes(of)) throw new Refused("That can't be allowed.")
      findBot(db, giver)
      findBot(db, doer)
      if (giver === doer) throw new Refused("Choose two different bots.")
      return transaction(db, () => {
        const has = () => db.prepare("SELECT * FROM exceptions WHERE giver = ? AND doer = ? AND of = ? AND back IS NULL").get(giver, doer, of)
        if (!has()) db.prepare("INSERT INTO exceptions (id, giver, doer, of, at) VALUES (?, ?, ?, ?, ?)").run(randomUUID(), giver, doer, of, now())
        return shown(has()!)
      })
    },
    /** It counts no more from the next use on. */
    takeBack(a: Access, id: string): void {
      if (!chats.open(a).prepare("UPDATE exceptions SET back = coalesce(back, ?) WHERE id = ?").run(now(), id).changes) throw new NotFound()
    },
  }
}
export type HandingOf = ReturnType<typeof openHanding>
