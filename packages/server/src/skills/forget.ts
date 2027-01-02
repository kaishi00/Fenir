// Forgetting reaches what a bot saved as a skill, in all of its versions, also what
// another one saved in work that it had handed over. What the person wrote or brought
// stays as it is, and `places` names it to them.
import { about, placesIn, type Fact } from "../memory/places.ts"
import { ofBot } from "../handing.ts"
import type { Db } from "../storage.ts"
import { estimate } from "../tokens.ts"
import { changedIn } from "./changed.ts"
import { headerOf, written } from "./header.ts"
import { needsOf } from "./needs.ts"

type Value = string | number | bigint | null | Uint8Array
type Rows = Record<string, Value>[]
const tables = { skills: "id", skill_versions: "skill", skill_files: "skill", skill_bots: "skill", skill_uses: "skill" } as const
/** One as it was before, for as long as a forget can be taken back. `gone`: nothing was left of it. `left`: what it had then. */
export type Before = { skill: string; rows: { [K in keyof typeof tables]: Rows }; gone: boolean; left: string }

const rowsOf = (db: Db, skill: string): Before["rows"] => Object.fromEntries(Object.entries(tables).map(([t, column]) => [t, db.prepare(`SELECT * FROM ${t} WHERE ${column} = ?`).all(skill)])) as Before["rows"]
/** Its version and its texts, to see whether anyone has changed it since. */
const stateOf = (db: Db, skill: string): string => JSON.stringify(db.prepare("SELECT path, since, hex(data) AS data FROM skill_files WHERE skill = ? ORDER BY path, since").all(skill))

/** A text without the sentences about these facts, and without the signs of a list that are left of them. */
function without(db: Db, facts: Fact[], text: string): string {
  let out = text
  for (const p of placesIn(db, facts, [{ id: "", text }]).sort((a, b) => b.start - a.start)) out = `${out.slice(0, p.start)}\0${out.slice(p.start + p.length)}`
  return out.split("\n").flatMap((l) => (!l.includes("\0") ? [l] : /[\p{L}\p{N}]/u.test(l.replace(/^\s*\d+[.)]/, "")) ? [l.replace(/ *\0/g, "").trimEnd()] : [])).join("\n").replace(/\n{3,}/g, "\n\n").trim()
}

/** Takes the facts out of what a bot saved. One whose name or description is about them, or that has no instructions left, goes whole. In the caller's transaction. */
export function forgetIn(db: Db, bot: string, facts: Fact[]): Before[] {
  return db.prepare(`SELECT id, version, name FROM skills s WHERE origin = 'bot' AND (bot = ? OR EXISTS (SELECT 1 FROM skill_saves x JOIN messages m ON m.id = x.message JOIN chats c ON c.id = m.chat WHERE x.skill = s.id AND ${ofBot("c", "m.id")}))`).all(bot, bot).flatMap((s): Before[] => {
    const skill = s.id as string, files = db.prepare("SELECT path, since, until, data FROM skill_files WHERE skill = ?").all(skill) as { path: string; since: number; until: number | null; data: Uint8Array }[]
    const next = files.map((f) => {
      const text = Buffer.from(f.data).toString(), h = headerOf(text), name = h?.name ?? s.name as string, description = without(db, facts, h?.description ?? ""), body = without(db, facts, h?.body ?? "")
      const named = about(db, facts, [name.replaceAll("-", " ")])[0]!
      if (!named && description === (h?.description ?? "") && body === (h?.body ?? "").trim()) return { f, same: true }
      return named || !description || !body ? { f, gone: true } : { f, text: written(name, description, body), h: { description, body } }
    })
    if (next.every((n) => n.same)) return []
    const before = { skill, rows: rowsOf(db, skill) }, now = next.find((n) => n.f.until === null)!
    if (now.gone) {
      changedIn(db, skill, { gone: true })
      db.prepare("DELETE FROM skills WHERE id = ?").run(skill)
      return [{ ...before, gone: true, left: "" }]
    }
    for (const n of next) {
      if (n.gone) { // an older one, of which nothing can stay
        db.prepare("DELETE FROM skill_versions WHERE skill = ? AND version >= ? AND version < ?").run(skill, n.f.since, n.f.until)
        db.prepare("DELETE FROM skill_files WHERE skill = ? AND path = ? AND since = ?").run(skill, n.f.path, n.f.since)
      } else if (n.text) db.prepare("UPDATE skill_files SET data = ? WHERE skill = ? AND path = ? AND since = ?").run(Buffer.from(n.text), skill, n.f.path, n.f.since)
    }
    if (now.h) db.prepare("UPDATE skills SET description = ?, tokens = ?, needs = ? WHERE id = ?").run(now.h.description, estimate(now.h.body), JSON.stringify({ ...needsOf({}, now.h.body, [now.f.path]), said: true }), skill)
    db.prepare("DELETE FROM skill_meanings WHERE skill = ?").run(skill)
    changedIn(db, skill, { gone: false })
    return [{ ...before, gone: false, left: stateOf(db, skill) }]
  })
}

