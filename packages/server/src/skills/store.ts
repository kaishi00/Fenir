// A person's skills, their versions and which of their bots have them. Every
// function takes an Access, and what is done for a bot names it too, so no bot
// finds what only another one has. Fenir never turns off, merges or deletes a
// skill by itself.
import { saying, type Skill, type SkillFile, type SkillLook, type SkillVersion, type SkillWhole } from "@fenir/protocol"
import { findBot } from "../bots.ts"
import type { Chats } from "../chats.ts"
import { HasSecret, Refused } from "../commands.ts"
import { looksSecret } from "../memory/secrets.ts"
import { emptyLog, NotFound, transaction, type Access, type Db, type Server } from "../storage.ts"
import { estimate } from "../tokens.ts"
import { changedIn } from "./changed.ts"
import { headerOf, rewritten, written, type Header } from "./header.ts"
import { mostOf, skillLimitsOf } from "./limits.ts"
import { fitsNow, needsOf, type Needs } from "./needs.ts"
import { BadZip, clash, safePath, samePath, unzip, zipped, type File, type Most } from "../zip.ts"

/** As the standard has it. */
const most = { name: 64, description: 1024 }
const main = "SKILL.md"
/** Exported it is in a folder with the skill's name, and still has to fit. */
const longestPath = 300

/** What Fenir reads of a skill's files. */
type Read = { name: string; description: string; compatibility: string | null; also: string[]; needs: Needs; tokens: number; body: string }
export type Row = { id: string; name: string; description: string; origin: Skill["origin"]; bot: string | null; version: number; created: number; changed: number; off: number; pinned: number; needs: string; tokens: number }

/** A name for what is written in Fenir, as the standard has it: "Trip plan" becomes "trip-plan". */
export const slug = (name: string): string => name.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "")
/** As the files of one that is written in Fenir. */
export function filesOf(name: string, description: string, instructions: string): File[] {
  if (!instructions.trim()) throw new Refused("A skill needs instructions.")
  return [{ path: main, data: Buffer.from(written(slug(name), description.replace(/\s+/g, " ").trim(), instructions)) }]
}

/** What a zip file or a path can't be is told to the person as any other refusal. */
function sound<T>(f: () => T): T { try { return f() } catch (e) { throw e instanceof BadZip ? new Refused(e.message) : e } }
export const unpacked = (zip: Buffer, most: Most): File[] => sound(() => unzip(zip, most))

/** Undefined for a file that isn't text. */
export function textOf(data: Uint8Array): string | undefined {
  try { const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data); return text.includes("\0") ? undefined : text } catch { return undefined }
}

const rubbish = /(?:^|\/)(?:__MACOSX\/|\.DS_Store$|Thumbs\.db$)/
/** The skill's own files, by path. A folder around all of them is left out, and what a computer adds by itself. */
function tidy(all: File[]): File[] {
  for (const { path } of all) sound(() => safePath(path)) // before anything is taken off it
  let files = all.filter((f) => !rubbish.test(f.path))
  const around = files.some((f) => f.path === main) ? undefined : files[0]?.path.split("/", 1)[0]
  if (around !== undefined && files.every((f) => f.path.startsWith(`${around}/`))) files = files.map((f) => ({ ...f, path: f.path.slice(around.length + 1) }))
  if (!files.some((f) => f.path === main)) throw new Refused("There is no SKILL.md at the top of this. Each skill is a folder with a file of that name.")
  const long = files.find((f) => f.path.length > longestPath), twice = clash(files.map((f) => f.path))
  if (long) throw new Refused(saying("A path in a skill has at most {most} characters. This is longer: {path}.", { most: longestPath, path: JSON.stringify(long.path.slice(0, 80)) }))
  if (twice !== undefined) throw new Refused(saying("This holds {path} twice.", { path: JSON.stringify(twice.slice(0, 80)) }))
  return files.sort((a, b) => (a.path === main ? -1 : b.path === main ? 1 : a.path < b.path ? -1 : 1))
}

/** Only what comes in is held to this. What is there already stays, and can still be changed, when the owner sets less. */
function small(files: File[], most: Most): void {
  if (files.length > most.files) throw new Refused(saying("A skill has at most {most} files. This has {n}.", { most: most.files, n: files.length }))
  if (files.reduce((n, f) => n + f.data.length, 0) > most.bytes) throw new Refused(saying("A skill has at most {most} MB.", { most: most.bytes / 2 ** 20 }))
}

