// Keeps a person's files: takes their bytes in as they come, has their text
// read, and gives it to the bots that they were added for. The bytes are in the
// person's own folder, each file under a name that is made here. What the app
// and the person call it is only ever text in the database.
//
// Whatever deletes files goes through `remove` here: the row first, then the
// bytes. Bytes that stayed behind when the server stopped go at the next start.
import { randomUUID } from "node:crypto"
import { readable as unforgotten } from "../memory/readable.ts"
import fs from "node:fs"
import path from "node:path"
import { firstLargest, isMedia, isVideo, largestCopy, longestSide, mediaOf, type KeptFile, type Largest, type MadeText, type Writing, type Spaces, saying } from "@fenir/protocol"
import { roleAtHome } from "../accounts.ts"
import { addDid, nextN, showAgain as didAgain, touch, type Chats } from "../chats.ts"
import { NoSpace, Refused } from "../commands.ts"
import { openSecrets } from "@fenir/browser/secrets"
import { canPass, firstMemory, linesOf, type Limits } from "../long/apart.ts"
import { codeOf, idOf, pictureTop, short, type Long } from "../long/store.ts"
import { kindOf } from "../made/build.ts"
import { showsTable } from "../made/excel.ts"
import { a4, CantMake, letter } from "../made/office.ts"
import { buildAside } from "../made/run.ts"
import { plain } from "../memory/places.ts"
import { hereZone, ownZone } from "../schedules/store.ts"
import { emptyLog, NotFound, transaction, type Access, type Db, type Server } from "../storage.ts"
import { forgetMade } from "./forget.ts"
import { beginning, readFile, type Place } from "./read.ts"
import { chatsToLookAt, madeNow, newest, stallsAfter, stateOf } from "./rows.ts"
import { deleted } from "./told.ts"
import { bare, enoughToTell, harmless, isPicture, played, typeIn, typeOf, withText, works } from "./types.ts"

const day = 24 * 3600_000, page = 50, longestName = 200
/** How many are read at once. Of one person it is one. */
const mostAtOnce = 2
/** What stays free on the disk. With less, Fenir itself can't save what people write. */
const leastFree = 1e9
/** The process that reads needs some of it for itself. */
const leastMemory = 256 * 2 ** 20
const noSpace = "There is no space left on Fenir's computer."
/** Of a file that is here and waits to be read: what for. */
const waitsForSpace = `${noSpace} It is read once there is some.`, waitsForMemory = "Fenir's computer has too little memory to read it now. Fenir tries again by itself.", waitsForReader = "Reading it broke off, maybe because Fenir's computer had too little memory. Fenir tries again by itself. Delete it if you don't want to wait for it."
const waitings = [waitsForSpace, waitsForMemory, waitsForReader]
const isFull = (e: unknown): boolean => e instanceof NoSpace || ["ENOSPC", "EDQUOT"].includes((e as NodeJS.ErrnoException).code ?? "") || (e as { errcode?: number }).errcode === 13 // SQLite's
const inMb = (bytes: number) => `${Number((bytes / 2 ** 20).toFixed(bytes < 10 * 2 ** 20 ? 1 : 0))} MB`

/** A chat, `?1`, and its tasks with their helpers, which go with it. */
const withTasks = "WITH RECURSIVE with_tasks (id) AS (SELECT ?1 UNION SELECT c.id FROM chats c JOIN with_tasks p ON c.parent = p.id) SELECT id FROM with_tasks"

/** Which messages a file is in: those that it was added to, and the one that made it. Versions count as one file, by the first. */
const uses = "WITH uses AS (SELECT coalesce(f.first, f.id) AS file, x.message FROM message_files x JOIN files f ON f.id = x.file UNION SELECT coalesce(first, id), made FROM files WHERE made IS NOT NULL)"
/** Those that are in this chat or its tasks, `?1`, and nowhere else. */
const onlyThere = `${uses} SELECT DISTINCT u.file AS id FROM uses u JOIN messages m ON m.id = u.message WHERE m.chat IN (${withTasks}) AND NOT EXISTS (SELECT 1 FROM uses v JOIN messages o ON o.id = v.message WHERE v.file = u.file AND o.chat NOT IN (${withTasks}))
  AND NOT EXISTS (SELECT 1 FROM waiting_files x JOIN waiting w ON w.nr = x.waiting JOIN files f ON f.id = x.file WHERE coalesce(f.first, f.id) = u.file AND w.text IS NOT NULL AND w.chat NOT IN (${withTasks}))
  AND NOT EXISTS (SELECT 1 FROM file_bots b JOIN files f ON f.id = b.file WHERE coalesce(f.first, f.id) = u.file AND b.given = 1 AND b.bot <> (SELECT bot FROM chats WHERE id = ?1))`
/** Of `file_bots b` and `files f`: whether this bot has the file, or a version of it, from a message or because it made it. */
const ofItself = `EXISTS (SELECT 1 FROM files v WHERE (v.id = f.id OR v.first = f.first) AND (v.maker = b.bot
  OR EXISTS (SELECT 1 FROM messages m JOIN chats c ON c.id = m.chat WHERE c.bot = b.bot AND (m.id = v.made OR m.id IN (SELECT message FROM message_files WHERE file = v.id)))))`
/** Where paper has another size than in the rest of the world, by the time zone. */
const letters = /^(?:US\/|Canada\/|Pacific\/Honolulu$|America\/(?!Argentina|Araguaina|Asuncion|Bahia|Belem|Boa_Vista|Buenos_Aires|Campo_Grande|Cuiaba|Eirunepe|Fortaleza|Guayaquil|La_Paz|Lima|Maceio|Manaus|Montevideo|Noronha|Porto_|Recife|Rio_Branco|Santarem|Sao_Paulo))/

type Row = { id: string; disk: string; name: string; type: string | null; size: number; has: number; last: number; small_of: string | null; sent: number; created: number; state: "arriving" | "reading" | "ready" | "failed"; problem: string | null; source: Writing | null; first: string | null; maker: string | null }

/** A piece that doesn't go on from what is here. `has`: from where the file does. */
export class Gap extends Refused {
  readonly has: number
  constructor(has: number) { super("Some of this file is missing before this piece."); this.has = has }
}

/** On one line, without letters that turn others around, and not too long. The end says what kind it is, so that stays. */
function named(name: string): string {
  const line = name.toWellFormed().normalize("NFC").replace(/[\p{Cc}\u2028\u2029]+/gu, " ").replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim(), letters = [...line]
  if (letters.length <= longestName) return line || "file"
  const end = /\.[\p{L}\p{N}]{1,16}$/u.exec(line)?.[0] ?? ""
  return `${letters.slice(0, longestName - end.length - 1).join("")}…${end}`
}

/** Its first bytes, which are enough to tell sound and video. */
async function headOf(file: string): Promise<Buffer> {
  const from = await fs.promises.open(file)
  try { const b = Buffer.alloc(enoughToTell); return b.subarray(0, (await from.read(b, 0, b.length, 0)).bytesRead) } finally { await from.close() }
}

