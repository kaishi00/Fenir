// What forgetting takes of the things that a bot means to come back to: those whose words are hidden, those that were saved by an answer that says it, and
// those that say it themselves. If only what was noted later comes from there, only that goes. The database's own rules do the same for what is deleted.
import { whole } from "../memory/readable.ts"
import type { Db } from "../storage.ts"
import type { FollowRow } from "./store.ts"

/** `answer`: an answer saved it, not a reading. `without`: it is still there without what was noted later, in this version. */
export type Taken = { row: FollowRow; from: string[]; answer: boolean; without?: number }
type Says = (texts: string[]) => boolean[]

/** Those that say it, by what they are about, now or at the beginning, or only in what was noted. */
export function followsIn(db: Db, bot: string, says: Says): { whole: string[]; notes: string[] } {
  const rows = db.prepare("SELECT id, what || char(10) || why || char(10) || coalesce(began ->> 'what', '') || char(10) || coalesce(began ->> 'why', '') AS text, look || char(10) || known || char(10) || told AS notes FROM follows WHERE bot = ?").all(bot) as { id: string; text: string; notes: string }[]
  const is = says(rows.map((r) => r.text)), notes = says(rows.map((r) => r.notes))
  return { whole: rows.filter((_, i) => is[i]).map((r) => r.id), notes: rows.filter((_, i) => !is[i] && notes[i]).map((r) => r.id) }
}

/** What was noted later goes, and what it was at the beginning comes back. Gives its version then. */
function strip(db: Db, id: string): number {
  // The rule for a source that is gone does it, also for one without a source.
  db.prepare("INSERT INTO follow_sources (follow, message) SELECT id, message FROM follows WHERE id = ? ON CONFLICT DO NOTHING").run(id)
  db.prepare("DELETE FROM follow_sources WHERE follow = ?").run(id)
  return db.prepare("SELECT version FROM follows WHERE id = ?").get(id)!.version as number
}

/** Takes them, once a forget has hidden its places. `ends`: its places in answers that never ended count too. */
export function hiddenFollows(db: Db, bot: string, forget: string, also: { whole: string[]; notes: string[] } = { whole: [], notes: [] }, ends = false): Taken[] {
  const places = "SELECT * FROM hidden WHERE forget = ?2 AND (?3 OR length <> ?4)", values = { 1: bot, 2: forget, 3: Number(ends), 4: whole }
  const get = db.prepare("SELECT * FROM follows WHERE id = ?"), sources = db.prepare("SELECT message FROM follow_sources WHERE follow = ?"), answer = db.prepare("SELECT 1 FROM messages WHERE id = ?"), taken: Taken[] = []
  const now = (id: string): Taken => { const row = { ...get.get(id) } as FollowRow; return { row, from: sources.all(id).map((s) => s.message as string), answer: !!answer.get(row.made) } }
  const gone = new Set([...also.whole, ...db.prepare(`SELECT DISTINCT f.id FROM follows f JOIN (${places}) h ON h.message = f.made OR (h.message = f.message AND h.start < f.start + f.length AND h.start + h.length > f.start) WHERE f.bot = ?1`).all(values).map((r) => r.id as string)])
  for (const id of gone) { taken.push(now(id)); db.prepare("DELETE FROM follows WHERE id = ?").run(id) }
  const noted = new Set([...also.notes, ...db.prepare(`SELECT DISTINCT s.follow AS id FROM follow_sources s JOIN follows f ON f.id = s.follow JOIN (${places}) h ON h.message = s.message WHERE f.bot = ?1`).all(values).map((r) => r.id as string)])
  for (const id of noted) if (!gone.has(id)) { const t = now(id); taken.push({ ...t, without: strip(db, id) }) }
  return taken
}

/** They come back, once a forget's places are shown again. Gives what a later forget is about too, with which one of `later` that is. */
export function putBack(db: Db, taken: Taken[], later: { id: string; says: Says }[]): [number, Taken][] {
  const stay: [number, Taken][] = [], there = db.prepare("SELECT 1 FROM messages WHERE id = ?"), version = db.prepare("SELECT version FROM follows WHERE id = ?")
  // What an answer says that is still being written shows once it has ended, and then it is taken again.
  const hides = db.prepare("SELECT 1 FROM hidden WHERE forget = ?1 AND length <> ?2 AND (message = ?3 OR (message = ?4 AND start < ?5 AND start + length > ?6))"), hidesAny = db.prepare("SELECT 1 FROM hidden WHERE forget = ?1 AND length <> ?2 AND message IN (SELECT value FROM json_each(?3))")
  for (const t of taken) {
    const { row: r, from, without } = t, names = Object.keys(r)
    if (without === undefined) {
      const began = JSON.parse(r.began ?? "{}") as { what?: string; why?: string }
      const by = later.findIndex((l) => l.says([`${r.what}\n${r.why}\n${began.what ?? ""}\n${began.why ?? ""}`])[0] || hides.get({ 1: l.id, 2: whole, 3: r.made, 4: r.message, 5: r.start + r.length, 6: r.start }))
      if (by >= 0) { stay.push([by, t]); continue }
      if (!there.get(r.message) || (t.answer && !there.get(r.made))) continue // that was deleted since
      if (!db.prepare(`INSERT INTO follows (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")}) ON CONFLICT DO NOTHING`).run(...Object.values(r) as (string | number | null)[]).changes) continue
    } else {
      if (version.get(r.id)?.version !== without) continue // what happened to it since then counts
      const all = { ...r, version: without + 1 }
      db.prepare(`UPDATE follows SET ${names.map((n) => `${n} = ?`).join(", ")} WHERE id = ?`).run(...Object.values(all) as (string | number | null)[], r.id)
    }
    for (const m of from) if (there.get(m)) db.prepare("INSERT INTO follow_sources (follow, message) VALUES (?, ?) ON CONFLICT DO NOTHING").run(r.id, m)
    const by = later.findIndex((l) => l.says([[r.what, r.why, r.look, r.known, r.told].join("\n")])[0] || hidesAny.get(l.id, whole, JSON.stringify(from)))
    if (by >= 0) stay.push([by, { ...t, without: strip(db, r.id) }])
    else if (!from.every((m) => there.get(m))) strip(db, r.id)
  }
  return stay
}