function read(files: File[]): Read {
  const text = textOf(files[0]!.data), h: Header | undefined = text === undefined ? undefined : headerOf(text)
  if (text === undefined) throw new Refused("The SKILL.md isn't a text.")
  if (!h) throw new Refused("The SKILL.md has no header. It begins with a line of three dashes, then the name and the description, then three dashes again.")
  const name = h.name?.normalize("NFC") ?? "", description = h.description?.normalize("NFC") ?? ""
  if (!name) throw new Refused("The SKILL.md doesn't say a name.")
  if (name.length > most.name || /[\p{Cc}\u2028\u2029]/u.test(name)) throw new Refused(saying("A skill's name is one line of at most {most} characters.", { most: most.name }))
  if (!description) throw new Refused("The SKILL.md has no description. Without one, no bot would know when to use it.")
  if (description.length > most.description) throw new Refused(saying("A skill's description has at most {most, number} characters. This has {n, number}.", { most: most.description, n: description.length }))
  return { name, description, compatibility: h.compatibility ?? null, also: h.also, needs: needsOf(h, h.body, files.map((f) => f.path)), tokens: estimate(h.body), body: h.body }
}

/** Lines that look like a password or a key, as far as a text has any. */
function secretsIn(files: File[]): { path: string; line: number }[] {
  return files.flatMap(({ path, data }) => {
    const text = textOf(data)
    if (text === undefined || !looksSecret(text)) return []
    const all = text.split("\n"), one = all.map((l) => looksSecret(l))
    // One can also be split over two lines.
    const lines = all.flatMap((l, i) => (one[i] || (i + 1 < all.length && !one[i + 1] && looksSecret(`${l}\n${all[i + 1]}`)) ? [{ path, line: i + 1 }] : []))
    if (lines.length) return lines
    // Over more lines: the last one that it needs, and from there the first.
    const least = (n: number, holds: (k: number) => boolean) => { let low = 1; while (low < n) { const k = (low + n) >> 1; if (holds(k)) n = k; else low = k + 1 } return low }
    const end = least(all.length, (k) => looksSecret(all.slice(0, k).join("\n"))), long = least(end, (k) => looksSecret(all.slice(end - k, end).join("\n")))
    return [{ path, line: end - long + 1 }]
  }).slice(0, 20)
}
const sizes = (files: File[]): SkillFile[] => files.map((f) => ({ path: f.path, size: f.data.length }))

/** The files of a version, the SKILL.md first. */
export const filesIn = (db: Db, skill: string, version: number): File[] =>
  db.prepare("SELECT path, data FROM skill_files WHERE skill = ?1 AND since <= ?2 AND (until IS NULL OR until > ?2) ORDER BY path <> 'SKILL.md', path").all({ 1: skill, 2: version }).map((r) => ({ path: r.path as string, data: Buffer.from(r.data as Uint8Array) }))

function find(db: Db, skill: string): Row {
  const row = db.prepare("SELECT * FROM skills WHERE id = ?").get(skill) as Row | undefined
  if (!row) throw new NotFound()
  return row
}
/** The bots of these that have another one of this name. A name that differs only in its case is the same to a person. */
const taken = (db: Db, name: string, bots: string[], but: string | null): string[] => {
  const has = db.prepare("SELECT s.name FROM skills s JOIN skill_bots b ON b.skill = s.id WHERE b.bot = ? AND s.id IS NOT ?")
  return bots.filter((bot) => has.all(bot, but).some((r) => sameName(r.name as string, name)))
}
function free(db: Db, name: string, bots: string[], but: string | null): void {
  const [bot] = taken(db, name, bots, but)
  if (bot !== undefined) throw new Refused(saying("{bot} already has a skill called {name}. Change that one, or give this another name.", { bot: findBot(db, bot).name, name }))
}

/** `by`: who did it. `anyway`: also with something that looks like a password. `also`: what else is saved with it, if it changes anything. */
export type Change = { by: SkillVersion["by"]; anyway?: boolean | undefined; also?: ((saved: Skill) => void) | undefined }