const flat = (x: string) => x.normalize("NFC").toLowerCase()
/** One of these by itself in a flat text, and not as a part of something longer. */
const alone = (these: string[]) => `(?<![\\p{L}\\p{N}\\p{M}_.-])(?:${these.map((x) => flat(x).replace(/[\\.*+?^${}()|[\]]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}\\p{M}_-]|\\.[\\p{L}\\p{N}_-])`
const withDot = (name: string) => /[^.]\.[^.]+$/.test(name)
/** Whether a text has this file's whole name in it, or its code. A name without a dot could be any word, and a page can choose it, so that one isn't enough. */
export const names = (text: string, name: string, codes: string[]): boolean => new RegExp(alone([...codes, ...(withDot(name) ? [name] : [])]), "u").test(flat(text))
/** Which of these a text names, each once. "Q3 report.pdf" doesn't name "report.pdf" too, and neither does a link to one. One without a dot has to be in quotes. */
export function namedIn(text: string, all: Iterable<string>): Set<string> {
  let left = flat(text).replace(/\b[a-z][a-z\d+.-]*:\/\/\S+|(?<![\p{L}\p{N}])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+\/\S*/gu, "\n")
  const found = new Set<string>()
  for (const name of [...new Set([...all].map(flat))].filter((n) => left.includes(n)).sort((a, b) => b.length - a.length)) {
    const without = left.replace(new RegExp(withDot(name) ? alone([name]) : `(?<=["'\`“”„«‘’「『])${RegExp.escape(name)}(?=["'\`“”»‘’」』])`, "gu"), "\n")
    if (without !== left) found.add(name)
    left = without
  }
  return found
}
/** Takes these out of what was read of a file. A part at a time, since a long text takes a while and others wait for the server too. */
async function without(file: string, secrets: string[], signal: AbortSignal): Promise<void> {
  const s = openSecrets(), next = `${file}.next`, to = await fs.promises.open(next, "w", 0o600), some = 1 << 16
  s.add(...secrets)
  try {
    await to.write("{}\n")
    for (const t of linesOf(file)) {
      const clean: string[] = []
      for (let at = 0; at < t.text.length;) {
        const end = t.text.indexOf("\n", at + some), part = t.text.slice(at, at = end < 0 ? t.text.length : end)
        clean.push(s.hide(part.replace(/https?:\/\/[^\s<>"]+/g, (address) => s.hideIn(address)))) // an address writes them in its own way
        await new Promise((r) => setImmediate(r))
        signal.throwIfAborted()
      }
      await to.write(`${JSON.stringify({ ...t, text: clean.join("") })}\n`)
    }
    await to.sync()
    await to.close() // Windows renames no open file
    await fs.promises.rename(next, file)
  } finally { await to.close().catch(() => {}); await fs.promises.rm(next, { force: true }) }
}

/** `look`: something changed for a chat that may have waited for it. `changed`: something changed for a person's list of files. */
export function openKept(server: Server, chats: Chats, long: Long, { now = Date.now, look, changed: tell, sweepEveryMs = 60_000, reading, free = () => { const s = fs.statfsSync(server.dir); return s.bavail * s.bsize } }: { now?: (() => number) | undefined; look(a: Access, chat: string): void; changed(person: string): void; sweepEveryMs?: number | undefined; reading?: Limits | undefined; /** How many bytes are free on the disk. */ free?: (() => number) | undefined }) {
  const stop = new AbortController(), { signal } = stop
  const everyone = (): Access[] => server.db.prepare("SELECT id, space FROM people").all().map((p) => server.access(p.id as string, p.space as string))

  /** How many bytes one file can have, and sound or a video, which is never less. Null: as many as there is space for. */
  const largest = (): Largest => {
    const file = JSON.parse(server.setting("largest-file", () => String(firstLargest.file))) as number | null, media = JSON.parse(server.setting("largest", () => String(firstLargest.media))) as number | null
    return { file, media: file === null || media === null ? null : Math.max(file, media) }
  }
  /** How many bytes of memory reading one file may take. Null: as many as it needs. */
  const memory = (): number | null => { const n = server.setting("memory-for-reading", () => "usual"); return n === "none" ? null : n === "usual" ? firstMemory() : Number(n) }
  const room = (): number => free() - leastFree
  const roomFor = (bytes: number): void => { if (room() < bytes) throw new NoSpace(noSpace) }

  const folder = (a: Access) => path.join(path.dirname(server.fileOf(a)), "files")
  const at = (a: Access, disk: string) => path.join(folder(a), disk)
  /** What was read from it, beside it. */
  const textAt = (a: Access, disk: string) => `${at(a, disk)}.text`
  function wipe(a: Access, disks: string[]): void {
    for (const d of disks) for (const file of [at(a, d), textAt(a, d)]) {
      try { fs.rmSync(file, { force: true, maxRetries: 3, retryDelay: 50 }) } catch (e) { console.error(`A file couldn't be deleted yet: ${(e as NodeJS.ErrnoException).code ?? ""}`) } // the next start does
    }
  }

  const find = (db: Db, id: string) => db.prepare("SELECT * FROM files WHERE id = ? AND small_of IS NULL").get(id) as Row | undefined
  /** Also the copy of a picture, which nobody sees as a file. */
  const any = (db: Db, id: string) => db.prepare("SELECT * FROM files WHERE id = ?").get(id) as Row | undefined
  /** A picture is ready once all of it is here and models have their copy. In a transaction. */
  const settle = (db: Db, id: string) => db.prepare("UPDATE files SET state = 'ready' WHERE id = ? AND state = 'arriving' AND has = size AND type LIKE 'image/%' AND EXISTS (SELECT 1 FROM files c WHERE c.small_of = files.id AND c.state = 'ready')").run(id)
  const get = (db: Db, id: string): Row => find(db, id) ?? (() => { throw new NotFound() })()
  const shown = (db: Db) => {
    const all = db.prepare(`${uses} SELECT DISTINCT m.chat FROM uses u JOIN messages m ON m.id = u.message WHERE u.file = ? ORDER BY m.created`), bots = db.prepare(`SELECT b.bot AS id, ${ofItself} AS its FROM file_bots b JOIN files f ON f.id = b.file WHERE b.file = ? AND b.given = 1 ORDER BY b.rowid`), versions = db.prepare("SELECT id, name, size, created FROM files WHERE first = ? ORDER BY rowid")
    return (f: Row): KeptFile => ({ id: f.id, name: f.name, type: f.type, size: f.size, has: f.has, created: f.created, state: stateOf(f, now()), ...(f.problem === null ? {} : { problem: f.problem }), chats: all.all(f.first ?? f.id).map((r) => r.chat as string), bots: bots.all(f.id).map((b) => ({ id: b.id as string, given: !b.its })), ...(f.source === null ? {} : { made: { source: f.source, versions: versions.all(f.first) as NonNullable<KeptFile["made"]>["versions"] } }) })
  }
  /** The messages that show it are sent to apps again. In a transaction. */
  function showAgain(db: Db, file: string): string[] {
    const all = db.prepare("SELECT id, chat FROM messages WHERE id IN (SELECT message FROM message_files WHERE file = ?1 UNION SELECT made FROM files WHERE id = ?1)").all({ 1: file }) as { id: string; chat: string }[]
    const wait = db.prepare("SELECT w.chat FROM waiting_files x JOIN waiting w ON w.nr = x.waiting WHERE x.file = ? AND w.text IS NOT NULL").all(file).map((w) => w.chat as string), in_ = [...new Set([...all.map((m) => m.chat), ...wait])]
    for (const m of all) db.prepare("UPDATE messages SET n = ? WHERE id = ?").run(nextN(db), m.id)
    for (const c of in_) touch(db, c)
    return in_
  }
  /** Tells the apps, and answers what waited for it. */
  function say(a: Access, chatsOf: string[]): void {
    if (chatsOf.length) chats.saved(a.space)
    tell(a.person)
    for (const c of chatsOf) look(a, c)
  }
  const changed = (a: Access, file: string): void => { const db = chats.open(a); say(a, transaction(db, () => showAgain(db, file))) }

  /** What models showed of their thinking from there on in its chat can quote a file that was there. In a transaction. */
  function dropThinking(db: Db, message: string): void {
    for (const m of db.prepare("SELECT m.id FROM messages s JOIN messages m ON m.chat = s.chat AND m.created >= s.created WHERE s.id = ? AND m.state = 'writing'").all(message)) {
      const live = chats.live.get(m.id as string)
      if (live) live.private = true
    }
    const all = db.prepare("SELECT DISTINCT m.id, m.chat FROM messages s JOIN messages m ON m.chat = s.chat AND m.created >= s.created JOIN thoughts t ON t.message = m.id WHERE s.id = ?").all(message) as { id: string; chat: string }[]
    for (const m of all) {
      db.prepare("DELETE FROM thoughts WHERE message = ?").run(m.id)
      db.prepare("UPDATE messages SET n = ? WHERE id = ?").run(nextN(db), m.id)
      touch(db, m.chat)
    }
  }
  /** Deletes these with all that was read of them, also what models got to see. In the caller's transaction. Gives what to do once that is saved. */
  function remove(db: Db, a: Access, asked: string[]): () => void {
    const disks: string[] = [], seen = new Set<string>(), ids = asked.flatMap((id) => db.prepare("SELECT id FROM files WHERE id = ?1 OR first = (SELECT first FROM files WHERE id = ?1) ORDER BY rowid").all({ 1: id }).map((r) => r.id as string))
    for (const id of new Set(ids)) {
      disks.push(...db.prepare("SELECT disk FROM files WHERE id = ?1 OR small_of = ?1").all({ 1: id }).map((r) => r.disk as string))
      for (const c of showAgain(db, id)) seen.add(c)
      for (const x of db.prepare("SELECT message, nr, name FROM message_files WHERE file = ? AND told IS NOT NULL").all(id)) db.prepare("UPDATE message_files SET told = ?, went = NULL, whole = NULL WHERE message = ? AND nr = ?").run(deleted(x.name as string), x.message!, x.nr!)
      const had = db.prepare("SELECT message FROM message_files WHERE file = ?1 UNION SELECT made FROM files WHERE id = ?1 AND made IS NOT NULL").all({ 1: id }).map((m) => m.message as string)
      for (const l of db.prepare("SELECT id, bot FROM long WHERE file = ?").all(id))
        had.push(...db.prepare("UPDATE parts SET result = 'The person deleted this file.' WHERE name = 'read' AND instr(substr(result, 1, 300), ?) AND message IN (SELECT m.id FROM messages m JOIN chats c ON c.id = m.chat WHERE c.bot = ?) RETURNING message").all(`\n${codeOf(l.id as string)}, "`, l.bot!).map((m) => m.message as string))
      had.push(...db.prepare("UPDATE parts SET result = 'The person deleted this file.' WHERE name = 'read' AND instr(substr(result, 1, 300), ?) RETURNING message").all(`${pictureTop}${codeOf(id)}, "`).map((m) => m.message as string))
      for (const m of new Set(had)) dropThinking(db, m)
      const { made } = db.prepare("SELECT m.id AS made FROM files f LEFT JOIN messages m ON m.id = f.made AND m.state <> 'writing' WHERE f.id = ?").get(id)!
      db.prepare("DELETE FROM files WHERE id = ?").run(id)
      if (made !== null) forgetMade(db, made as string) // one that is still being written does it at its end
      showTasks(db, id)
    }
    return () => { wipe(a, disks); emptyLog(db); if (ids.length) say(a, [...seen]) }
  }
  /** The same for what came of the task that made it. In a transaction. */
  function showTasks(db: Db, file: string): void {
    didAgain(db, file)
    for (const m of db.prepare("SELECT r.id, r.chat FROM messages r WHERE r.sender = 'fenir' AND r.card ->> 'kind' = 'task' AND r.card ->> 'task' IN (SELECT m.chat FROM messages m, json_each(m.did) d WHERE m.did IS NOT NULL AND d.value ->> 'id' = ?)").all(file)) {
      db.prepare("UPDATE messages SET n = ? WHERE id = ?").run(nextN(db), m.id!)
      touch(db, m.chat as string)
    }
  }
  chats.showsDid("made", (a, id, did) => madeNow(chats.open(a), id, did.page))
  // Before the messages of a chat or a bot go, since they say which files it had. `keep`: the person keeps the files.
  // What only waited to go in is nobody's file after that, and goes with the others that were never sent, unless it is kept.
  chats.onRemove((db, a, { chat, bot }, keep) => { if (keep) db.prepare("UPDATE files SET sent = 1 WHERE id IN (SELECT x.file FROM waiting_files x JOIN waiting w ON w.nr = x.waiting JOIN chats c ON c.id = w.chat WHERE w.text IS NOT NULL AND (c.id = ?1 OR c.parent = ?1 OR c.bot = ?2))").run({ 1: chat ?? null, 2: bot ?? null }); return remove(db, a, keep ? [] : (chat !== undefined
    ? db.prepare(onlyThere).all({ 1: chat })
    // A file goes with all its versions, so it stays if another bot has any of them.
    : db.prepare("SELECT x.file AS id FROM file_bots x JOIN files f ON f.id = x.file WHERE x.bot = ?1 AND NOT EXISTS (SELECT 1 FROM file_bots o JOIN files v ON v.id = o.file WHERE o.bot <> ?1 AND (v.id = f.id OR v.first = f.first))").all({ 1: bot! })).map((r) => r.id as string)) })

  /** Whether it is still the one that work began on. An app may delete a file and begin another with its ID. */
  const still = (db: Db, f: Row) => any(db, f.id)?.disk === f.disk
  /** It won't come to anything. Its bytes are of no use then. */
  function fail(a: Access, id: string, problem: string, disk?: string): void {
    const db = chats.open(a), f = any(db, id)
    if (!f || (disk !== undefined && f.disk !== disk)) return
    wipe(a, [f.disk, ...transaction(db, () => { db.prepare("UPDATE files SET state = 'failed', problem = ? WHERE id = ?").run(problem, id); return dropCopies(db, id) })])
    changed(a, id)
    if (f.small_of !== null) failWith(a, f.small_of)
  }

  // Reading: one file of each person at a time, so that nobody's twenty hold up another's one.
  const waiting: { a: Access; id: string }[] = [], working = new Map<string, Promise<void>>()
  function read(a: Access, id: string): void {
    if (!waiting.some((w) => w.a.space === a.space && w.id === id)) waiting.push({ a, id })
    next()
  }
  function next(): void {
    while (!signal.aborted && working.size < mostAtOnce) {
      const i = waiting.findIndex((w) => !working.has(w.a.space))
      if (i < 0) return
      const [{ a, id }] = waiting.splice(i, 1) as [typeof waiting[number]]
      working.set(a.space, work(a, id).finally(() => { working.delete(a.space); next() }))
    }
  }
  /** Those of a file that isn't a picture, or won't come to anything. */
  const dropCopies = (db: Db, id: string): string[] => db.prepare("DELETE FROM files WHERE small_of = ? RETURNING disk").all(id).map((r) => r.disk as string)
  const noCopy = "This picture couldn't be read. Add it again."
  /** A picture whose copy is none fails with it. What isn't known to be a picture stays: its own bytes say what it is. */
  function failWith(a: Access, id: string): void {
    const db = chats.open(a), f = any(db, id)
    if (f?.state === "arriving" && isPicture(f.type ?? "") && db.prepare("SELECT 1 FROM files WHERE small_of = ? AND state = 'failed'").get(id)) fail(a, id, noCopy, f.disk)
  }
  /** The copy of a picture is here. Only the picture itself stays in it. */
  async function copied(a: Access, f: Row, of: string, bytes: Buffer | undefined): Promise<void> {
    const { id, disk } = f, db = chats.open(a), good = bytes && bare(bytes)
    if (!good || Math.max(good.wide, good.high) > longestSide) return fail(a, id, noCopy, disk)
    const aside = textAt(a, disk)
    await fs.promises.writeFile(aside, good.bytes, { mode: 0o600 })
    await fs.promises.rename(aside, at(a, disk))
    if (!db.isOpen || !still(db, f)) return
    transaction(db, () => { db.prepare("UPDATE files SET state = 'ready', type = 'image/jpeg', wide = ?, high = ? WHERE id = ?").run(good.wide, good.high, id); settle(db, of) })
    changed(a, of)
  }
  /** By file: those whose text couldn't be saved for a bot, and when that is tried again. */
  const later = new Map<string, { at: number; wait: number; full: boolean; /** How far the file `disk` was read. */ place: Place; disk: string }>()
  /** Has its text read if that isn't done, and saves it for each bot that it was given to. */
  async function work(a: Access, id: string): Promise<void> {
    const db = chats.open(a), key = `${a.space}/${id}`, before = later.get(key), wait = before?.wait ?? 60_000
    let place = beginning()
    let f: Row | undefined, waits: string | undefined
    later.delete(key)
    try {
      f = any(db, id)
      if (f?.state === "reading") {
        const from = at(a, f.disk), media = f.small_of === null ? mediaOf(await headOf(from)) : undefined
        if (media) { // it can be large, and has no text
          const type = await played(from, media)
          if (!still(db, f)) return
          wipe(a, transaction(db, () => { db.prepare("UPDATE files SET state = 'ready', type = ? WHERE id = ?").run(type, id); return dropCopies(db, id) }))
          return changed(a, id)
        }
        const looks = await typeIn(from)
        if (f.small_of !== null) return await copied(a, f, f.small_of, looks === "image/jpeg" ? await fs.promises.readFile(from) : undefined)
        if (isPicture(looks)) {
          if (!still(db, f)) return
          transaction(db, () => { db.prepare("UPDATE files SET state = 'arriving', type = ?, last = ? WHERE id = ?").run(looks, now(), id); settle(db, id) })
          changed(a, id)
          return failWith(a, id)
        }
        if (before?.disk === f.disk) place = before.place
        roomFor(0)
        const { type, left } = await readFile(textAt(a, f.disk), from, looks, signal, { memory: memory(), room, again: place, limits: reading })
        if (type === "application/zip" && left === undefined) throw new Refused(works)
        const { disk } = f, copies = transaction(db, () => (db.prepare("UPDATE files SET state = 'ready', type = ?, problem = ? WHERE id = ? AND disk = ?").run(type, left ?? null, id, disk).changes ? dropCopies(db, id) : undefined))
        if (copies) { wipe(a, copies); changed(a, id) }
      }
      const without = db.prepare(`SELECT b.bot FROM file_bots b JOIN files f ON f.id = b.file WHERE f.id = ? AND f.state = 'ready' AND ${withText} AND NOT EXISTS (SELECT 1 FROM long WHERE file = b.file AND bot = b.bot AND whole = 1) LIMIT 1`)
      for (let to; f && (to = without.get(id));) {
        try { await long.save(a, { ...((f.maker ?? gotBy(chats.open(a), f)) === to.bot ? { id } : {}), kind: "file", bot: to.bot as string, name: f.name, file: id, texts: linesOf(textAt(a, f.disk)) }, signal) } catch (e) { if (e instanceof NotFound) continue; throw e }
        changed(a, id)
      }
    } catch (e) {
      if (signal.aborted) return // the next start does it
      if (f && still(db, f)) {
        if (!(e instanceof Refused)) console.error(`A file couldn't be read: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`)
        // It was read, and only isn't saved for a bot yet, or its text has no place on a full disk.
        const full = isFull(e)
        waits = full ? waitsForSpace : canPass(e) ? (e.of === "ended" ? waitsForMemory : waitsForReader) : undefined
        if (any(db, id)!.state === "ready" || waits) later.set(key, { at: now() + wait, wait: Math.min(2 * wait, full ? 600_000 : waits ? 3600_000 : day), full, place, disk: f.disk })
        else fail(a, id, e instanceof Refused ? e.message : "Something went wrong on the server. Add the file again.")
        if (waits) try { if (db.prepare("UPDATE files SET problem = ?1 WHERE id = ?2 AND (problem IS NULL OR problem IN (SELECT value FROM json_each(?3)) AND problem <> ?1)").run({ 1: waits, 2: f.small_of ?? id, 3: JSON.stringify(waitings) }).changes) changed(a, f.small_of ?? id) } catch { /* not even this has space now */ }
      }
    } finally {
      if (f && !signal.aborted) {
        const db = chats.open(a), of = f.small_of ?? id
        if (!still(db, f)) wipe(a, [f.disk]) // it was deleted meanwhile
        if (!waits && db.prepare("UPDATE files SET problem = NULL WHERE id = ? AND problem IN (SELECT value FROM json_each(?))").run(of, JSON.stringify(waitings)).changes) changed(a, of)
      }
    }
  }

  /** Lets a bot read these, with all their versions. In a transaction. Gives those whose text has to be saved for it. */
  function give(db: Db, bot: string, ids: string[]): string[] {
    const all = new Set(ids.flatMap((id) => db.prepare("SELECT id FROM files WHERE id = ?1 OR first = (SELECT first FROM files WHERE id = ?1) ORDER BY rowid").all({ 1: id }).map((r) => r.id as string)))
    for (const id of all) db.prepare("INSERT INTO file_bots (file, bot) VALUES (?, ?) ON CONFLICT DO UPDATE SET given = 1").run(id, bot)
    if (all.size) db.prepare("UPDATE files SET sent = 1 WHERE id IN (SELECT value FROM json_each(?))").run(JSON.stringify([...all])) // it is somebody's now, so it stays
    return [...all]
  }
  const given = (a: Access, ids: string[]): void => { for (const id of ids) read(a, id); if (ids.length) tell(a.person) }

  /** By file: the last piece that is being written. Two devices can send the same one at once. */
  const writing = new Map<string, Promise<unknown>>()
  async function inTurn<T>(key: string, f: () => Promise<T>): Promise<T> {
    const mine = (writing.get(key) ?? Promise.resolve()).catch(() => {}).then(f)
    writing.set(key, mine)
    try { return await mine } finally { if (writing.get(key) === mine) writing.delete(key) }
  }

  const usedBy = (db: Db): number => Number(db.prepare("SELECT total(size) AS n FROM files WHERE small_of IS NULL AND state <> 'failed'").get()!.n)
  const tooLarge = (): Refused => {
    const { file, media } = largest()
    if (file === media) return new Refused(saying("This file is too large. One can have up to {size}.", { size: inMb(file!) }))
    return new Refused(media === null ? saying("This file is too large. One can have up to {size}, and sound or video more.", { size: inMb(file!) }) : saying("This file is too large. One can have up to {size}, and sound or video up to {media}.", { size: inMb(file!), media: inMb(media) }))
  }
  const limitOf = (person: string) => (server.db.prepare("SELECT bytes FROM file_limits WHERE person = ?").get(person)?.bytes ?? null) as number | null

  /** The bot that got it from a page, if its answer is still there. */
  const gotBy = (db: Db, f: Row): unknown => db.prepare("SELECT c.bot FROM files f JOIN messages m ON m.id = f.made JOIN chats c ON c.id = m.chat WHERE f.id = ? AND f.first IS NULL").get(f.id)?.bot
  /** Lets this bot read what is in one. Not stopped with the answer, since the file is there now. The next start does it if this one can't. */
  async function readable(a: Access, bot: string, { id, name }: { id: string; name: string }, texts: Iterable<{ text: string }>): Promise<boolean> {
    try { await long.save(a, { id, kind: "file", bot, name, file: id, texts }, signal) } catch (e) {
      if (signal.aborted) throw e
      if (e instanceof NotFound) return true // deleted since
      console.error(`A file couldn't be saved for reading: ${(e as Error).name}`)
      return false
    }
    return true
  }
  /** Adds one to the answer that is being written in this chat, once `write` put its bytes there. */
  async function add(a: Access, chat: string, f: { id: string; disk: string; name: string; type: string; size: number; source: Writing | null; problem?: string | undefined; before: { id: string; first: string } | undefined }, stopped: AbortSignal, write: () => Promise<void>): Promise<void> {
    const db = chats.open(a), { bot } = chats.get(a, chat)
    try {
      roomFor(f.size)
      fs.mkdirSync(folder(a), { recursive: true, mode: 0o700 })
      await write()
      stopped.throwIfAborted()
      if (!db.isOpen) throw new Error("The server stopped")
      transaction(db, () => {
        const message = db.prepare("SELECT id FROM messages WHERE chat = ? AND state = 'writing'").get(chat)?.id as string | undefined, limit = limitOf(a.person)
        if (message === undefined || (f.before && !find(db, f.before.id))) throw new NotFound()
        if (limit !== null && usedBy(db) + f.size > limit) throw new Refused("There is no room left for this person's files. They can delete some, or ask the owner of this Fenir for more room.")
        db.prepare("INSERT INTO files (id, disk, name, type, size, has, last, created, sent, state, made, problem, source, first, maker) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'ready', ?, ?, ?, ?, ?)").run(f.id, f.disk, f.name, f.type, f.size, f.size, now(), now(), message, f.problem ?? null, f.source, ...(f.source === null ? [null, null] : [f.before?.first ?? f.id, bot]))
        db.prepare("INSERT INTO file_bots (file, bot) VALUES (?, ?)").run(f.id, bot)
        // Whoever the person gave it to gets the new version too.
        if (f.before) db.prepare(`INSERT INTO file_bots (file, bot) SELECT ?1, b.bot FROM file_bots b JOIN files f ON f.id = b.file WHERE b.file = ?2 AND b.given = 1 AND b.bot <> ?3 AND NOT ${ofItself}`).run({ 1: f.id, 2: f.before.id, 3: bot })
        for (const v of f.before ? db.prepare("SELECT id FROM files WHERE first = ? AND id <> ?").all(f.before.first, f.id) : []) showTasks(db, v.id as string)
        addDid(db, message, { kind: "made", id: f.id, ...(f.source === null ? { page: true as const } : {}) }) // with the file, so that it is shown also if the answer is stopped now
      })
    } catch (e) {
      wipe(a, [f.disk])
      throw isFull(e) ? new NoSpace(noSpace) : e
    }
    chats.saved(a.space)
    tell(a.person)
  }
  /** The files that this bot has with this code or name, the newest first. */
  function filesOf(db: Db, bot: string, what: string): Row[] {
    const start = idOf(what), low = (x: string) => short(x, 1000).toLowerCase()
    const all = db.prepare("SELECT f.* FROM files f JOIN file_bots b ON b.file = f.id WHERE b.bot = ? AND b.given = 1 AND f.small_of IS NULL ORDER BY f.rowid DESC").all(bot) as Row[], codes = new Map(db.prepare("SELECT id, file FROM long WHERE bot = ? AND kind = 'file'").all(bot).map((l) => [l.file, l.id as string]))
    return all.filter((f) => (start === undefined ? low(f.name) === low(what) : f.id.startsWith(start) || codes.get(f.id)?.startsWith(start)))
  }
  /** The newest version of a file that this bot made. */
  function madeBy(db: Db, bot: string, what: string): Row & { first: string } {
    const same = filesOf(db, bot, what), all = db.prepare("SELECT f.* FROM files f JOIN file_bots b ON b.file = f.id WHERE b.bot = ? AND b.given = 1 AND f.maker = ?1 ORDER BY f.rowid DESC").all(bot) as Row[], mine = same.find((f) => f.maker === bot)
    if (!mine) throw new Refused(same.length ? "You didn't make this file, so it stays as it is. Make a new one without `replaces`, under another name." : `You made no file with this code.${all.some((f) => f.maker === bot) ? ` Yours are:\n${all.filter((f) => f.maker === bot).slice(0, 10).map((f) => `${codeOf(f.id)}: "${short(f.name)}"`).join("\n")}` : ""}`)
    return all.find((f) => f.first === mine.first) as Row & { first: string }
  }

  /** It isn't left, and nor is the picture that it is the copy of. At most once an hour. */
  const fresh = (db: Db, id: string): void => { db.prepare("UPDATE files SET last = ?1 WHERE last < ?1 - 3600000 AND id IN (?2, (SELECT small_of FROM files WHERE id = ?2))").run({ 1: now(), 2: id }) }
  /** Those that were already said to have stopped coming, so that apps hear it once. */
  const stalled = new Set<string>()
  function sweep(a: Access): void {
    const db = chats.open(a)
    // What only waits for the computer doesn't get older.
    for (const key of later.keys()) if (key.startsWith(`${a.space}/`)) fresh(db, key.slice(a.space.length + 1))
    for (const f of db.prepare("SELECT id, last FROM files WHERE state = 'arriving' AND last < ?").all(now() - stallsAfter) as { id: string; last: number }[]) {
      if (f.last < now() - day) fail(a, f.id, "Not all of it arrived. Add the file again.")
      else if (!stalled.has(`${a.space}/${f.id}`)) { stalled.add(`${a.space}/${f.id}`); changed(a, f.id) }
    }
    const old = db.prepare("SELECT id FROM files WHERE sent = 0 AND small_of IS NULL AND last < ? AND id NOT IN (SELECT x.file FROM waiting_files x JOIN waiting w ON w.nr = x.waiting WHERE x.file IS NOT NULL AND w.text IS NOT NULL)").all(now() - day).map((r) => r.id as string)
    if (old.length) transaction(db, () => remove(db, a, old))()
    for (const [key, { at, full }] of later) if (at <= now() && (!full || room() > 0) && key.startsWith(`${a.space}/`)) read(a, key.slice(a.space.length + 1))
  }
  /** Those who were here. `chats.open` would make the first bot of anyone else. */
  const everyoneBut = async (what: string, f: (a: Access) => void): Promise<void> => {
    for (const a of everyone()) {
      if (signal.aborted) return
      try { if (server.space(a).prepare("SELECT 1 FROM bots").get()) f(a) } catch (e) { console.error(`${what}: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`) }
      await new Promise((r) => setImmediate(r)) // so that a person who is already there goes first
    }
  }
  const sweeping = setInterval(() => void everyoneBut("Files couldn't be looked through", sweep), sweepEveryMs).unref()

  return {
    /** Goes on with what the last stop left. */
    start: () => everyoneBut("Files couldn't be looked through", (a) => {
      const db = chats.open(a), known = new Set(db.prepare("SELECT disk FROM files WHERE state <> 'failed'").all().map((r) => r.disk as string)), there = fs.existsSync(folder(a)) ? fs.readdirSync(folder(a)) : []
      wipe(a, [...new Set(there.map((n) => n.replace(/\.text$/, "")))].filter((n) => !known.has(n)))
      sweep(a)
      for (const f of db.prepare(`SELECT id FROM files f WHERE state = 'reading' OR (state = 'ready' AND ${withText} AND EXISTS (SELECT 1 FROM file_bots b WHERE b.file = f.id AND NOT EXISTS (SELECT 1 FROM long WHERE file = f.id AND bot = b.bot AND whole = 1)))`).all()) read(a, f.id as string)
      for (const c of chatsToLookAt(db)) look(a, c)
    }),
    /** The app makes the ID, so that asking again begins nothing new. `smallOf`: the picture that this is the copy of. */
    begin(a: Access, id: string, name: string, size: number, smallOf: string | null = null): KeptFile {
      const db = chats.open(a), of = smallOf === null ? undefined : get(db, smallOf), as = of?.name ?? named(name)
      if (size < 1) throw new Refused("This file is empty.")
      const { media } = largest()
      if (media !== null && size > media) throw tooLarge()
      const old: string[] = []
      const made = transaction(db, () => {
        const known = any(db, id)
        if (known) {
          if (known.size !== size || known.name !== as || known.small_of !== smallOf) throw new Refused("Another file already has this ID.")
          return false
        }
        if (!of) roomFor(size)
        if (of) {
          if (of.state === "failed") throw new Refused(of.problem!)
          if (of.type !== null && !isPicture(of.type)) throw new Refused("Only a picture has a copy.")
          if (size > largestCopy) throw new Refused(`The copy of a picture can have up to ${largestCopy / 2 ** 20} MB.`)
          if (db.prepare("SELECT 1 FROM files WHERE small_of = ? AND state IN ('reading', 'ready')").get(of.id)) throw new Refused("This picture has its copy already.")
          old.push(...db.prepare("DELETE FROM files WHERE small_of = ? RETURNING disk").all(of.id).map((r) => r.disk as string)) // one that never came whole
        }
        const limit = of ? null : limitOf(a.person)
        if (limit !== null && usedBy(db) + size > limit) throw new Refused("There is no room for this file. Delete some of your files, or ask the owner of this Fenir for more room.")
        db.prepare("INSERT INTO files (id, disk, name, size, last, created, small_of, state) VALUES (?, ?, ?, ?, ?, ?, ?, 'arriving')").run(id, randomUUID(), as, size, now(), now(), smallOf)
        return true
      })
      wipe(a, old)
      if (made && !of) tell(a.person)
      return shown(db)(any(db, id)!)
    },
    /** The bytes from `from` on. Those that are here already are left as they are. */
    put: (a: Access, id: string, from: number, bytes: Buffer): Promise<KeptFile> => inTurn(`${a.space}/${id}`, async () => {
      const db = chats.open(a), f = any(db, id) ?? get(db, id)
      if (f.state === "failed") throw new Refused(f.problem!)
      if (from > f.has) throw new Gap(f.has)
      if (from + bytes.length > f.size) throw new Refused("This is more than the file was said to have.")
      const more = bytes.subarray(f.has - from)
      if (!more.length) return shown(db)(f)
      const large = f.small_of === null && f.size > (largest().file ?? Infinity) // a small picture can have a larger copy
      if (!f.has && large && more.length < enoughToTell) throw new Refused("The first piece of a large file has to say what kind it is.")
      if (!f.has && (more.length >= enoughToTell || more.length === f.size)) try { if (!isMedia(typeOf(more, more.length === f.size)) && large) throw tooLarge() } catch (e) { fail(a, id, (e as Refused).message); throw e }
      const file = at(a, f.disk)
      try { roomFor(more.length) } catch (e) { fresh(db, id); throw e } // whoever sends it still tries
      try {
        fs.mkdirSync(folder(a), { recursive: true, mode: 0o700 })
        const to = await fs.promises.open(file, f.has ? "r+" : "w", 0o600)
        try { for (let n = 0; n < more.length;) n += (await to.write(more, n, more.length - n, f.has + n)).bytesWritten; await to.datasync() } finally { await to.close() }
      } catch (e) {
        if (isFull(e)) { fresh(db, id); throw new NoSpace(noSpace) }
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e
        fail(a, id, "What was here of this file is gone. Add it again.", f.disk)
        throw new Refused("What was here of this file is gone. Add it again.")
      }
      const has = f.has + more.length, whole = has === f.size
      if (!db.isOpen || !db.prepare("UPDATE files SET has = ?, last = ?, state = ? WHERE id = ? AND disk = ? AND state = 'arriving'").run(has, now(), whole ? "reading" : "arriving", id, f.disk).changes) { if (db.isOpen) wipe(a, [f.disk]); throw new NotFound() } // it was deleted meanwhile
      const of = f.small_of ?? id
      if (f.small_of !== null) db.prepare("UPDATE files SET last = ? WHERE id = ?").run(now(), of) // the picture still comes, as long as its copy does
      if (stalled.delete(`${a.space}/${of}`) || whole) changed(a, of)
      if (whole) read(a, id)
      return shown(db)(any(db, id)!)
    }),
    get(a: Access, id: string): KeptFile { const db = chats.open(a); return shown(db)(get(db, id)) },
    /** Where its bytes are, once all are there. `type`: what a browser is told that it is. */
    content(a: Access, id: string): { file: string; name: string; size: number; type: string } {
      const f = get(chats.open(a), id)
      if (f.state === "failed" || f.state === "arriving") throw new Refused("This file isn't here.")
      return { file: at(a, f.disk), name: f.name, size: f.size, type: harmless(f.type ?? "") ? f.type! : "application/octet-stream" }
    },
    /** Where the small copy of a picture is, for showing it. Browsers can't show every kind, and on a slow connection nobody waits for the large one. */
    picture(a: Access, id: string): { file: string; size: number } {
      const db = chats.open(a), f = db.prepare("SELECT disk FROM files WHERE small_of = ? AND state = 'ready'").get(get(db, id).id)
      if (!f) throw new NotFound()
      const file = at(a, f.disk as string)
      return { file, size: fs.statSync(file).size } // smaller than what came, since only the picture itself is kept
    },
    /** A page of them, the newest first. `words`: only those with all of them in their name. */
    list(a: Access, words = "", before?: string): { files: KeptFile[]; next: string | null } {
      const db = chats.open(a), from = before === undefined ? { created: Number.MAX_SAFE_INTEGER, row: 0 } : db.prepare("SELECT created, rowid AS row FROM files WHERE id = ? AND small_of IS NULL").get(before) as { created: number; row: number } | undefined, some: Row[] = []
      if (!from) throw new NotFound()
      const all = plain(words).split(/\s+/).filter((w) => w)
      for (const f of db.prepare(`SELECT * FROM files f WHERE small_of IS NULL AND ${newest} AND (created, rowid) < (?, ?) ORDER BY created DESC, rowid DESC`).iterate(from.created, from.row) as Iterable<Row>) {
        const name = plain(f.name)
        if (all.every((w) => name.includes(w)) && some.push(f) > page) break
      }
      return { files: some.slice(0, page).map(shown(db)), next: some.length > page ? some[page - 1]!.id : null }
    },
    /** Those that go with a chat when it is deleted. */
    onlyIn(a: Access, chat: string): KeptFile[] {
      const db = chats.open(a)
      return (db.prepare(`SELECT * FROM files f WHERE coalesce(first, id) IN (${onlyThere}) AND ${newest} ORDER BY created, rowid`).all({ 1: chat }) as Row[]).map(shown(db))
    },
    /** What a bot wrote for one that it made. */
    source(a: Access, id: string): MadeText {
      const f = get(chats.open(a), id)
      if (f.source === null) throw new NotFound()
      const text = Array.from(linesOf(textAt(a, f.disk)), (l) => l.text).join("")
      return { source: f.source, text, ...(f.source === "table" ? { sheets: showsTable(text, kindOf(f.name).built) } : {}) }
    },
    /** Makes a file out of what a bot wrote in the answer that is being written in this chat. Gives what the bot is told. `replaces`: one that it made before, by its code or its name. */
    async make(a: Access, chat: string, { name, content, replaces }: { name: string; content: string; replaces?: string }, stopped: AbortSignal): Promise<string> {
      const last = named(name.replace(/[/\\]+$/, "").replace(/^.*[/\\]/s, "")), as = /\.[\p{L}\p{N}]+$/u.test(last) ? last : `${last}.md`, db = chats.open(a), { bot } = chats.get(a, chat)
      const kind = ((): ReturnType<typeof kindOf> => { try { return kindOf(as) } catch (e) { throw e instanceof CantMake ? new Refused(e.message) : e } })()
      const before = replaces === undefined ? undefined : madeBy(db, bot, replaces), zone = hereZone(db) ?? ownZone(db)
      const { data, text, notes } = await inTurn(`${a.space}/making`, () => buildAside({ name: as, content, paper: letters.test(zone ?? "") ? letter : a4 }, AbortSignal.any([stopped, signal])))
      const most = largest().file
      if (most !== null && data.length > most) throw new Refused(`This came out too large. A file can have up to ${inMb(most)}.`)
      const id = randomUUID(), disk = randomUUID()
      await add(a, chat, { id, disk, name: as, type: kind.type, size: data.length, source: kind.source, before }, stopped, async () => {
        await fs.promises.writeFile(at(a, disk), data, { mode: 0o600, flush: true })
        await fs.promises.writeFile(textAt(a, disk), `{}\n${JSON.stringify({ text })}\n`, { mode: 0o600, flush: true })
      })
      if (!await readable(a, bot, { id, name: as }, [{ text }])) notes.push("You can't read it again yet.")
      if (before) read(a, id)
      return [`Made: ${codeOf(id)}, "${short(as, 200)}"${before ? `, a new version of ${codeOf(before.id)}` : ""}. The person sees it below your answer, where they can open and download it.`, ...notes].join("\n")
    },
    /** Keeps what a page offered in the browser of a bot, below the answer that is being written in this chat. Of any kind, also if nobody here can read it. `secrets`: what the bot must not read. Only the person's own file still has them. Gives what the bot is told. */
    async got(a: Access, chat: string, { name, data, secrets }: { name: string; data: Buffer; secrets: string[] }, stopped: AbortSignal): Promise<string> {
      const as = named(name), id = randomUUID(), disk = randomUUID(), { bot } = chats.get(a, chat), end = AbortSignal.any([stopped, signal])
      if (!data.length) throw new Refused("It is empty.")
      let type = "application/octet-stream", reads = false, problem: string | undefined
      const f = { id, disk, name: as, get type() { return type }, get problem() { return problem }, size: data.length, source: null, before: undefined }
      await inTurn(`${a.space}/making`, () => add(a, chat, f, stopped, async () => {
        await fs.promises.writeFile(at(a, disk), data, { mode: 0o600, flush: true })
        try {
          const media = mediaOf(data)
          if (media) type = await played(at(a, disk), media)
          else {
            type = typeOf(data)
            if (isPicture(type)) return
            const read = await readFile(textAt(a, disk), at(a, disk), type, end, { memory: memory(), room, limits: reading })
            type = read.type
            problem = read.left
            reads = type !== "application/zip" || read.left !== undefined
            if (reads && secrets.length) await without(textAt(a, disk), secrets, end)
          }
        } catch (e) { if (!(e instanceof Refused)) throw e }
        if (!reads) await fs.promises.writeFile(textAt(a, disk), `{}\n${JSON.stringify({ text: "Fenir can't read what is in this file." })}\n`, { mode: 0o600, flush: true })
      }))
      const picture = isPicture(type)
      if (!picture && !await readable(a, bot, { id, name: as }, linesOf(textAt(a, disk)))) reads = false
      return `Downloaded: ${codeOf(id)}, "${short(as, 200)}", ${data.length} bytes. The person sees it below your answer. ${picture ? "It is a picture, which you can't see." : reads ? "`read` gives you what is in it." : "You can't read what is in it."}`
    },
    /** A file that this chat's bot was given, or made, or got from a page: by its code or its name, the newest. `named`: the person sent it or wrote its name here, or where they asked for this task. Only what they wrote themselves counts. */
    forPage(a: Access, chat: string, what: string): { id: string; name: string; type: string; size: number; named: boolean; data(): Promise<Buffer> } {
      const db = chats.open(a), { bot } = chats.get(a, chat), all = filesOf(db, bot, what), f = all.find((x) => x.name === what) ?? all[0], read = unforgotten(db)
      if (!f) throw new Refused("You have no file with this code or name.")
      // Where others have that name too, it doesn't say which one they mean. Versions of one file aren't others.
      const only = new Set(filesOf(db, bot, f.name).map((x) => x.first ?? x.id)).size === 1
      if (f.state === "failed" || f.state === "arriving") throw new Refused("This file isn't here.")
      const theirs = db.prepare("SELECT id, text FROM messages WHERE sender = 'person' AND (chat = ?1 OR id IN (SELECT value FROM tasks, json_each(tasks.asked) WHERE tasks.chat = ?1))").all(chat) as { id: string; text: string }[]
      const sent = db.prepare("SELECT 1 FROM message_files WHERE message = ? AND file = ?"), long = db.prepare("SELECT id FROM long WHERE bot = ? AND file = ?").get(bot, f.id)?.id as string | undefined
      return {
        id: f.id, name: f.name, type: f.type ?? "application/octet-stream", size: f.size, named: theirs.some((m) => sent.get(m.id, f.id) || names(read(m.id, m.text), only ? f.name : "", [codeOf(f.id), ...(long ? [codeOf(long)] : [])])),
        data: () => fs.promises.readFile(at(a, f.disk)),
      }
    },
    /** Lets one more of the person's bots read a file of theirs. Twice does no harm. */
    give(a: Access, id: string, bot: string): KeptFile {
      const db = chats.open(a), f = get(db, id)
      chats.bot(a, bot)
      if (f.state !== "ready" && f.state !== "reading") throw new Refused("This file isn't here.")
      given(a, transaction(db, () => give(db, bot, [id])))
      return shown(db)(get(db, id))
    },
    /** Takes that back. What the bot has read by then stays in its chats. */
    takeBack(a: Access, id: string, bot: string): KeptFile {
      const db = chats.open(a)
      get(db, id)
      chats.bot(a, bot)
      transaction(db, () => {
        if (db.prepare(`SELECT 1 FROM files f, (SELECT ?2 AS bot) b WHERE f.id = ?1 AND ${ofItself}`).get({ 1: id, 2: bot })) throw new Refused("This bot has the file from one of its chats, or made it. Delete the file to take it away.")
        const all = { 1: bot, 2: JSON.stringify(db.prepare("SELECT id FROM files WHERE id = ?1 OR first = (SELECT first FROM files WHERE id = ?1)").all({ 1: id }).map((r) => r.id)) }, those = "WHERE bot = ?1 AND file IN (SELECT value FROM json_each(?2))"
        // One that also waits with a message for this bot goes back to waiting.
        db.prepare(`UPDATE file_bots SET given = 0 ${those}`).run(all)
        db.prepare(`DELETE FROM file_bots ${those} AND file NOT IN (SELECT x.file FROM waiting_files x JOIN waiting w ON w.nr = x.waiting JOIN chats c ON c.id = w.chat WHERE x.file IS NOT NULL AND w.text IS NOT NULL AND c.bot = ?1)`).run(all)
        db.prepare(`DELETE FROM long ${those} AND file NOT IN (SELECT file FROM file_bots WHERE bot = ?1)`).run(all)
      })
      emptyLog(db)
      tell(a.person)
      return shown(db)(get(db, id))
    },
    /** The same for those that the person names to a bot which doesn't have them: by the whole name, the newest, or by a code. Only for what they wrote themselves, once it is in the chat. `files`: what comes along. `before`: what was there already, which gives nothing again. In a transaction. Gives what to do once that is saved. */
    giveNamed(db: Db, a: Access, bot: string, text: string, files: string[] = [], before = ""): () => void {
      const has = "(f.id IN (SELECT value FROM json_each(?2)) OR EXISTS (SELECT 1 FROM file_bots b WHERE b.file = f.id AND b.bot = ?1 AND b.given = 1))", of = { 1: bot, 2: JSON.stringify(files) }
      const codes = (x: string) => new Set(flat(x).match(/(?<![\p{L}\p{N}-])f-[a-z0-9][a-z0-9-]{7}(?![\p{L}\p{N}-])/gu) ?? [])
      const ids = [...codes(text).difference(codes(before))].flatMap((code) => db.prepare(`SELECT f.id FROM files f WHERE f.state IN ('ready', 'reading') AND f.small_of IS NULL AND NOT ${has} AND (substr(f.id, 1, 8) = ?3 OR EXISTS (SELECT 1 FROM long WHERE file = f.id AND substr(id, 1, 8) = ?3)) LIMIT 1`).all({ ...of, 3: code.slice(2) }).map((r) => r.id as string))
      const all = db.prepare(`SELECT f.id, f.name, ${has} AS has FROM files f WHERE f.state IN ('ready', 'reading') AND f.small_of IS NULL ORDER BY f.rowid DESC`).all(of) as { id: string; name: string; has: number }[], called = all.map((f) => f.name)
      for (const name of namedIn(text, called).difference(namedIn(before, called))) {
        const same = all.filter((f) => flat(f.name) === name)
        if (!same.some((f) => f.has)) ids.push(same[0]!.id)
      }
      const some = give(db, bot, ids)
      return () => given(a, some)
    },
    /** The same by itself. */
    giveSaid(a: Access, bot: string, text: string, before = ""): void { const db = chats.open(a); transaction(db, () => this.giveNamed(db, a, bot, text, [], before))() },
    /** A picture that this bot has, if this is the code or name of one, as a model gets it. Of sound and video it says that no model gets them. */
    async pictureFor(a: Access, bot: string, what: string): Promise<{ name: string; code: string; jpeg: string; width: number; height: number } | undefined> {
      const db = chats.open(a), f = filesOf(db, bot, what)[0]
      if (f?.state === "ready" && isMedia(f.type)) throw new Refused(`This is a ${isVideo(f.type) ? "video" : "sound recording"}, and you can't hear or watch it. Say that if they ask what is in it.`)
      if (!f || !isPicture(f.type ?? "")) return undefined
      const small = db.prepare("SELECT disk, wide, high FROM files WHERE small_of = ? AND state = 'ready'").get(f.id) as { disk: string; wide: number; high: number } | undefined
      return small && { name: f.name, code: codeOf(f.id), jpeg: (await fs.promises.readFile(at(a, small.disk))).toString("base64"), width: small.wide, height: small.high }
    },
    /** Waits until all that this bot was given can be read by it, if that is under way. */
    async ready(a: Access, bot: string, stopped: AbortSignal): Promise<void> {
      const lacks = () => chats.open(a).prepare(`SELECT 1 FROM file_bots b JOIN files f ON f.id = b.file WHERE b.bot = ? AND b.given = 1 AND (f.state = 'reading' OR (f.state = 'ready' AND ${withText} AND NOT EXISTS (SELECT 1 FROM long WHERE file = f.id AND bot = b.bot AND whole = 1))) LIMIT 1`).get(bot) !== undefined
      while (!stopped.aborted && (working.has(a.space) || waiting.some((w) => w.a.space === a.space)) && lacks()) await (working.get(a.space) ?? Promise.race(working.values()))
    },
    remove(a: Access, id: string): void {
      const db = chats.open(a)
      transaction(db, () => remove(db, a, [get(db, id).id]))()
    },
    /** Adds them to a message that was just saved, and gives them to its bot. In the caller's transaction. Gives what to do once that is saved. `waits`: the message isn't in its chat yet, and its files are read meanwhile. */
    attach(db: Db, a: Access, message: string, bot: string, ids: string[], waits = false): () => void {
      for (const [nr, id] of ids.entries()) {
        const f = get(db, id)
        if (f.state === "failed") throw new Refused(`"${f.name}" can't be sent. ${f.problem}`)
        if (waits) db.prepare("INSERT INTO waiting_files (waiting, nr, file, name) SELECT nr, ?, ?, ? FROM waiting WHERE id = ?").run(nr, id, f.name, message)
        else db.prepare("INSERT INTO message_files (message, nr, file, name) VALUES (?, ?, ?, ?)").run(message, nr, id, f.name)
        db.prepare("INSERT INTO file_bots (file, bot, given) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET given = max(given, excluded.given)").run(id, bot, Number(!waits))
        if (!waits) db.prepare("UPDATE files SET sent = 1 WHERE id = ?").run(id)
      }
      return () => { for (const id of ids) if (find(db, id)?.state === "ready") read(a, id); if (ids.length) tell(a.person) }
    },
    /** Those of a message that was taken back and thrown away. One that is in another message by now, or waits with one, stays. */
    dropUnsent(a: Access, ids: string[]): void {
      const db = chats.open(a), gone = ids.filter((id) => find(db, id)?.sent === 0 && !db.prepare("SELECT 1 FROM waiting_files x JOIN waiting w ON w.nr = x.waiting WHERE x.file = ? AND w.text IS NOT NULL").get(id))
      if (gone.length) transaction(db, () => remove(db, a, gone))()
    },
    /** How much everyone's files take, for the owner. Anyone else sees their own. */
    space(a: Access): Spaces {
      const all = roleAtHome(server, a) === "owner" ? everyone() : [a]
      return { largest: largest(), memory: memory(), people: all.map((b) => ({ person: b.person, name: server.db.prepare("SELECT name FROM people WHERE id = ?").get(b.person)!.name as string, used: usedBy(server.space(b)), limit: limitOf(b.person) })) }
    },
    /** Null: none. It holds for files that are added from now on. */
    limit(a: Access, person: string, bytes: number | null): void {
      if (roleAtHome(server, a) !== "owner") throw new Refused("Only the owner can set how much room each person has.")
      if (!server.db.prepare("SELECT 1 FROM people WHERE id = ?").get(person)) throw new NotFound()
      if (bytes === null) server.db.prepare("DELETE FROM file_limits WHERE person = ?").run(person)
      else server.db.prepare("INSERT INTO file_limits (person, bytes) VALUES (?, ?) ON CONFLICT DO UPDATE SET bytes = excluded.bytes").run(person, bytes)
      tell(person)
    },
    largest,
    /** For everyone, for files that are added from now on. Null: as many bytes as there is space for. */
    setLargest(a: Access, to: Partial<Largest>): void {
      if (roleAtHome(server, a) !== "owner") throw new Refused("Only the owner can set how large a file can be.")
      if (Object.values(to).some((n) => n !== null && n < 1)) throw new Refused("A file has to be allowed to have something in it.")
      const file = to.file === undefined ? largest().file : to.file
      if (typeof to.media === "number" && to.media < (file ?? Infinity)) throw new Refused("Sound and video can't have less than any other file.")
      if (to.file !== undefined) server.changeSetting("largest-file", String(to.file))
      if (to.media !== undefined) server.changeSetting("largest", String(to.media))
      for (const p of everyone()) tell(p.person)
    },
    /** The same for how much memory reading one may take. */
    setMemory(a: Access, bytes: number | null): void {
      if (roleAtHome(server, a) !== "owner") throw new Refused("Only the owner can set how much memory reading a file may take.")
      if (bytes !== null && bytes < leastMemory) throw new Refused("With less than 256 MB, hardly any file could be read.")
      server.changeSetting("memory-for-reading", bytes === null ? "none" : String(bytes))
      for (const p of everyone()) tell(p.person)
    },
    close(): void { stop.abort(new Error("The server stopped")); clearInterval(sweeping) },
  }
}
export type Kept = ReturnType<typeof openKept>
