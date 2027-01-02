// Everything the server saves. server.db holds who exists and who may see what.
// Each space has a database of its own, spaces/<id>/space.db, and the only way
// to it is an Access, which only this file can make.
import { createHash, randomBytes, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { isId } from "@fenir/protocol"
import { endGoingBack } from "./newer/copies.ts"
import { openSecrets, type Secrets } from "./secrets.ts"
import { houseSteps, spaceSteps, type Step } from "./tables.ts"

export type Db = DatabaseSync
export type Role = "owner" | "member" | "guest"

declare const granted: unique symbol
export type Access = { readonly person: string; readonly space: string; readonly [granted]: true }

/** The same answer whether something doesn't exist or isn't yours. */
export class NotFound extends Error {
  constructor() { super("not found") }
}

export interface Server {
  /** Where everything of the server is. */
  readonly dir: string
  readonly db: Db
  readonly secrets: Secrets
  /** A value of the whole server, made the first time it is asked for. */
  setting(name: string, make: () => string): string
  changeSetting(name: string, value: string): void
  /** Also makes their own space. What `also` does is saved with it, or neither is. */
  addPerson(name: string, role: Role, also?: (person: string) => void): string
  addProject(name: string, members: string[]): string
  personalSpace(person: string): string
  access(person: string, space: string): Access
  /** For a runner: the space of the person it belongs to, and no other. The household's has everyone's but the owner's. */
  runnerAccess(runner: string, space: string): Access
  runnerSpaces(runner: string): string[]
  /** Whose it is. */
  runnerPerson(runner: string): string
  space(a: Access): Db
  /** Where a space's database is, for `openToRead` in another thread. */
  fileOf(a: Access): string
  close(): void
}

export const newSecret = () => randomBytes(32).toString("base64url")
/** Secrets are random and long, so a plain hash can't be guessed back. */
export const fingerprint = (secret: string) => createHash("sha256").update(secret).digest("hex")

export function transaction<T>(db: Db, f: () => T): T {
  db.exec("BEGIN IMMEDIATE")
  try {
    const result = f()
    db.exec("COMMIT")
    return result
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK") // some errors have already done it
    throw e
  }
}

/** Its `code` is the step's name, which is all that a log says. */
export class StepFailed extends Error {
  readonly code: string
  constructor(file: string, step: string, cause: unknown) {
    super(`${file} couldn't be brought up to date: step "${step}" failed (${(cause as Error).message}). It is as it was before that step.`, { cause })
    this.name = "StepFailed"
    this.code = step
  }
}

/** Only to read it, also while a server has it open. */
export const look = (file: string): Db => new DatabaseSync(file, { readOnly: true })
export function open(file: string, steps: Step[]): Db {
  const db = new DatabaseSync(file)
  // FULL: what was saved before an answer is still there after a power cut.
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY;")
  db.exec("CREATE TABLE IF NOT EXISTS steps (name TEXT PRIMARY KEY) STRICT")
  for (const { name, sql } of steps) {
    try {
      transaction(db, () => {
        // Looked up inside, since two programs can open a database at once.
        if (db.prepare("SELECT 1 FROM steps WHERE name = ?").get(name)) return
        db.exec(sql)
        db.prepare("INSERT INTO steps (name) VALUES (?)").run(name)
      })
    } catch (e) {
      db.close()
      throw new StepFailed(file, name, e)
    }
  }
  return db
}

const emptying = new WeakSet<Db>()
/**
 * Empties a database's log, which still holds the text of what was deleted. It can't while a search is reading.
 * Nobody waits for that: it is tried again until it works, and at the next start.
 */
export function emptyLog(db: Db): void {
  if (!db.isOpen || emptying.has(db)) return
  db.exec("PRAGMA busy_timeout = 0")
  try { if (!db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get()!.busy) return } finally { db.exec("PRAGMA busy_timeout = 5000") }
  emptying.add(db)
  setTimeout(() => { emptying.delete(db); emptyLog(db) }, 50).unref()
}

/** One that is only in memory, and gone when it is closed. */
export const openEmpty = (): Db => new DatabaseSync(":memory:")

/** One that can't be changed, for long searches beside everything else. */
export function openToRead(file: string): Db {
  const db = new DatabaseSync(file, { readOnly: true })
  db.exec("PRAGMA busy_timeout = 5000")
  return db
}

export function openServer(dir: string): Server {
  endGoingBack(dir)
  fs.mkdirSync(path.join(dir, "spaces"), { recursive: true, mode: 0o700 })
  const secrets = openSecrets(dir)
  const db = open(path.join(dir, "server.db"), houseSteps)
  const spaces = new Map<string, Db>()
  /** Checked again at every use, so access that was taken away stops at once. */
  const checks = new WeakMap<Access, () => boolean>()

  const spaceOf = db.prepare("SELECT space FROM people WHERE id = ?")
  const isMember = db.prepare("SELECT 1 FROM members WHERE person = ? AND space = ?")
  const reaches = db.prepare(`
    SELECT p.space AS id FROM runners r JOIN people p ON CASE r.kind WHEN 'household' THEN p.role <> 'owner' ELSE p.id = r.person END
    WHERE r.id = ? AND r.fingerprint IS NOT NULL`)
  const runnerSpaces = (runner: string) => reaches.all(runner).map((r) => r.id as string)

  function grant(person: string, space: string, check: () => boolean): Access {
    if (!check()) throw new NotFound()
    const a = Object.freeze({ person, space }) as Access
    checks.set(a, check)
    return a
  }
  function makeSpace(id: string, kind: string, name: string): void {
    db.prepare("INSERT INTO spaces (id, kind, name) VALUES (?, ?, ?)").run(id, kind, name)
  }
  const join = (space: string, person: string) => db.prepare("INSERT INTO members (space, person) VALUES (?, ?)").run(space, person)

  const fileOf = (space: string) => path.join(dir, "spaces", space, "space.db")

  return {
    dir, db, secrets,
    setting(name, make) {
      const read = () => db.prepare("SELECT value FROM settings WHERE name = ?").get(name)?.value as string | undefined, there = read()
      if (there !== undefined) return there
      db.prepare("INSERT INTO settings (name, value) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM settings WHERE name = ?)").run(name, make(), name)
      return read()!
    },
    changeSetting(name, value) {
      db.prepare("INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(name, value)
    },
    addPerson(name, role, also) {
      const id = randomUUID(), space = randomUUID()
      transaction(db, () => {
        makeSpace(space, "personal", name)
        db.prepare("INSERT INTO people (id, name, role, space) VALUES (?, ?, ?, ?)").run(id, name, role, space)
        join(space, id)
        also?.(id)
      })
      return id
    },
    addProject(name, members) {
      const space = randomUUID()
      transaction(db, () => {
        makeSpace(space, "project", name)
        for (const m of members) join(space, m)
      })
      return space
    },
    personalSpace(person) {
      const row = spaceOf.get(person)
      if (!row) throw new NotFound()
      return row.space as string
    },
    access: (person, space) => grant(person, space, () => isMember.get(person, space) !== undefined),
    runnerAccess: (runner, space) => {
      const owner = db.prepare("SELECT person FROM runners WHERE id = ?").get(runner)?.person as string | undefined
      return grant(owner ?? "", space, () => runnerSpaces(runner).includes(space))
    },
    runnerSpaces,
    runnerPerson: (runner) => String(db.prepare("SELECT person FROM runners WHERE id = ?").get(runner)?.person),
    space(a) {
      if (!checks.get(a)?.() || !isId(a.space)) throw new NotFound()
      let found = spaces.get(a.space)
      if (!found) {
        const file = fileOf(a.space)
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
        found = open(file, spaceSteps)
        spaces.set(a.space, found)
      }
      return found
    },
    fileOf(a) {
      this.space(a) // checks who asks
      return fileOf(a.space)
    },
    close() {
      for (const s of spaces.values()) s.close()
      spaces.clear()
      db.close()
    },
  }
}