/** Saves its files as the next version, and what they say. Only what changed is saved again. `keep`: how many versions stay, with this one. The first of an import stays beside them. */
function save(db: Db, skill: string, files: File[], r: Read, by: Change["by"], now: number, keep: number | null): void {
  const { version: last, origin } = find(db, skill), version = last + 1, was = new Map(filesIn(db, skill, last).map((f) => [f.path, f.data]))
  const end = db.prepare("UPDATE skill_files SET until = ? WHERE skill = ? AND path = ? AND until IS NULL"), add = db.prepare("INSERT INTO skill_files (skill, path, since, data) VALUES (?, ?, ?, ?)")
  for (const { path, data } of files) {
    const old = was.get(path)
    was.delete(path)
    if (old?.equals(data)) continue
    if (old) end.run(version, skill, path)
    add.run(skill, path, version, data)
  }
  for (const path of was.keys()) end.run(version, skill, path)
  db.prepare("INSERT INTO skill_versions (skill, version, at, by) VALUES (?, ?, ?, ?)").run(skill, version, now, by)
  db.prepare("UPDATE skills SET version = ?, name = ?, description = ?, needs = ?, tokens = ?, changed = ?, origin = ? WHERE id = ?")
    .run(version, r.name, r.description, JSON.stringify(r.needs), r.tokens, now, origin === "bot" && by === "person" ? "written" : origin, skill)
  // One at a time. So setting a lower number throws away nothing by itself, and only what a new one takes the place of goes.
  if (keep !== null) db.prepare("DELETE FROM skill_versions WHERE skill = ?1 AND version = (SELECT min(version) FROM skill_versions WHERE skill = ?1 AND version <= ?2 AND NOT (version = 1 AND ?3))").run({ 1: skill, 2: version - keep, 3: Number(origin === "imported") })
  db.prepare("DELETE FROM skill_files AS f WHERE skill = ? AND NOT EXISTS (SELECT 1 FROM skill_versions v WHERE v.skill = f.skill AND v.version >= f.since AND (f.until IS NULL OR v.version < f.until))").run(skill)
}
/** Whether two names are one to a person. */
export const sameName = (a: string, b: string): boolean => samePath(a) === samePath(b)
const same = (a: File[], b: File[]) => { const by = new Map(b.map((f) => [f.path, f.data])); return a.length === b.length && a.every((f) => by.get(f.path)?.equals(f.data)) }

/** One that is written in Fenir has a name as the standard wants it. An imported one keeps its own. */
const named = (name: string): void => { if (name !== slug(name)) throw new Refused(saying("A skill's name has small letters, digits and single hyphens. This could be {name}.", { name: slug(name) || "my-skill" })) }

