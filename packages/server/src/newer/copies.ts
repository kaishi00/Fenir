// A copy of everyone's data from before an update, and the way back to it. The server is stopped for both.
//
//   copies/<id>/copy.json     which version it belongs to and the steps that one knows; written last, so without it the copy isn't whole
//   copies/<id>/ran           the version that came after it has started, so nothing goes back to it by itself anymore
//   copies/<id>/data/         server.db and spaces/<id>/ with space.db and files/
//   aside/<id>/               what was there when Fenir went back, never put back by itself
//   going-back.json           a way back that was begun. The next start ends it
//
// Only what is named here is copied. A runner's record of commands never is, also where its folder is in here: with an older one
// it could run a command a second time. What a file holds never changes, so a second name for it is as good as a copy.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { integer, isId, list, object, text } from "@fenir/protocol"
import { look, open, transaction } from "../storage.ts"
import { houseSteps, spaceSteps } from "../tables.ts"

/** `steps`: all that the program of `version` knows. A database with another one is too new for it. */
export type Copy = { id: string; version: string; at: number; steps: string[] }
const stepsHere = [...houseSteps.map((s) => `house ${s.name}`), ...spaceSteps.map((s) => `space ${s.name}`)]

const exists = (file: string) => fs.existsSync(file)
function sync(at: string): void {
  if (process.platform === "win32" && fs.statSync(at).isDirectory()) return // Windows can't, and its disk journals names by itself
  const fd = fs.openSync(at, process.platform === "win32" ? "r+" : "r")
  try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}
function write(file: string, what: object): void {
  fs.writeFileSync(`${file}.new`, JSON.stringify(what), { mode: 0o600 })
  sync(`${file}.new`)
  fs.renameSync(`${file}.new`, file)
  sync(path.dirname(file))
}
const read = (file: string) => object(JSON.parse(fs.readFileSync(file, "utf8")), path.basename(file))
const folderOf = (dir: string, id: string) => (isId(id) ? path.join(dir, "copies", id) : (() => { throw new Error("Not a copy") })())
const spacesOf = (data: string): string[] => (exists(path.join(data, "spaces")) ? fs.readdirSync(path.join(data, "spaces")).filter((s) => exists(path.join(data, "spaces", s, "space.db"))) : [])
const databases = (data: string): [string, "house" | "space"][] => [["server.db", "house"], ...spacesOf(data).map((s) => [path.join("spaces", s, "space.db"), "space"] as [string, "space"])]

