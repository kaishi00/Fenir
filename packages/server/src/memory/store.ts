// What each bot remembers. Every function takes an Access and a bot, and the bot
// is a condition in every query, so nothing here can reach what another bot
// has. A memory is never changed: a correction is a new one, and the old one
// becomes its history.
import { randomUUID } from "node:crypto"
import { isId } from "@fenir/protocol"
import type { Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { emptyLog, NotFound, transaction, type Access, type Db, type Server } from "../storage.ts"
import { estimate } from "../tokens.ts"
import { changedSince, give, shown } from "./given.ts"
import { idOf } from "./lines.ts"
import { indexFirst, indexSome } from "./queue.ts"
import { quoted } from "./quotes.ts"
import { columns, ranked, rowOf, type Kept, type MemoryRow } from "./rank.ts"
import { openSearch, type Passage } from "./search.ts"
import { looksSecret } from "./secrets.ts"
import { wordsOf } from "./words.ts"

export type { MemoryRow } from "./rank.ts"

export type NewMemory = {
  /** An app makes it, so that asking again saves nothing twice. */
  id?: string
  /** One fact with its condition: "Prefers Muse for casual chat". */
  text: string
  /** Whether the person said it, or it was concluded from what they said. */
  basis: "said" | "noticed"
  chat?: string; message?: string; quote?: string
  about?: number; applies?: string
}
/** What a model says it noticed, unchecked. `replaces`: the codes of memories that it was given. */
export type Noticed = { text: string; quote: string; message: string; basis?: NewMemory["basis"]; applies?: string; about?: number; replaces?: string[]; change?: string }
/** One that was replaced, and the person's words that did it. */
export type Replaced = MemoryRow & { replaced: number; change: string | null }
export type Added = { memory: MemoryRow; similar: MemoryRow[] }
/** `now`: what replaced something that was said there. */
export type Found = { memories: MemoryRow[]; passages: (Passage & { now?: MemoryRow })[] }

const longest = 300, mostSimilar = 5, mostFound = 10
/** Beside its text, each takes a date and a line of its own. */
const around = 8
/** How long everything else goes first between two stretches of indexing. */
const restMs = 20

/** `changed`: called after what a person's bots remember has changed. */
export function openMemory(server: Server, chats: Chats, now: () => number = Date.now, changed: (person: string) => void = () => {}) {
  const search = openSearch()

  /** The person's database, once the bot is known to be theirs. */
  function open(a: Access, bot: string): Db {
    chats.bot(a, bot)
    return chats.open(a)
  }
  const get = (db: Db, bot: string, id: string) => db.prepare(`SELECT nr, ${columns}, replaced_by FROM memories WHERE id = ? AND bot = ?`).get(id, bot) as Kept & { replaced_by: string | null } | undefined

  /** The memory that an app's ID stands for. */
  const meant = (db: Db, id: string): string => (db.prepare("SELECT memory FROM asked_as WHERE id = ?").get(id)?.memory ?? id) as string
  const same = (there: MemoryRow, text: string, m: NewMemory) => there.text === text && there.applies === (m.applies ?? null) && there.about === (m.about ?? null)

  function check(db: Db, bot: string, m: NewMemory, change?: string): string {
    const line = (t: string) => t.normalize("NFC").replace(/\s+/g, " ").trim(), text = line(m.text)
    if (m.id !== undefined && !isId(m.id)) throw new Refused("This isn't an ID.")
    if (m.id !== undefined && db.prepare("SELECT 1 FROM forgotten WHERE id = ?").get(meant(db, m.id))) throw new Refused("This was forgotten.")
    if (!text) throw new Refused("There is nothing to remember.")
    if (text.length > longest) throw new Refused(`A memory is one fact of at most ${longest} characters.`)
    if ([m.text, m.quote, m.applies, change].some((t) => t && (looksSecret(t) || looksSecret(line(t))))) throw new Refused("This looks like a password, a key, a card number or a recovery code. Fenir doesn't remember those. A password manager keeps them safe.")
    const there = m.id === undefined ? undefined : get(db, bot, meant(db, m.id))
    if (there && same(there, text, m)) return text // asked again. Its chat can be gone since
    if (m.message !== undefined && m.chat === undefined) throw new Error("A message without its chat")
    if (m.chat !== undefined && !db.prepare("SELECT 1 FROM chats WHERE id = ? AND bot = ?").get(m.chat, bot)) throw new NotFound()
    if (m.message !== undefined && !db.prepare("SELECT 1 FROM messages WHERE id = ? AND chat = ?").get(m.message, m.chat!)) throw new NotFound()
    return text
  }
  /** Saves one, unless it is there already. */
  function insert(db: Db, bot: string, text: string, m: NewMemory): MemoryRow {
    const id = m.id === undefined ? undefined : meant(db, m.id)
    if (id !== undefined && db.prepare("SELECT 1 FROM memories WHERE id = ?").get(id)) {
      const there = get(db, bot, id)
      if (!there || !same(there, text, m)) throw new Refused("Another memory already has this ID.")
      const { replaced_by: _, ...row } = there
      return rowOf(row)
    }
    const from = [m.basis, m.chat ?? null, m.message ?? null, m.quote ?? null] as const
    const known = db.prepare(`SELECT nr, ${columns} FROM memories WHERE bot = ? AND text = ? AND about IS ? AND applies IS ? AND replaced_by IS NULL`).get(bot, text, m.about ?? null, m.applies ?? null) as Kept | undefined
    if (known) {
      if (m.id !== undefined) db.prepare("INSERT INTO asked_as (id, memory) VALUES (?, ?)").run(m.id, known.id)
      if (known.basis === "said" || m.basis === "noticed") return rowOf(known)
      return rowOf(db.prepare(`UPDATE memories SET basis = ?, chat = ?, message = ?, quote = ? WHERE nr = ? RETURNING nr, ${columns}`).get(...from, known.nr) as Kept)
    }
    return rowOf(db.prepare(`INSERT INTO memories (id, bot, text, basis, chat, message, quote, created, about, applies) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING nr, ${columns}`)
      .get(m.id ?? randomUUID(), bot, text, ...from, now(), m.about ?? null, m.applies ?? null) as Kept)
  }

  /** Puts one in the place of others. In the caller's transaction. */
  function correct(db: Db, bot: string, named: string[], m: NewMemory, change: string): MemoryRow {
    const text = check(db, bot, m, change), old = [...new Set(named.map((id) => meant(db, id)))]
    if (!old.length || !change.trim()) throw new Refused("A correction names what it replaces, and the words that say so.")
    const there = m.id === undefined ? undefined : get(db, bot, meant(db, m.id))
    // Asked again because no answer came. Any other use of an ID that is taken would tie two histories together.
    if (there && same(there, text, m) && old.every((id) => get(db, bot, id)?.replaced_by === there.id)) return insert(db, bot, text, m)
    if (there) throw new Refused("Another memory already has this ID.")
    for (const id of old) {
      const o = get(db, bot, id)
      if (!o) throw new NotFound()
      if (o.replaced_by !== null) throw new Refused("This was already corrected.")
      if (o.basis === "said" && m.basis === "noticed") throw new Refused("What a person said isn't replaced by something that was only noticed.")
      if (same(o, text, m)) throw new Refused("This is what is remembered already.")
    }
    const memory = insert(db, bot, text, m)
    for (const id of old) db.prepare("UPDATE memories SET replaced_by = ?, replaced = ?, change = ?, change_chat = ? WHERE id = ?").run(memory.id, now(), change, m.chat ?? null, id)
    return memory
  }

  /** By space. */
  const dbs = new Map<string, Db>(), timers = new Map<string, NodeJS.Timeout>()
  /** Indexes what waits, beside everything else. */
  function later(space: string): void {
    const db = dbs.get(space)
    if (!db || timers.has(space)) return
    timers.set(space, setTimeout(() => {
      timers.delete(space)
      if (db.isOpen && !indexSome(db)) later(space)
    }, restMs).unref())
  }
  chats.onOpen((db, space) => { dbs.set(space, db); later(space); emptyLog(db) }) // it may have stopped before either was done
  chats.onChange(later)

  return {
    /** Keeps what is there. `similar`: what else is about this, for whoever has to tell a correction from something new. */
    add(a: Access, bot: string, m: NewMemory): Added {
      const db = open(a, bot), text = check(db, bot, m), memory = transaction(db, () => insert(db, bot, text, m))
      changed(a.person)
      return { memory, similar: ranked(db, bot, text).filter((s) => s.id !== memory.id).slice(0, mostSimilar) }
    },
    /** Puts one in the place of others, which are named one by one. `change`: the person's words that say so. */
    replace(a: Access, bot: string, named: string[], m: NewMemory, change: string): MemoryRow {
      const db = open(a, bot), memory = transaction(db, () => correct(db, bot, named, m, change))
      changed(a.person)
      return memory
    },
    /** What it replaced, and what that had replaced, the last first. */
    history(a: Access, bot: string, named: string): Replaced[] {
      const db = open(a, bot), id = meant(db, named)
      if (!get(db, bot, id)) throw new NotFound()
      return db.prepare(`WITH RECURSIVE old (id) AS (SELECT id FROM memories WHERE replaced_by = ?1 UNION SELECT m.id FROM memories m JOIN old ON m.replaced_by = old.id)
        SELECT ${columns}, replaced, change FROM memories WHERE id IN old AND bot = ?2 ORDER BY replaced DESC, nr DESC`).all({ 1: id, 2: bot }).map((r) => ({ ...r }) as Replaced)
    },
    /** With their history. How many of those that were named were there. */
    forget(a: Access, bot: string, ids: string[]): number {
      const db = open(a, bot)
      const count = transaction(db, () => {
        const there = [...new Set(ids.map((id) => meant(db, id)))].filter((id) => get(db, bot, id))
        for (const id of there) db.prepare("WITH RECURSIVE old (id) AS (VALUES (?1) UNION SELECT m.id FROM memories m JOIN old ON m.replaced_by = old.id) DELETE FROM memories WHERE id IN old AND bot = ?2").run({ 1: id, 2: bot })
        return there.length
      })
      if (count) { emptyLog(db); changed(a.person) }
      return count
    },
    /** What is remembered about a text, as much as `tokens` hold. */
    find(a: Access, bot: string, text: string, tokens: number): MemoryRow[] {
      let left = tokens
      return ranked(open(a, bot), bot, text).filter((m) => {
        const size = estimate(m.text) + around
        if (size > left) return false
        left -= size
        return true
      })
    },
    /** That, and passages of this bot's old messages, which another thread looks for. */
    async search(a: Access, bot: string, text: string): Promise<Found> {
      const words = wordsOf(text)
      const at = open(a, bot)
      transaction(at, () => indexFirst(at, bot)) // what was said just now. The rest follows by itself
      const passages = words.length ? await search.passages(server.fileOf(a), bot, words) : []
      // As it is now: meanwhile the person may have lost access, or deleted or forgotten something.
      const db = open(a, bot), there = db.prepare("SELECT 1 FROM indexed i JOIN messages m ON m.id = i.message WHERE i.message = ? AND m.chat = ?")
      return { memories: ranked(db, bot, text).slice(0, mostFound), passages: passages.filter((p) => there.get(p.message, p.chat)).map((p) => { const now = changedSince(db, bot, p.message); return now ? { ...p, now } : p }) }
    },
    /**
     * Saves what a model noticed in old messages, each only if the person's own words are in the message it names. One that
     * can't be confirmed is left out by itself. `shown`: the memories that the model was given. In the caller's transaction,
     * since what was read is marked with it.
     */
    notice(a: Access, bot: string, { shown, found }: { shown: string[]; found: Noticed[] }): MemoryRow[] {
      const db = open(a, bot), known = new Map(shown.map((id) => [id.slice(0, 8), id])), saved: MemoryRow[] = []
      const get = db.prepare("SELECT m.chat, m.text FROM messages m JOIN chats c ON c.id = m.chat WHERE m.id = ? AND c.bot = ? AND m.sender = 'person'")
      for (const f of found) {
        const from = get.get(f.message, bot) as { chat: string; text: string } | undefined, { replaces = [], change } = f
        const old = replaces.map((code) => known.get(idOf("m", code) ?? ""))
        if (!from || !quoted(from.text, f.quote) || (replaces.length ? change === undefined || !quoted(from.text, change) || old.includes(undefined) : change !== undefined)) continue
        const m: NewMemory = {
          text: f.text, basis: replaces.length ? "said" : f.basis ?? "noticed", chat: from.chat, message: f.message, quote: f.quote,
          ...(f.applies === undefined ? {} : { applies: f.applies }), ...(f.about === undefined ? {} : { about: f.about }),
        }
        db.exec("SAVEPOINT noticed")
        try {
          saved.push(old.length ? correct(db, bot, old as string[], m, change!) : insert(db, bot, check(db, bot, m), m))
        } catch (e) {
          db.exec("ROLLBACK TO noticed")
          if (!(e instanceof Refused || e instanceof NotFound)) throw e
        } finally { db.exec("RELEASE noticed") }
      }
      if (saved.length) changed(a.person)
      return saved
    },
    /** Saves with a message what is remembered about it, before it is sent. `start`: from which time on the chat's messages are sent. In the caller's transaction. */
    give(a: Access, chat: string, message: string, text: string, start: number): void {
      const { bot } = chats.get(a, chat)
      give(open(a, bot), { bot, chat, message, text, start })
    },
    /** Memories that a model was shown in the messages of a chat that are sent from `start` on, by their codes. */
    shown(a: Access, chat: string, start: number): Map<string, string> {
      const { bot } = chats.get(a, chat)
      return shown(open(a, bot), bot, chat, start)
    },
    /** One of the person's own, whichever bot has it. */
    look: (a: Access, id: string): MemoryRow | undefined => {
      const row = chats.open(a).prepare(`SELECT nr, ${columns} FROM memories WHERE id = ?`).get(id) as Kept | undefined
      return row && rowOf(row)
    },
    async close(): Promise<void> {
      for (const t of timers.values()) clearTimeout(t)
      timers.clear()
      await search.close()
    },
  }
}
export type Memory = ReturnType<typeof openMemory>