/** Puts them back as they were, but for those that somebody has changed since. In the caller's transaction. */
export function restore(db: Db, all: Before[]): void {
  for (const { skill, rows, gone, left } of all) {
    const there = db.prepare("SELECT name FROM skills WHERE id = ?").get(skill)
    if (gone ? there : !there || stateOf(db, skill) !== left) continue
    const bots = new Set(db.prepare("SELECT id FROM bots").all().map((b) => b.id)), put = (t: keyof typeof tables, some: Rows) => { for (const r of some) db.prepare(`INSERT INTO ${t} (${Object.keys(r).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`).run(...Object.values(r)) }
    if (gone) {
      // Another one can have its name by now.
      const free = rows.skill_bots.filter((b) => bots.has(b.bot as string) && !db.prepare("SELECT 1 FROM skill_bots b JOIN skills s ON s.id = b.skill WHERE b.bot = ? AND s.name = ? COLLATE NOCASE").get(b.bot!, rows.skills[0]!.name!))
      db.prepare("DELETE FROM gone_skills WHERE skill = ?").run(skill)
      put("skills", rows.skills)
      put("skill_bots", free)
      put("skill_uses", rows.skill_uses.filter((u) => bots.has(u.bot as string)))
    } else {
      const { description, tokens, needs } = rows.skills[0]!
      db.prepare("UPDATE skills SET description = ?, tokens = ?, needs = ? WHERE id = ?").run(description!, tokens!, needs!, skill)
      db.prepare("DELETE FROM skill_versions WHERE skill = ?").run(skill)
      db.prepare("DELETE FROM skill_files WHERE skill = ?").run(skill)
      db.prepare("DELETE FROM skill_meanings WHERE skill = ?").run(skill)
    }
    put("skill_versions", rows.skill_versions)
    put("skill_files", rows.skill_files)
    if (!gone) changedIn(db, skill, { gone: false }) // what was said meanwhile rests on the other text
  }
}

/** The cards that hold one of the facts go, and what a card was called that the person turned down. Gives their IDs. */
export function forgetCards(db: Db, bot: string, facts: Fact[]): string[] {
  const all = db.prepare(`SELECT s.id, s.wanted FROM skill_saves s JOIN messages m ON m.id = s.message JOIN chats c ON c.id = m.chat WHERE ${ofBot("c", "m.id")} AND s.wanted IS NOT NULL`).all(bot) as { id: string; wanted: string }[]
  const text = (w: { name: string; description?: string; text?: string }) => `${w.name.replaceAll("-", " ")}. ${w.description ?? ""}\n${w.text ?? ""}`, is = about(db, facts, all.map((s) => text(JSON.parse(s.wanted))))
  const gone = all.filter((_, i) => is[i]).map((s) => s.id)
  for (const id of gone) db.prepare("DELETE FROM skill_saves WHERE id = ?").run(id)
  return gone
}

/** Skills of a bot that say it too and that only the person changes. */
export const saidIn = (db: Db, bot: string, facts: Fact[]): { id: string; name: string }[] =>
  (db.prepare("SELECT s.id, s.name, s.description, (SELECT data FROM skill_files f WHERE f.skill = s.id AND f.path = 'SKILL.md' AND f.until IS NULL) AS data FROM skills s JOIN skill_bots b ON b.skill = s.id WHERE b.bot = ?1 AND NOT (s.origin = 'bot' AND s.bot = ?1) ORDER BY s.name").all({ 1: bot }) as { id: string; name: string; description: string; data: Uint8Array }[])
    .filter((s) => placesIn(db, facts, [{ id: s.id, text: `${s.name.replaceAll("-", " ")}. ${s.description}\n${headerOf(Buffer.from(s.data).toString())?.body ?? ""}` }]).length).map(({ id, name }) => ({ id, name }))