/** `has`: the tools that Fenir has now, by name. `changed`: called after a person's skills have changed. */
export function openSkills(server: Pick<Server, "setting">, chats: Chats, has: () => ReadonlySet<string>, changed: (a: Access) => void = () => {}, now: () => number = Date.now) {
  const shown = (db: Db, rows: Row[]): Skill[] => {
    const bots = db.prepare("SELECT bot FROM skill_bots x JOIN bots b ON b.id = x.bot WHERE skill = ? ORDER BY b.created, b.rowid"), uses = db.prepare("SELECT bot, count(*) AS times, max(at) AS last FROM skill_uses WHERE skill = ? GROUP BY bot ORDER BY times DESC, bot"), tools = has()
    return rows.map((r) => {
      const by = uses.all(r.id) as { bot: string; times: number; last: number }[]
      return {
        id: r.id, name: r.name, description: r.description, origin: r.origin, bot: r.bot, version: r.version, created: r.created, changed: r.changed, off: r.off === 1, pinned: r.pinned === 1, tokens: r.tokens,
        bots: bots.all(r.id).map((b) => b.bot as string), fits: fitsNow(JSON.parse(r.needs), tools),
        used: { last: by.length ? Math.max(...by.map((b) => b.last)) : null, times: by.reduce((n, b) => n + b.times, 0), by: by.map(({ bot, times }) => ({ bot, times })) },
      }
    })
  }
  const one = (db: Db, skill: string): Skill => shown(db, [find(db, skill)])[0]!
  function checked(given: File[], { anyway }: Pick<Change, "anyway">): { files: File[]; r: Read } {
    const files = tidy(given), r = read(files), [first] = anyway ? [] : secretsIn(files)
    if (first) throw new HasSecret(saying("Line {line} of {file} looks like a password, a key or a card number. It would go to a model whenever the skill is used. Take it out, or save it anyway.", { line: first.line, file: first.path }))
    return { files, r }
  }
  /** What `f` does is one change, of which the apps hear once it is saved. */
  function change<T>(a: Access, f: (db: Db) => T): T {
    const db = chats.open(a), result = transaction(db, () => f(db))
    changed(a)
    chats.saved(a.space) // what a message says of a skill can be another now
    return result
  }

  return {
    list(a: Access): Skill[] {
      const db = chats.open(a)
      return shown(db, db.prepare("SELECT * FROM skills ORDER BY name COLLATE NOCASE, created").all() as Row[])
    },
    get(a: Access, skill: string): SkillWhole {
      const db = chats.open(a), row = find(db, skill), files = filesIn(db, skill, row.version), text = textOf(files[0]!.data)!
      return { ...one(db, skill), text, compatibility: headerOf(text)?.compatibility ?? null, files: sizes(files), versions: db.prepare("SELECT version, at, by FROM skill_versions WHERE skill = ? ORDER BY version DESC").all(skill) as SkillVersion[] }
    },
    /** One file as a text, null if it isn't one. */
    file(a: Access, skill: string, path: string, version?: number): string | null {
      const db = chats.open(a), row = find(db, skill), v = version ?? row.version
      if (!db.prepare("SELECT 1 FROM skill_versions WHERE skill = ? AND version = ?").get(skill, v)) throw new NotFound()
      const file = filesIn(db, skill, v).find((f) => f.path === path)
      if (!file) throw new NotFound()
      return textOf(file.data) ?? null
    },
    /** What these files would be as a skill. Nothing is saved. */
    look(a: Access, given: File[]): SkillLook {
      const db = chats.open(a), files = tidy(given)
      small(files, mostOf(server))
      const r = read(files)
      return {
        name: r.name, description: r.description, text: textOf(files[0]!.data)!, compatibility: r.compatibility, also: r.also, files: sizes(files), fits: fitsNow(r.needs, has()), tokens: r.tokens,
        secrets: secretsIn(files), taken: taken(db, r.name, chats.bots(a).map((b) => b.id), null),
      }
    },
    /** The one with this ID, if an app asks again to add it. What may be added now doesn't matter then. */
    added(a: Access, id: string): Skill | undefined {
      const db = chats.open(a)
      return db.prepare("SELECT 1 FROM skills WHERE id = ?").get(id) ? one(db, id) : undefined
    },
    /** One with this ID that is there already stays as it is, since the app only asks again. `made`: the bot that made it. */
    add(a: Access, id: string, given: File[], o: Change & { origin: Skill["origin"]; bots: string[]; made?: string }): Skill {
      const { files, r } = checked(given, o)
      small(files, mostOf(server))
      if (o.origin !== "imported") named(r.name)
      return change(a, (db) => {
        if (db.prepare("SELECT 1 FROM gone_skills WHERE skill = ?").get(id)) throw new Refused("This skill was deleted.")
        if (db.prepare("SELECT 1 FROM skills WHERE id = ?").get(id)) return one(db, id)
        const bots = [...new Set(o.bots)]
        for (const bot of bots) findBot(db, bot)
        free(db, r.name, bots, null)
        const says = o.origin === "imported" ? r.needs : { ...r.needs, said: true } // whoever wrote it here knows that
        db.prepare("INSERT INTO skills (id, name, description, origin, bot, version, created, changed, needs, tokens) VALUES (?, '', '', ?, ?, 0, ?, ?, '', 0)").run(id, o.origin, o.made ?? null, now(), now())
        save(db, id, files, { ...r, needs: says }, o.by, now(), skillLimitsOf(server).versions)
        for (const bot of bots) db.prepare("INSERT INTO skill_bots (skill, bot) VALUES (?, ?)").run(id, bot)
        const saved = one(db, id)
        o.also?.(saved)
        return saved
      })
    },
    /** A new version. `was`: the one it was made from. If there is a newer one, nothing is overwritten. `given` takes the place of all files, or with `only` of those with these paths. `again`: they were its files before. */
    update(a: Access, skill: string, given: File[], o: Change & { was: number; only?: boolean; again?: boolean }): Skill {
      const db = chats.open(a), row = find(db, skill), there = filesIn(db, skill, row.version)
      const { files, r } = checked(o.only ? [...there.filter((f) => !given.some((g) => g.path === f.path)), ...given] : given, o)
      if (!o.again) small(o.only ? given : files, mostOf(server))
      if (row.origin !== "imported") named(r.name)
      return change(a, (db) => {
        const current = find(db, skill)
        if (same(filesIn(db, skill, current.version), files)) return one(db, skill) // also if this was asked before
        if (current.version !== o.was || current.version !== row.version) throw new Refused("This skill was changed somewhere else meanwhile. Nothing is overwritten.")
        free(db, r.name, db.prepare("SELECT bot FROM skill_bots WHERE skill = ?").all(skill).map((b) => b.bot as string), skill)
        save(db, skill, files, { ...r, needs: current.origin === "imported" ? r.needs : { ...r.needs, said: true } }, o.by, now(), skillLimitsOf(server).versions)
        changedIn(db, skill, { gone: false })
        const saved = one(db, skill)
        o.also?.(saved)
        return saved
      })
    },
    /** Its SKILL.md with what the person wrote in Fenir. All else that its header says stays. */
    rewrite(a: Access, skill: string, o: { name: string; description: string; instructions: string }): File[] {
      const db = chats.open(a), row = find(db, skill), [fresh] = filesOf(o.name, o.description, o.instructions)
      if (row.origin !== "imported") return [fresh!]
      const text = textOf(filesIn(db, skill, row.version)[0]!.data)!
      return [{ path: main, data: Buffer.from(rewritten(text, { name: o.name === row.name ? undefined : o.name, description: o.description.replace(/\s+/g, " ").trim() }, o.instructions)) }]
    },
    /** Makes an older version the newest. `was`: the one that was the newest then, so that asking again undoes nothing that came after. */
    back(a: Access, skill: string, version: number, was: number, by: Change["by"] = "person"): Skill {
      const db = chats.open(a)
      find(db, skill)
      if (!db.prepare("SELECT 1 FROM skill_versions WHERE skill = ? AND version = ?").get(skill, version)) throw new NotFound()
      return this.update(a, skill, filesIn(db, skill, version), { by, was, anyway: true, again: true })
    },
    /** Back to what it was before this version, which is its last. That is as it was then, also in who wrote it. */
    takeBack(a: Access, skill: string, version: number, also: () => void): Skill {
      const db = chats.open(a), old = db.prepare("SELECT version, by FROM skill_versions WHERE skill = ? AND version < ? ORDER BY version DESC LIMIT 1").get(skill, version) as Pick<SkillVersion, "version" | "by"> | undefined
      if (!old) throw new NotFound()
      return this.update(a, skill, filesIn(db, skill, old.version), { by: find(db, skill).origin === "bot" ? "bot" : old.by, was: version, anyway: true, again: true, also })
    },
    /** `bots`: all that are to have it. */
    set(a: Access, skill: string, o: { bots?: string[]; off?: boolean; pinned?: boolean }): Skill {
      return change(a, (db) => {
        const row = find(db, skill)
        if (o.bots) {
          for (const bot of o.bots) findBot(db, bot)
          free(db, row.name, o.bots, skill)
          const lose = db.prepare("SELECT bot FROM skill_bots WHERE skill = ? AND bot NOT IN (SELECT value FROM json_each(?))").all(skill, JSON.stringify(o.bots)).map((r) => r.bot as string)
          if (lose.length) changedIn(db, skill, { gone: true, bots: lose })
          db.prepare("DELETE FROM skill_bots WHERE skill = ? AND bot NOT IN (SELECT value FROM json_each(?))").run(skill, JSON.stringify(o.bots))
          for (const bot of o.bots) db.prepare("INSERT INTO skill_bots (skill, bot) VALUES (?, ?) ON CONFLICT DO NOTHING").run(skill, bot)
        }
        if (o.off && !row.off) changedIn(db, skill, { gone: true })
        db.prepare("UPDATE skills SET off = ?, pinned = ? WHERE id = ?").run(Number(o.off ?? row.off === 1), Number(o.pinned ?? row.pinned === 1), skill)
        return one(db, skill)
      })
    },
    remove(a: Access, skill: string, also?: () => void): void {
      change(a, (db) => { find(db, skill); changedIn(db, skill, { gone: true }); db.prepare("DELETE FROM skills WHERE id = ?").run(skill); also?.() })
      emptyLog(chats.open(a))
    },
    /** As a folder in a zip file, with each file as it came. */
    export(a: Access, skill: string): { name: string; zip: Buffer } {
      const db = chats.open(a), row = find(db, skill), name = slug(row.name) || "skill"
      return { name: `${name}.zip`, zip: zipped(filesIn(db, skill, row.version).map((f) => ({ ...f, path: `${name}/${f.path}` }))) }
    },
  }
}
export type Skills = ReturnType<typeof openSkills>
