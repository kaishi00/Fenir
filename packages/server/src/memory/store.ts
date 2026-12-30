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
import { openSearch, type Passage } from "./search.ts"
import { looksSecret, withoutSecrets } from "./secrets.ts"
import { looksFor, wordsOf } from "./words.ts"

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
export type MemoryRow = {
  id: string; text: string; basis: NewMemory["basis"]; chat: string | null; message: string | null; quote: string | null
  created: number; about: number | null; applies: string | null
}
/** One that was replaced, and the person's words that did it. */
export type Replaced = MemoryRow & { replaced: number; change: string | null }
export type Added = { memory: MemoryRow; similar: MemoryRow[] }
export type Found = { memories: MemoryRow[]; passages: Passage[] }

const longest = 300, mostSimilar = 5, mostFound = 10
/** Beside its text, each takes a date and a line of its own. */
const around = 8
/** How long messages are indexed at a time, and how long everything else then goes first. */
const stretchMs = 8, restMs = 20

const columns = "id, text, basis, chat, message, quote, created, about, applies"
type Kept = MemoryRow & { nr: number }
const rowOf = ({ nr: _, ...m }: Kept): MemoryRow => ({ ...m })

/** What a bot has in use that shares words with a text, the best first. */
function ranked(db: Db, bot: string, text: string): MemoryRow[] {
  const all = Number(db.prepare("SELECT count(*) AS n FROM memories WHERE bot = ? AND replaced_by IS NULL").get(bot)!.n)
  if (!all) return []
  const matching = db.prepare("SELECT m.nr FROM memory_words w JOIN memories m ON m.nr = w.rowid WHERE memory_words MATCH ? AND m.bot = ? AND m.replaced_by IS NULL")
  const holding = db.prepare("SELECT nr FROM memories WHERE text LIKE ? AND bot = ? AND replaced_by IS NULL")
  const counted = new Set<string>()
  const seen = new Map<number, { score: number; words: number; rare: boolean }>()
  for (const word of wordsOf(text)) {
    let rows: { nr: number }[] = []
    for (const look of looksFor(word)) if ((rows = ("match" in look ? matching.all(look.match, bot) : look.inside.flatMap((like) => holding.all(like, bot))) as { nr: number }[]).length) break
    rows = [...new Map(rows.map((r) => [r.nr, r])).values()]
    // The fewer have it, the more it says. Counted in this bot's memory alone.
    const says = Math.log(1 + (all - rows.length + 0.5) / (rows.length + 0.5)), rare = rows.length <= Math.max(5, all / 10)
    // "like" and "likes" are one word to the index, so they don't count as two.
    const same = rows.map((r) => r.nr).join()
    if (!rare && counted.has(same)) continue
    counted.add(same)
    for (const { nr } of rows) {
      const s = seen.get(nr) ?? { score: 0, words: 0, rare: false }
      seen.set(nr, { score: s.score + says, words: s.words + 1, rare: s.rare || rare })
    }
  }
  // One common word in both is no sign that they are about the same thing.
  const order = [...seen].filter(([, s]) => s.rare || s.words > 1).sort(([a, x], [b, y]) => y.score - x.score || b - a).slice(0, 100)
  const get = db.prepare(`SELECT nr, ${columns} FROM memories WHERE nr = ?`)
  return order.map(([nr]) => rowOf(get.get(nr) as Kept))
}

export function openMemory(server: Server, chats: Chats, now: () => number = Date.now) {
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

  /** By space. */
  const dbs = new Map<string, Db>(), timers = new Map<string, NodeJS.Timeout>()
  /** Indexes what waits, beside everything else. */
  function later(space: string): void {
    const db = dbs.get(space)
    if (!db || timers.has(space)) return
    timers.set(space, setTimeout(() => {
      timers.delete(space)
      if (db.isOpen && !indexed(db)) later(space)
    }, restMs).unref())
  }
  /** Puts messages that wait into the index, the newest first, for a moment, and then takes out what was deleted. Whether that was all. */
  function indexed(db: Db): boolean {
    if (!db.prepare("SELECT 1 FROM to_index UNION ALL SELECT 1 FROM to_unindex LIMIT 1").get()) return true
    let taken = false
    const all = transaction(db, () => {
      const end = performance.now() + stretchMs
      const add = db.prepare("INSERT INTO indexed (nr, message) SELECT 1 + max(coalesce((SELECT max(nr) FROM indexed), 0), coalesce((SELECT max(nr) FROM to_unindex), 0)), ? RETURNING nr"), words = db.prepare("INSERT INTO message_words (rowid, text) VALUES (?, ?)"), done = db.prepare("DELETE FROM to_index WHERE nr = ?")
      const some = db.prepare("SELECT t.nr, t.message, m.text FROM to_index t JOIN messages m ON m.id = t.message ORDER BY t.nr DESC LIMIT 500").all() as { nr: number; message: string; text: string }[]
      for (const m of some) {
        words.run(add.get(m.message)!.nr!, withoutSecrets(m.text).normalize("NFC"))
        done.run(m.nr)
        if (performance.now() > end) return false
      }
      if (some.length === 500) return false
      const old = db.prepare("SELECT nr FROM to_unindex LIMIT 500").all() as { nr: number }[], out = db.prepare("DELETE FROM message_words WHERE rowid = ?"), gone = db.prepare("DELETE FROM to_unindex WHERE nr = ?")
      for (const { nr } of old) {
        out.run(nr)
        gone.run(nr)
        if (performance.now() > end) return false
      }
      taken = old.length > 0
      return old.length < 500
    })
    if (all && taken) emptyLog(db)
    return all
  }
  chats.onOpen((db, space) => { dbs.set(space, db); later(space); emptyLog(db) }) // it may have stopped before either was done
  chats.onChange(later)

  return {
    /** Keeps what is there. `similar`: what else is about this, for whoever has to tell a correction from something new. */
    add(a: Access, bot: string, m: NewMemory): Added {
      const db = open(a, bot), text = check(db, bot, m), memory = transaction(db, () => insert(db, bot, text, m))
      return { memory, similar: ranked(db, bot, text).filter((s) => s.id !== memory.id).slice(0, mostSimilar) }
    },
    /** Puts one in the place of others, which are named one by one. `change`: the person's words that say so. */
    replace(a: Access, bot: string, named: string[], m: NewMemory, change: string): MemoryRow {
      const db = open(a, bot), text = check(db, bot, m, change), old = [...new Set(named.map((id) => meant(db, id)))]
      if (!old.length || !change.trim()) throw new Refused("A correction names what it replaces, and the words that say so.")
      return transaction(db, () => {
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
      })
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
      if (count) emptyLog(db)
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
      if (!indexed(open(a, bot))) later(a.space) // what was said just now
      const passages = words.length ? await search.passages(server.fileOf(a), bot, words) : []
      // As it is now: meanwhile the person may have lost access, or deleted or forgotten something.
      const db = open(a, bot), there = db.prepare("SELECT 1 FROM indexed i JOIN messages m ON m.id = i.message WHERE i.message = ? AND m.chat = ?")
      return { memories: ranked(db, bot, text).slice(0, mostFound), passages: passages.filter((p) => there.get(p.message, p.chat)) }
    },
    async close(): Promise<void> {
      for (const t of timers.values()) clearTimeout(t)
      timers.clear()
      await search.close()
    },
  }
}
export type Memory = ReturnType<typeof openMemory>