/** Puts what is still in a database's log into it, so that the one file is all of it. */
function settle(file: string): void {
  const db = open(file, [])
  try { if (db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get()!.busy) throw new Error(`${file} is still in use`) } finally { db.close() }
}
/** The databases are copied, for they change, and so is a file that is still arriving. */
function copyData(from: string, to: string): void {
  const put = (file: string) => { fs.copyFileSync(path.join(from, file), path.join(to, file), fs.constants.COPYFILE_FICLONE); sync(path.join(to, file)) }
  fs.mkdirSync(path.join(to, "spaces"), { recursive: true, mode: 0o700 })
  put("server.db")
  for (const s of spacesOf(from)) {
    const at = path.join("spaces", s), files = path.join(at, "files")
    fs.mkdirSync(path.join(to, at), { mode: 0o700 })
    put(path.join(at, "space.db"))
    if (exists(path.join(from, files))) {
      fs.mkdirSync(path.join(to, files), { mode: 0o700 })
      const db = look(path.join(from, at, "space.db"))
      let moving: Set<unknown>
      try { moving = new Set(db.prepare("SELECT disk FROM files WHERE state = 'arriving'").all().map((r) => r.disk)) } finally { db.close() }
      for (const f of fs.readdirSync(path.join(from, files))) {
        try {
          if (moving.has(f)) put(path.join(files, f))
          else fs.linkSync(path.join(from, files, f), path.join(to, files, f))
        } catch (e) { if (!["EPERM", "ENOTSUP", "EMLINK", "EOPNOTSUPP"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e; put(path.join(files, f)) } // a disk without second names
      }
      sync(path.join(to, files))
    }
    sync(path.join(to, at))
  }
  sync(path.join(to, "spaces"))
  sync(to)
}
function roomFor(data: string, dir: string, times = 1): void {
  const needs = times * databases(data).reduce((n, [f]) => n + fs.statSync(path.join(data, f)).size, 0), { bavail, bsize } = fs.statfsSync(dir)
  if (bavail * bsize < needs * 1.1 + 2 ** 26) throw new Error(`There isn't enough room on the disk for a copy of everyone's data. It needs ${Math.ceil((needs * 1.1 + 2 ** 26) / 1e6)} MB.`)
}

/** Copies everything, for the version that is installed now. */
export function makeCopy(dir: string, version: string, now = Date.now()): Copy {
  const copy: Copy = { id: randomUUID(), version, at: now, steps: stepsHere }, at = folderOf(dir, copy.id)
  for (const [f] of databases(dir)) settle(path.join(dir, f))
  roomFor(dir, dir, 2) // the way back needs as much once more, and has to work then
  fs.mkdirSync(at, { recursive: true, mode: 0o700 })
  try {
    copyData(dir, path.join(at, "data"))
    write(path.join(at, "copy.json"), copy)
    sync(path.join(dir, "copies"))
  } catch (e) { fs.rmSync(at, { recursive: true, force: true }); throw e }
  return copy
}

/** The whole ones, the newest first. */
export function copies(dir: string): Copy[] {
  const all = path.join(dir, "copies")
  return (exists(all) ? fs.readdirSync(all) : []).filter((id) => isId(id) && exists(path.join(all, id, "copy.json"))).map((id) => {
    const c = read(path.join(all, id, "copy.json"))
    return { id, version: text(c.version, "version"), at: integer(c.at, "at"), steps: list(c.steps, "steps", (s) => text(s, "step")) }
  }).sort((a, b) => b.at - a.at)
}

/** This version runs. So an installation that was cut off isn't taken for one that failed, weeks later. */
export function itRuns(dir: string): void { const c = copies(dir)[0]; if (c) fs.writeFileSync(path.join(folderOf(dir, c.id), "ran"), "", { mode: 0o600 }) }

/** Whether going back to that version needs the copy too, since a database has a shape by now that it doesn't know. */
export function needsCopy(dir: string, copy: Copy): boolean {
  const knows = new Set(copy.steps)
  return databases(dir).some(([f, kind]) => {
    const db = look(path.join(dir, f))
    try { return db.prepare("SELECT name FROM steps").all().some((s) => !knows.has(`${kind} ${s.name as string}`)) } finally { db.close() }
  })
}

/** What was taken away since the copy stays away: a device that was signed out, a changed password, a computer that was removed, a code that was used. */
function stayAway(data: string, newer: string): void {
  const db = open(path.join(data, "server.db"), [])
  try {
    let there = true
    try { db.prepare("ATTACH ? AS newer").run(newer); db.prepare("SELECT 1 FROM newer.sessions, newer.people, newer.runners, newer.invites, newer.resets, newer.shares LIMIT 1").get() } catch { there = false }
    transaction(db, () => {
      // If nobody can say, everyone signs in once more.
      if (!there) { for (const x of ["sessions", "invites", "resets"]) db.exec(`DELETE FROM main.${x}`); return }
      for (const x of ["sessions", "invites", "resets"]) db.exec(`DELETE FROM main.${x} WHERE fingerprint NOT IN (SELECT fingerprint FROM newer.${x})`)
      db.exec(`DELETE FROM main.shares WHERE (space, account) NOT IN (SELECT space, account FROM newer.shares);
        UPDATE main.people SET password = n.password FROM newer.people n WHERE n.id = main.people.id;
        UPDATE main.runners SET fingerprint = NULL;
        UPDATE main.runners SET fingerprint = n.fingerprint FROM newer.runners n WHERE n.id = main.runners.id;`)
      // A sign-in that belongs to one phone by now still does. A version from before that knows of none.
      if (["main", "newer"].every((x) => db.prepare("SELECT 1 FROM pragma_table_info('sessions', ?) WHERE name = 'phone'").get(x))) db.exec("UPDATE main.sessions SET phone = n.phone FROM newer.sessions n WHERE n.fingerprint = main.sessions.fingerprint")
    })
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
  } finally { db.close() }
}

/** What came since the copy doesn't come again, and what never did still does. False if the newer data can't say. */
function cameSince(space: string, newer: string): boolean {
  if (!exists(newer)) return false
  const db = open(space, [])
  try {
    db.prepare("ATTACH ? AS newer").run(newer)
    db.exec("INSERT INTO main.comings (schedule, due, state, more, at) SELECT schedule, due, 'skipped', more, at FROM newer.comings WHERE schedule IN (SELECT id FROM main.schedules) ON CONFLICT DO NOTHING; PRAGMA main.wal_checkpoint(TRUNCATE)")
    return true
  } catch { return false } finally { db.close() }
}

/** Where the newer data couldn't say what came, all until then counts as if it had. Nothing is done twice. */
export const wentBack = "went-back"

/**
 * Puts a copy in the place of the data. `ran`: whether the newer version was ever used. If it was, what is there now is set aside, whole.
 * It can be cut off anywhere: until all is prepared nothing has changed, and from then on `endGoingBack` ends it.
 */
export function goBack(dir: string, id: string, o: { ran: boolean; now?: number }): { aside: string | null } {
  const now = o.now ?? Date.now(), from = path.join(folderOf(dir, id), "data"), aside = randomUUID(), next = path.join(dir, "aside", aside, "next")
  endGoingBack(dir)
  if (!exists(path.join(path.dirname(from), "copy.json"))) throw new Error("There is no such copy")
  roomFor(from, dir)
  try {
    copyData(from, next)
    for (const [f] of databases(dir)) { try { settle(path.join(dir, f)) } catch { /* a damaged one is set aside as it is */ } }
    if (o.ran) {
      stayAway(next, path.join(dir, "server.db"))
      const unsure = spacesOf(next).filter((s) => !cameSince(path.join(next, "spaces", s, "space.db"), path.join(dir, "spaces", s, "space.db"))).length > 0, db = open(path.join(next, "server.db"), [])
      if (unsure) try { db.prepare("INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(wentBack, String(now)) } catch (e) { db.close(); throw e }
      db.close()
    }
  } catch (e) { fs.rmSync(path.dirname(next), { recursive: true, force: true }); throw e }
  write(path.join(dir, "going-back.json"), { aside, keep: o.ran, at: now })
  endGoingBack(dir)
  return { aside: o.ran ? aside : null }
}

/** Ends a way back that was begun. Each start of the server does this first. */
export function endGoingBack(dir: string): void {
  const file = path.join(dir, "going-back.json")
  if (!exists(file)) return
  const j = read(file), id = text(j.aside, "aside")
  if (!isId(id)) throw new Error(`${file} is damaged`)
  const aside = path.join(dir, "aside", id), next = path.join(aside, "next")
  for (const [name, with_] of [["server.db", ["server.db-wal", "server.db-shm"]], ["spaces", []]] as [string, string[]][]) {
    if (!exists(path.join(next, name))) continue // it is in its place already
    for (const f of [...with_, name]) if (exists(path.join(dir, f))) fs.renameSync(path.join(dir, f), path.join(aside, f))
    fs.renameSync(path.join(next, name), path.join(dir, name))
  }
  sync(dir)
  fs.rmSync(next, { recursive: true, force: true })
  if (j.keep === true) write(path.join(aside, "aside.json"), { at: integer(j.at, "at") })
  else fs.rmSync(aside, { recursive: true, force: true })
  fs.rmSync(file)
  sync(dir)
}

const dayMs = 86_400_000
/** There is one copy at most. How long that and what was set aside stay is the owner's choice. */
export function tidyCopies(dir: string, keep: { copies: number | null; aside: number | null }, now = Date.now()): void {
  const old = (at: number, days: number | null) => days !== null && now - at >= days * dayMs
  const drop = (kind: string, stays: Set<string>) => { const at = path.join(dir, kind); if (exists(at)) for (const x of fs.readdirSync(at)) if (!stays.has(x)) fs.rmSync(path.join(at, x), { recursive: true, force: true }) }
  drop("copies", new Set(copies(dir).slice(0, 1).filter((c) => !old(c.at, keep.copies)).map((c) => c.id)))
  const all = path.join(dir, "aside"), at = (x: string) => { try { return integer(read(path.join(all, x, "aside.json")).at, "at") } catch { return -Infinity } }
  if (!exists(path.join(dir, "going-back.json"))) drop("aside", new Set(exists(all) ? fs.readdirSync(all).filter((x) => fs.existsSync(path.join(all, x, "aside.json")) && !old(at(x), keep.aside)) : []))
}
