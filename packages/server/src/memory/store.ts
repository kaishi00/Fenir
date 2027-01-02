// What each bot remembers. Every function takes an Access and a bot, and the bot
// is a condition in every query, so nothing here can reach what another bot
// has. A memory is never changed: a correction is a new one, and the old one
// becomes its history.
import { randomUUID } from "node:crypto"
import { isId, most, writtenFor, type ForgetPlaces, type Memory as Remembered, type Source } from "@fenir/protocol"
import { showAgain, type Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { emptyLog, NotFound, transaction, type Access, type Db, type Server } from "../storage.ts"
import { openThreads } from "../threads.ts"
import { estimate } from "../tokens.ts"
import { countOf, ended, forget, lookFor, staysGone, takeBack, type Forgotten } from "./forget.ts"
import { savedSource } from "./source.ts"
import { changesOf, give, sentIn, shown, type Limits } from "./given.ts"
import { idOf } from "./lines.ts"
import { indexFirst, indexSome } from "./queue.ts"
import { saidIn } from "../skills/forget.ts"
import { about, factOf, placesIn, type Place } from "./places.ts"
import { quoted } from "./quotes.ts"
import type { Meaning } from "./meaning.ts"
import { hasMeanings, keepMeaning, likeness, sameFrom, unmeant, searchedNear, type Meant } from "./near.ts"
import { columns, ranked, rowOf, type Kept, type MemoryRow } from "./rank.ts"
import { readable } from "./readable.ts"
import type { Asked as InFiles, Found as FileFound } from "./files-worker.ts"
import { openSearch, type Here, type Passage } from "./search.ts"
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
  /** The page or file that says it, if the person didn't. */
  source?: Source
  /** When it matters though nobody mentions it, empty if it doesn't. Without this the reader looks at it later. `serious`: leaving it out could do harm. */
  matters?: string; serious?: boolean
}
/** What was found for a message, and what that means. */
export type Looked = { memories: MemoryRow[]; meant?: Meant | undefined }
/** What a model says it noticed, unchecked. `replaces`: the codes of memories that it was given. */
export type Noticed = { text: string; quote: string; message: string; basis?: NewMemory["basis"]; applies?: string; matters?: string; serious?: boolean; about?: number; replaces?: string[]; change?: string }
/** One that was replaced, and the person's words that did it. */
export type Replaced = MemoryRow & { replaced: number; change: string | null }
/** `known`: it was there already. */
export type Added = { memory: MemoryRow; known: boolean; similar: MemoryRow[] }
/** `now`: what replaced something that was said there. */
export type Found = { memories: MemoryRow[]; passages: (Passage & { now?: MemoryRow })[] }

const longest = most.memory, mostSimilar = 5, mostFound = 10, page = 50
/** Beside its text, each takes a date and a line of its own. */
const around = 8
/** How long a forget can be taken back. */
const undoMs = 10 * 60_000
/** How long an answer, and a bot's own search, wait for what a text means. */
const meaningMs = 150, searchMs = 2000
/** A message of up to so many bytes is also taken together with so many letters of the one before it. */
const shortest = 60, letters = 300
/** What a memory means takes some 10 ms. After this long it doesn't come any more. */
const stuckMs = 30_000
/** How long everything else goes first between two stretches of indexing. */
const restMs = 20

