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
/** The bot that a chat belongs to, and the one that it works for, if that is another. The server saves that when a task begins, and its helpers have the same. */
export const worksFor = (db: Db, chat: string) => db.prepare("SELECT c.bot, t.giver FROM chats c LEFT JOIN tasks t ON t.chat = c.id WHERE c.id = ?").get(chat) as { bot: string; giver: string | null } | undefined
/** A condition with one value, a bot: whether chat `c` is its own or has work that it handed over. */
export const ofBot = (c: string) => `? IN (${c}.bot, (SELECT giver FROM tasks WHERE chat = ${c}.id))`
/** The bots whose rights count in a chat: its own, and beside it the one that it works for, unless the person made an exception. `doer`: in work that this chat's bot hands to that one. */
export function whoseRights(db: Db, chat: string, of: Right, doer?: string): string[] {
  const own = worksFor(db, chat), w = own && doer !== undefined && doer !== own.bot ? { bot: doer, giver: own.bot } : own
  if (!w) return []
  return w.giver === null || db.prepare("SELECT 1 FROM exceptions WHERE giver = ? AND doer = ? AND of = ? AND back IS NULL").get(w.giver, w.bot, of) ? [w.bot] : [w.bot, w.giver]
}
/** Whether a chat may use the web, or its bot's browser. That browser has sign-ins which the bot that it works for never had, so the person is asked about it once for these two (Eric, 2027-01-01), see `askPair`. Their yes is about that alone and is no exception. */
export function bothMay(db: Db, chat: string, of: "web" | "browser"): boolean {
  const all = whoseRights(db, chat, of)
  return all.length > 0 && all.every((bot) => db.prepare(`SELECT ${of === "browser" ? "browser IS NOT 0" : of} AS may FROM bots WHERE id = ?`).get(bot)?.may === 1) // a bot has a browser unless its person said no
}
/** Whether another bot may do something for this chat's bot, by an exception, that a task has a use for: then a bot that may do none of it itself can still hand it over. */
export const mayHand = (db: Db, chat: string): boolean => !!db.prepare(`SELECT 1 FROM chats c JOIN exceptions h ON h.giver = c.bot AND h.back IS NULL JOIN bots b ON b.id = h.doer
  WHERE c.id = ? AND CASE h.of WHEN 'commands' THEN b.commands <> 'off' WHEN 'web' THEN b.web = 1 ELSE b.browser IS NOT 0 END LIMIT 1`).get(chat)
/** Saves which exception a chat used, so that the person sees it, also once that is taken back. */
export function useOf(db: Db, chat: string, of: Right): void {
  const w = worksFor(db, chat)
  if (w?.giver) db.prepare("INSERT OR IGNORE INTO exceptions_used (chat, exception) SELECT ?, id FROM exceptions WHERE giver = ? AND doer = ? AND of = ? AND back IS NULL").run(chat, w.giver, w.bot, of)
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
