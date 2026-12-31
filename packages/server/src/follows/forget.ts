// What forgetting takes of the things that a bot means to come back to: those whose words are hidden, those that were saved by an answer that says it, and
// those that say it themselves. If only what was noted later comes from there, only that goes. The database's own rules do the same for what is deleted.
import { whole } from "../memory/readable.ts"
import type { Db } from "../storage.ts"
import type { FollowRow } from "./store.ts"

/** `notes`: it is still there, without these. */
export type Taken = { row: FollowRow; from: string[]; notes: boolean }
type Says = (texts: string[]) => boolean[]

/** Those that say it, by what they are about or only in what was noted. */
export function followsIn(db: Db, bot: string, says: Says): { whole: string[]; notes: string[] } {
  const rows = db.prepare("SELECT id, what || char(10) || why AS text, look || char(10) || known || char(10) || told AS notes FROM follows WHERE bot = ?").all(bot) as { id: string; text: string; notes: string }[]
  const is = says(rows.map((r) => r.text)), notes = says(rows.map((r) => r.notes))
  return { whole: rows.filter((_, i) => is[i]).map((r) => r.id), notes: rows.filter((_, i) => !is[i] && notes[i]).map((r) => r.id) }
}

/** Takes them, once a forget has hidden its places. `ends`: its places in answers that never ended count too. */
export function hiddenFollows(db: Db, bot: string, forget: string, also: { whole: string[]; notes: string[] } = { whole: [], notes: [] }, ends = false): Taken[] {
  const places = "SELECT * FROM hidden WHERE forget = ?2 AND (?3 OR length <> ?4)", values = { 1: bot, 2: forget, 3: Number(ends), 4: whole }
  const get = db.prepare("SELECT * FROM follows WHERE id = ?"), sources = db.prepare("SELECT message FROM follow_sources WHERE follow = ?"), taken: Taken[] = []
  const take = (id: string, notes: boolean) => taken.push({ row: { ...get.get(id) } as FollowRow, from: sources.all(id).map((s) => s.message as string), notes })
  const gone = new Set([...also.whole, ...db.prepare(`SELECT DISTINCT f.id FROM follows f JOIN (${places}) h ON h.message = f.made OR (h.message = f.message AND h.start < f.start + f.length AND h.start + h.length > f.start) WHERE f.bot = ?1`).all(values).map((r) => r.id as string)])
  for (const id of gone) { take(id, false); db.prepare("DELETE FROM follows WHERE id = ?").run(id) }
  const noted = new Set([...also.notes, ...db.prepare(`SELECT DISTINCT s.follow AS id FROM follow_sources s JOIN follows f ON f.id = s.follow JOIN (${places}) h ON h.message = s.message WHERE f.bot = ?1`).all(values).map((r) => r.id as string)])
  for (const id of noted) {
    if (gone.has(id)) continue
    take(id, true)
    db.prepare("DELETE FROM follow_sources WHERE follow = ?").run(id)
    db.prepare("UPDATE follows SET look = '', known = '', told = '', version = version + 1 WHERE id = ?").run(id)
  }
  return taken
}

/** They come back, once a forget's places are shown again. Gives those that a later forget is about too, with which one of `later` that is. */
export function putBack(db: Db, taken: Taken[], later: { id: string; says: Says }[]): [number, Taken][] {
  const stay: [number, Taken][] = [], there = db.prepare("SELECT 1 FROM messages WHERE id = ?"), hides = db.prepare("SELECT 1 FROM hidden WHERE forget = ?1 AND (message = ?2 OR message IN (SELECT value FROM json_each(?3)) OR (message = ?4 AND start < ?5 AND start + length > ?6))")
  for (const t of taken) {
    const { row: r, from, notes } = t
    const by = later.findIndex((l) => l.says([[r.what, r.why, r.look, r.known, r.told].join("\n")])[0] || hides.get({ 1: l.id, 2: r.made, 3: JSON.stringify(from), 4: r.message, 5: r.start + r.length, 6: r.start }))
    if (by >= 0) { stay.push([by, t]); continue }
    if (!there.get(r.message) || !from.every((m) => there.get(m))) continue // it was deleted since
    if (notes) { // what was noted since then stays
      if (!db.prepare("UPDATE follows SET look = ?, known = ?, told = ?, version = version + 1 WHERE id = ? AND look = '' AND known = '' AND told = ''").run(r.look, r.known, r.told, r.id).changes) continue
    } else {
      const names = Object.keys(r)
      if (!db.prepare(`INSERT INTO follows (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")}) ON CONFLICT DO NOTHING`).run(...Object.values(r) as (string | number | null)[]).changes) continue
    }
    for (const m of from) db.prepare("INSERT INTO follow_sources (follow, message) VALUES (?, ?) ON CONFLICT DO NOTHING").run(r.id, m)
  }
  return stay
}