/** `changed`: called after what a person's bots remember has changed, `itsSkills`: and what they saved as skills. `meaning`: finds what says the same in other words, if the owner has that. */
export function openMemory(server: Server, chats: Chats, now: () => number = Date.now, changed: (person: string, itsSkills: boolean) => void = () => {}, meaning?: Meaning) {
  const search = openSearch(), inFiles = openThreads<InFiles, FileFound[]>(new URL("./files-worker.ts", import.meta.url))

  /** The person's database, once the bot is known to be theirs. */
  function open(a: Access, bot: string): Db {
    chats.bot(a, bot)
    return chats.open(a)
  }
  const get = (db: Db, bot: string, id: string) => db.prepare(`SELECT nr, ${columns}, replaced_by FROM memories WHERE id = ? AND bot = ?`).get(id, bot) as Kept & { replaced_by: string | null } | undefined

  /** The memory that an app's ID stands for. */
  const meant = (db: Db, id: string): string => (db.prepare("SELECT memory FROM asked_as WHERE id = ?").get(id)?.memory ?? id) as string
  const same = (there: Omit<MemoryRow, "source">, text: string, m: NewMemory) => there.text === text && there.applies === (m.applies ?? null) && there.about === (m.about ?? null)

  function check(db: Db, bot: string, m: NewMemory, change?: string): string {
    const line = (t: string) => t.normalize("NFC").replace(/\s+/g, " ").trim(), text = line(m.text)
    if (m.id !== undefined && !isId(m.id)) throw new Refused("This isn't an ID.")
    if (m.id !== undefined && db.prepare("SELECT 1 FROM forgotten WHERE id = ?").get(meant(db, m.id))) throw new Refused("This was forgotten.")
    if (!text) throw new Refused("There is nothing to remember.")
    if (text.length > longest) throw new Refused(`A memory is one fact of at most ${longest} characters.`)
    if ([m.text, m.quote, m.applies, m.matters, change].some((t) => t && (looksSecret(t) || looksSecret(line(t))))) throw new Refused("This looks like a password, a key, a card number or a recovery code. Fenir doesn't remember those. A password manager keeps them safe.")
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
    const from = [m.basis, m.chat ?? null, m.message ?? null, m.quote ?? null, m.source === undefined ? null : JSON.stringify(m.source)] as const
    const known = db.prepare(`SELECT nr, ${columns} FROM memories WHERE bot = ? AND text = ? AND about IS ? AND applies IS ? AND replaced_by IS NULL`).get(bot, text, m.about ?? null, m.applies ?? null) as Kept | undefined
    if (known) {
      if (m.id !== undefined) db.prepare("INSERT INTO asked_as (id, memory) VALUES (?, ?)").run(m.id, known.id)
      if (m.matters) scope(db, bot, known.id, m.matters, m.serious ?? false, true)
      if (known.basis === "said" || m.basis === "noticed") return rowOf(known)
      return rowOf(db.prepare(`UPDATE memories SET basis = ?, chat = ?, message = ?, quote = ?, source = ? WHERE nr = ? RETURNING nr, ${columns}`).get(...from, known.nr) as Kept)
    }
    return rowOf(db.prepare(`INSERT INTO memories (id, bot, text, basis, chat, message, quote, source, created, about, applies, matters, serious) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING nr, ${columns}`)
      .get(m.id ?? randomUUID(), bot, text, ...from, now(), m.about ?? null, m.applies ?? null, m.matters ?? null, Number(m.serious ?? false)) as Kept)
  }
  /** When it matters. Its numbers are worked out anew with that. `again`: also if that was said before. */
  function scope(db: Db, bot: string, id: string, matters: string, serious: boolean, again = false): void {
    if (db.prepare("UPDATE memories SET matters = ?, serious = max(serious, ?) WHERE id = ? AND bot = ? AND (matters IS NULL OR ?)").run(matters, Number(serious), id, bot, Number(again)).changes && matters) db.prepare("DELETE FROM meanings WHERE nr = (SELECT nr FROM memories WHERE id = ?)").run(id)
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
    // It matters when the old one did, unless something else is said. An allergy that is put right must not stop counting until the reader has looked at it.
    const was = db.prepare("SELECT max(serious) AS serious, max(matters) AS matters FROM memories WHERE id IN (SELECT value FROM json_each(?)) AND (matters <> '' OR serious = 1)").get(JSON.stringify(old)) as { serious: number | null; matters: string | null }
    if (was.serious !== null) m = { ...m, matters: m.matters || (was.matters ?? ""), serious: m.serious ?? was.serious === 1 }
    const last = Number(db.prepare("SELECT max(nr) AS nr FROM memories").get()!.nr), memory = insert(db, bot, text, m), joined = Number(db.prepare("SELECT nr FROM memories WHERE id = ?").get(memory.id)!.nr) <= last
    for (const id of old) db.prepare("UPDATE memories SET replaced_by = ?, replaced = ?, change = ?, change_chat = ?, joined = ? WHERE id = ?").run(memory.id, now(), change, m.chat ?? null, joined ? memory.id : null, id)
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
      try { if (db.isOpen && !indexSome(db)) later(space) } catch (e) { console.error(`Old messages couldn't be indexed: ${(e as NodeJS.ErrnoException).code ?? (e as Error).name}`) } // they wait for the next change
    }, restMs).unref())
  }
  const filling = new Set<string>()
  /** Works out what the memories mean that wait for that, one after another. Nobody waits for it. */
  async function fill(space: string): Promise<void> {
    if (!meaning?.ready() || filling.has(space)) return
    filling.add(space)
    const failed: number[] = [] // the others go on without these, which wait for the next change
    try {
      for (let db = dbs.get(space); db?.isOpen && meaning.ready();) {
        const m = unmeant(db, failed)
        if (!m) return
        try {
          const vector = await meaning.of(m.text, AbortSignal.timeout(stuckMs))
          if (db.isOpen) keepMeaning(db, m, vector)
        } catch (e) {
          failed.push(m.nr)
          if ((e as Error).name === "TimeoutError") meaning.stuck()
          else if (db.isOpen) console.error(`What a memory means couldn't be worked out: ${(e as Error).name}`)
        }
      }
    } finally { filling.delete(space) }
  }
  meaning?.onReady(() => { for (const space of dbs.keys()) void fill(space) })
  const kept = (a: Access, skills = false) => { changed(a.person, skills); setImmediate(() => void fill(a.space)) } // a caller's transaction can still be open
  /** What is found by words and by meaning, or by words alone if the meaning isn't there in time. */
  async function foundBy(a: Access, bot: string, text: string, waitMs: number, most?: number): Promise<MemoryRow[]> {
    const vector = await meaning!.of(text, AbortSignal.timeout(waitMs)).catch(() => undefined)
    return ranked(open(a, bot), bot, text, vector, most)
  }
  /** The same for a message, and what that means. `before`: what the person said before it, since "can I have that?" says nothing by itself. */
  async function lookedFor(a: Access, bot: string, text: string, before: string | undefined): Promise<Looked> {
    const signal = AbortSignal.timeout(meaningMs), of = (x: string | undefined) => (x ? meaning!.of(x, signal).catch(() => undefined) : undefined)
    const end = text.trim().split(/(?<=[.!?])\s+|(?<=[。？！])\s*|\n+/).filter((x) => x.trim()).at(-1), short = Buffer.byteLength(text) <= shortest && before
    const [all, last, both] = await Promise.all([of(text), of(end === text.trim() ? undefined : end), of(short ? `${before.slice(-letters)}\n${text}` : undefined)])
    return { memories: ranked(open(a, bot), bot, text, all), ...(all ? { meant: { own: last ? [all, last] : [all], before: both } } : {}) }
  }
  chats.onOpen((db, space) => { dbs.set(space, db); later(space); emptyLog(db); setImmediate(() => void fill(space)) }) // it may have stopped before either was done
  chats.onChange(later)

  /** By their IDs, for as long as they can be taken back. Only here is what they were about. */
  const forgets = new Map<string, Forgotten & { space: string; until: number; timer: NodeJS.Timeout }>()
  const until = (space: string, id: string): number | null => { const f = forgets.get(id); return f && f.space === space && f.until > now() ? f.until : null }
  const forgot = (db: Db, bot: string) => Number(db.prepare("SELECT forgot FROM bots WHERE id = ?").get(bot)?.forgot ?? 0)
  type Asked = { text?: string | undefined; messages?: string[] | undefined; asked?: string | undefined; keep?: Place[] | undefined; elsewhere?: MemoryRow[] | undefined; ask?: string | undefined }
  /** In the caller's transaction. Gives what to do once that is saved. */
  function forgetting(a: Access, db: Db, bot: string, memories: string[], { text, messages, elsewhere, ...o }: Asked): (() => { forget: string; until: number | null }) | undefined {
    const f = forget(db, { bot, memories, messages, text, elsewhere }, { at: now(), ...o })
    return f && (() => {
      forgets.set(f.id, { ...f, space: a.space, until: now() + undoMs, timer: setTimeout(() => forgets.delete(f.id), undoMs).unref() })
      emptyLog(db)
      chats.saved(a.space)
      kept(a, f.skills.length > 0)
      return { forget: f.id, until: until(a.space, f.id) }
    })
  }

  /** `later`: those since then. Undefined if it was taken back already. */
  function undoable(a: Access, db: Db, bot: string, id: string) {
    const row = db.prepare("SELECT undone FROM forgets WHERE id = ? AND bot = ?").get(id, bot), f = forgets.get(id)
    if (!row) throw new NotFound()
    if (row.undone) return undefined
    if (!f || until(a.space, id) === null) throw new Refused("This can't be taken back any more. Fenir keeps what was forgotten for ten minutes, and only until it restarts.")
    const all = [...forgets.values()], later = all.slice(all.indexOf(f) + 1).filter((x) => x.space === a.space && db.prepare("SELECT 1 FROM forgets WHERE id = ? AND bot = ?").get(x.id, bot))
    return { f, later }
  }

  /** As an app shows it. */
  function shownAs(db: Db, m: MemoryRow): Remembered {
    const { quote: _, ...rest } = m
    return { ...rest, history: replacedBy(db, m.id).map(({ text, created, replaced }) => ({ text, created, replaced })) }
  }
  /** What one replaced, and what that had replaced, the last first. */
  const replacedBy = (db: Db, id: string): Replaced[] => db.prepare(`WITH RECURSIVE old (id) AS (SELECT id FROM memories WHERE replaced_by = ?1 UNION SELECT m.id FROM memories m JOIN old ON m.replaced_by = old.id)
    SELECT ${columns}, replaced, change FROM memories WHERE id IN old ORDER BY replaced DESC, nr DESC`).all({ 1: id }).map((r) => rowOf(r as Kept) as Replaced)

  return {
    /** Which of these IDs of another memory were forgotten. */
    goneOf: (a: Access, ids: string[]): Set<string> => new Set(chats.open(a).prepare("SELECT id FROM forgotten WHERE undone = 0 AND id IN (SELECT value FROM json_each(?))").all(JSON.stringify(ids)).map((r) => r.id as string)),
    /** Those of another memory that say all of one of these texts. */
    sayingSame(a: Access, texts: string[], rows: MemoryRow[]): MemoryRow[] { const is = about(chats.open(a), texts.map(factOf), rows.map((m) => `${m.text}\n${m.applies ?? ""}`), Infinity); return rows.filter((_, i) => is[i]) },
    /** What went with messages of one that another memory replaced doesn't go again. */
    notGiven(a: Access, ids: string[]): void { chats.open(a).prepare("DELETE FROM given WHERE memory IN (SELECT value FROM json_each(?))").run(JSON.stringify(ids)) },
    /** The text of one that may be saved. Throws if it may not, whichever memory would keep it. */
    check: (a: Access, bot: string, m: NewMemory, change?: string): string => check(open(a, bot), bot, m, change),
    /** A page of what is in use, the newest first, or what has to do with some words. */
    list(a: Access, bot: string, o: { words?: string | undefined; before?: string | undefined } = {}): { memories: Remembered[]; next: string | null } {
      const db = open(a, bot)
      if (o.words !== undefined) return { memories: ranked(db, bot, o.words).slice(0, page).map((m) => shownAs(db, m)), next: null }
      const from = o.before === undefined ? Number.MAX_SAFE_INTEGER : get(db, bot, o.before)?.nr
      if (from === undefined) throw new NotFound()
      const rows = db.prepare(`SELECT nr, ${columns} FROM memories WHERE bot = ? AND replaced_by IS NULL AND nr < ? ORDER BY nr DESC LIMIT ?`).all(bot, from, page + 1) as Kept[], some = rows.slice(0, page)
      return { memories: some.map((r) => shownAs(db, rowOf(r))), next: rows.length > page ? some.at(-1)!.id : null }
    },
    /** One of them, by its ID or one that an app gave it. */
    one(a: Access, bot: string, id: string): Remembered {
      const db = open(a, bot), m = get(db, bot, meant(db, id))
      if (!m) throw new NotFound()
      const { replaced_by: _, ...row } = m
      return shownAs(db, rowOf(row))
    },
    /** Takes back that one was saved. What it replaced holds again. Asked twice, it does nothing more. */
    undo(a: Access, bot: string, named: string): void {
      const db = open(a, bot), id = meant(db, named)
      if (db.prepare("SELECT 1 FROM forgotten WHERE id = ? AND undone = 1").get(id)) return
      transaction(db, () => {
        const m = get(db, bot, id)
        if (!m) throw new NotFound()
        if (m.replaced_by !== null) throw new Refused("This was corrected since. Take that back first.")
        const own = !db.prepare("SELECT 1 FROM memories WHERE joined = ?").get(id) // also if this was asked before, and the answer was lost
        db.prepare("UPDATE memories SET replaced_by = NULL, replaced = NULL, change = NULL, change_chat = NULL WHERE replaced_by = ? AND (? OR joined = ?)").run(id, Number(own), id)
        if (!own) return // it was remembered before it took their place
        db.prepare("DELETE FROM memories WHERE id = ?").run(id)
        db.prepare("UPDATE forgotten SET undone = 1 WHERE id = ?").run(id)
        showAgain(db, id)
      })
      emptyLog(db)
      chats.saved(a.space)
      kept(a)
    },
    /** Keeps what is there. `similar`: what else is about this, for whoever has to tell a correction from something new. */
    add(a: Access, bot: string, m: NewMemory): Added {
      const db = open(a, bot), text = check(db, bot, m), count = () => Number(db.prepare("SELECT count(*) AS n FROM memories").get()!.n), before = count()
      const memory = transaction(db, () => insert(db, bot, text, m))
      kept(a)
      return { memory, known: count() === before, similar: ranked(db, bot, text).filter((s) => s.id !== memory.id).slice(0, mostSimilar) }
    },
    /** Puts one in the place of others, which are named one by one. `change`: the person's words that say so. */
    replace(a: Access, bot: string, named: string[], m: NewMemory, change: string): MemoryRow {
      const db = open(a, bot), memory = transaction(db, () => correct(db, bot, named, m, change))
      kept(a)
      return memory
    },
    /** What it replaced, and what that had replaced, the last first. */
    history(a: Access, bot: string, named: string): Replaced[] {
      const db = open(a, bot), id = meant(db, named)
      if (!get(db, bot, id)) throw new NotFound()
      return replacedBy(db, id)
    },
    /**
     * Those that are named, with their history and all that says the same. `text`: something that no memory may have. `messages`: old ones that go too.
     * `asked`: the chat it was asked for in. `keep`: places that aren't about it. `elsewhere`: what another memory has of it, which deletes that itself. `ask`: the card that they agreed to. Asked again,
     * it says the same.
     */
    forget(a: Access, bot: string, ids: string[], o: Asked = {}): { forget: string; until: number | null } {
      const db = open(a, bot), all = [...new Set(ids.map((id) => meant(db, id)))], there = all.filter((id) => get(db, bot, id))
      if (!there.length && all.length && !o.elsewhere?.length) {
        const done = db.prepare("SELECT f.id FROM forgotten x JOIN forgets f ON f.id = x.forget WHERE x.id IN (SELECT value FROM json_each(?)) AND f.bot = ? ORDER BY f.at DESC LIMIT 1").get(JSON.stringify(all), bot)
        if (!done) throw new NotFound()
        return { forget: done.id as string, until: until(a.space, done.id as string) }
      }
      const done = transaction(db, () => forgetting(a, db, bot, there, o))
      if (!done) throw new Refused("There is nothing about this in your memory or your old chats with them.")
      return done()
    },
    /** Where else it was said, besides the words it was saved from. `texts`: what the person wrote for the bot that says it too, and `files` and `skills`: those of the bot that do. Forgetting leaves all of these as they are. `elsewhere`: what another memory has. */
    async places(a: Access, bot: string, named: string, elsewhere: MemoryRow[] = []): Promise<ForgetPlaces> {
      const db = open(a, bot), id = meant(db, named), text = db.prepare("SELECT chat, text FROM messages WHERE id = ?")
      if (!elsewhere.length && !get(db, bot, id)) throw new NotFound()
      const { facts, others } = lookFor(db, { bot, memories: [id], elsewhere }), wrote = db.prepare("SELECT (SELECT text FROM profile) AS profile, personality, instructions FROM bots WHERE id = ?").get(bot) as Record<(typeof writtenFor)[number], string>
      return {
        places: others.map((p) => { const m = text.get(p.message) as { chat: string; text: string }; return { ...p, chat: m.chat, text: m.text.slice(p.start, p.start + p.length) } }),
        texts: writtenFor.filter((t) => placesIn(db, facts, [{ id: t, text: wrote[t] }]).length),
        skills: saidIn(db, bot, facts),
        files: await inFiles.ask(server.fileOf(a), { bot, facts }),
      }
    },
    /** What another memory had of a forget that is about to be taken back. */
    wouldBeBack(a: Access, bot: string, id: string): MemoryRow[] { const db = open(a, bot), b = undoable(a, db, bot, id); return b ? staysGone(db, b.f, b.later).back : [] },
    /** What was hidden can be read again, unless another forget hides it too. */
    undoForget(a: Access, bot: string, id: string): void {
      const db = open(a, bot), b = undoable(a, db, bot, id)
      if (!b) return
      const { f, later } = b
      transaction(db, () => takeBack(db, bot, f, later))()
      clearTimeout(f.timer)
      forgets.delete(id)
      chats.saved(a.space)
      kept(a, f.skills.length > 0)
    },
    /** How many a chat's bot has from it. */
    from: (a: Access, chat: string): number => Number(chats.open(a).prepare("SELECT count(*) AS n FROM memories WHERE chat = ? AND replaced_by IS NULL").get(chat)!.n),
    /** Deletes a chat with what is remembered from it. `elsewhere`: what another memory has from it. */
    removeWith(a: Access, chat: string, elsewhere: MemoryRow[] = [], keep = false): void {
      const { bot } = chats.get(a, chat), db = open(a, bot)
      let done: ReturnType<typeof forgetting>
      chats.remove(a, chat, { keep, first: () => {
        const ids = db.prepare("SELECT id FROM memories WHERE chat = ?").all(chat).map((r) => r.id as string)
        if (ids.length || elsewhere.length) done = forgetting(a, db, bot, ids, { elsewhere })
      } })
      done?.()
    },
    /** An answer has ended. In the caller's transaction. */
    ended: (a: Access, message: string): void => ended(chats.open(a), message, (id) => { const f = forgets.get(id); return f?.space === a.space ? f : undefined }),
    /** Which of these mean much the same as one of the texts. All of them, if what they mean isn't there in time. */
    async sameThing(texts: string[], these: string[]): Promise<boolean[]> {
      if (!these.length || !meaning?.ready()) return these.map(() => true)
      const signal = AbortSignal.timeout(searchMs), of = (all: string[]) => Promise.all(all.map((x) => meaning.of(x, signal)))
      const all = await Promise.all([of(texts), of(these)]).catch(() => undefined)
      return all ? all[1].map((v) => all[0].some((x) => likeness(x, v) >= sameFrom)) : these.map(() => true)
    },
    /** Goes up with each forget. Whoever sends a bot's messages to a model notes it before, and gives it with what came back. */
    forgot: (a: Access, bot: string): number => forgot(open(a, bot), bot),
    lookForgot(a: Access, id: string): { count: number; until: number | null; undone: boolean } { const db = chats.open(a); return { count: countOf(db, id), until: until(a.space, id), undone: !!db.prepare("SELECT undone FROM forgets WHERE id = ?").get(id)?.undone } },
    /** What is remembered about a text, for `give`. Undefined if words alone find it, since `give` does that itself. */
    before(a: Access, chat: string, text: string, before?: string): (() => Promise<Looked>) | undefined {
      const { bot } = chats.get(a, chat)
      return meaning?.ready() && hasMeanings(open(a, bot), bot) ? () => lookedFor(a, bot, text, before) : undefined
    },
    /** Those of which nobody has said yet when they matter, the newest first. */
    unscoped: (a: Access, bot: string, most: number): MemoryRow[] => open(a, bot).prepare(`SELECT nr, ${columns} FROM memories WHERE bot = ? AND replaced_by IS NULL AND matters IS NULL ORDER BY nr DESC LIMIT ?`).all(bot, most).map((r) => rowOf(r as Kept)),
    /** Says when some of these matter, and that the others don't. In the caller's transaction. False if the bot has forgotten something since `before`. */
    scoped(a: Access, bot: string, all: { id: string; matters: string; serious: boolean }[], before: number): boolean {
      const db = open(a, bot)
      if (forgot(db, bot) !== before) return false
      for (const m of all) { const secret = looksSecret(m.matters); scope(db, bot, m.id, secret ? "" : m.matters, !secret && m.serious) }
      setImmediate(() => void fill(a.space)) // apps show nothing of it
      return true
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
    async search(a: Access, bot: string, text: string, here?: Here): Promise<Found> {
      const words = wordsOf(text)
      let db = open(a, bot), before: number, passages: Passage[], memories: MemoryRow[]
      do {
        transaction(db, () => indexFirst(db, bot)) // what was said just now. The rest follows by itself
        before = forgot(db, bot)
        passages = words.length ? await search.passages(server.fileOf(a), bot, words, here) : []
        memories = (meaning?.ready() ? await foundBy(a, bot, text, searchMs, searchedNear) : ranked(open(a, bot), bot, text)).slice(0, mostFound)
        db = open(a, bot) // meanwhile the person may have lost access
      } while (forgot(db, bot) !== before) // or forgotten something that this has found
      const there = db.prepare("SELECT 1 FROM indexed i JOIN messages m ON m.id = i.message WHERE i.message = ? AND m.chat = ?")
      const gave = db.prepare("SELECT 1 FROM result_places i JOIN messages m ON m.id = i.message WHERE i.message = ? AND i.part = ? AND m.chat = ?")
      const still = passages.filter((p) => (p.part === undefined ? there.get(p.message, p.chat) : gave.get(p.message, p.part, p.chat))), now = changesOf(db, bot, still)
      return { memories, passages: still.map((p, i) => (now[i] ? { ...p, now: now[i] } : p)) }
    },
    /**
     * Saves what a model noticed in old messages, each only if the person's own words are in the message it names. One that
     * can't be confirmed is left out by itself. `shown`: the memories that the model was given. In the caller's transaction,
     * since what was read is marked with it. `forgot`: what that function said before the model was asked. If something was
     * forgotten since, it gives undefined, and none of what was read counts: a memory's own text could hold what is forgotten now.
     */
    notice(a: Access, bot: string, { shown, found, forgot: before }: { shown: string[]; found: Noticed[]; forgot: number }): MemoryRow[] | undefined {
      const db = open(a, bot), read = readable(db), known = new Map(shown.map((id) => [id.slice(0, 8), id])), saved: MemoryRow[] = []
      if (forgot(db, bot) !== before) return undefined
      const get = db.prepare("SELECT m.chat, m.text FROM messages m JOIN chats c ON c.id = m.chat WHERE m.id = ? AND c.bot = ? AND m.sender = 'person'")
      for (const f of found) {
        const from = get.get(f.message, bot) as { chat: string; text: string } | undefined, { replaces = [], change } = f
        const old = replaces.map((code) => known.get(idOf("m", code) ?? ""))
        if (from) from.text = read(f.message, from.text)
        if (!from || !quoted(from.text, f.quote) || (replaces.length ? change === undefined || !quoted(from.text, change) || old.includes(undefined) : change !== undefined)) continue
        const m: NewMemory = {
          text: f.text, basis: replaces.length ? "said" : f.basis ?? "noticed", chat: from.chat, message: f.message, quote: f.quote,
          ...(f.applies === undefined ? {} : { applies: f.applies }), ...(f.matters === undefined ? {} : { matters: f.matters }), ...(f.serious === undefined ? {} : { serious: f.serious }), ...(f.about === undefined ? {} : { about: f.about }),
        }
        db.exec("SAVEPOINT noticed")
        try {
          saved.push(old.length ? correct(db, bot, old as string[], m, change!) : insert(db, bot, check(db, bot, m), m))
        } catch (e) {
          db.exec("ROLLBACK TO noticed")
          if (!(e instanceof Refused || e instanceof NotFound)) throw e
        } finally { db.exec("RELEASE noticed") }
      }
      if (saved.length) kept(a)
      return saved
    },
    /**
     * Saves with a message what is remembered about it, before it is sent. `start`: from which time on the chat's messages
     * are sent. `looked`: from `before`. `elsewhere`: that is what another memory found, which is used in place of this one. In the caller's transaction.
     */
    give(a: Access, chat: string, message: string, text: string, start: number, o: { looked?: Looked | undefined; elsewhere?: boolean } = {}): Limits {
      const { bot } = chats.get(a, chat)
      return give(open(a, bot), { bot, chat, message, text, start, found: o.looked?.memories, meant: o.looked?.meant, elsewhere: o.elsewhere ?? false })
    },
    /** Memories that a model was shown in the messages of a chat that are sent from `start` on, by their codes. */
    shown(a: Access, chat: string, start: number): Map<string, string> {
      const { bot } = chats.get(a, chat)
      return shown(open(a, bot), bot, chat, start)
    },
    /** The same of any memory, with the codes that only a tool's result has. */
    sent(a: Access, chat: string, start: number): ReturnType<typeof sentIn> { return sentIn(chats.open(a), chats.get(a, chat).id, start) },
    /** One of the person's own, whichever bot has it. */
    look(a: Access, id: string): { text: string | null; undone: boolean; source?: Source; now?: string } {
      const db = chats.open(a)
      const m = db.prepare("SELECT text, source FROM memories WHERE id = ?").get(id) as { text: string; source: string | null } | undefined
      const now = m?.source == null ? undefined : db.prepare("WITH RECURSIVE next (id) AS (SELECT replaced_by FROM memories WHERE id = ?1 UNION SELECT m.replaced_by FROM memories m JOIN next ON m.id = next.id) SELECT text FROM memories WHERE id IN next AND replaced_by IS NULL").get({ 1: id })?.text as string | undefined
      return { text: m?.text ?? null, ...(m?.source == null ? {} : { source: savedSource(m.source) }), ...(now === undefined ? {} : { now }), undone: db.prepare("SELECT 1 FROM forgotten WHERE id = ? AND undone = 1").get(id) !== undefined }
    },
    async close(): Promise<void> {
      for (const t of timers.values()) clearTimeout(t)
      timers.clear()
      for (const f of forgets.values()) clearTimeout(f.timer)
      forgets.clear()
      await Promise.all([search.close(), inFiles.close()])
    },
  }
}
export type Memory = ReturnType<typeof openMemory>
