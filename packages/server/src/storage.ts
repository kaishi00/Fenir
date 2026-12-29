// Everything the server saves. server.db holds who exists and who may see what.
// Each space has a database of its own, spaces/<id>/space.db, and the only way
// to it is an Access, which only this file can make.
import { createHash, randomBytes, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { isId } from "@fenir/protocol"
import { openSecrets, type Secrets } from "./secrets.ts"

export type Db = DatabaseSync
export type Role = "owner" | "member" | "guest"

declare const granted: unique symbol
export type Access = { readonly person: string; readonly space: string; readonly [granted]: true }

/** The same answer whether something doesn't exist or isn't yours. */
export class NotFound extends Error {
  constructor() { super("not found") }
}

export interface Server {
  readonly db: Db
  readonly secrets: Secrets
  /** A value of the whole server, made the first time it is asked for. */
  setting(name: string, make: () => string): string
  changeSetting(name: string, value: string): void
  /** Also makes their own space. */
  addPerson(name: string, role: Role): string
  addProject(name: string, members: string[]): string
  personalSpace(person: string): string
  access(person: string, space: string): Access
  /** For a runner: its owner's own space, and the projects it is offered to. */
  runnerAccess(runner: string, space: string): Access
  runnerSpaces(runner: string): string[]
  space(a: Access): Db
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
    db.exec("ROLLBACK")
    throw e
  }
}

function open(file: string, schema: string): Db {
  const db = new DatabaseSync(file)
  // FULL: what was saved before an answer is still there after a power cut.
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;")
  db.exec(schema)
  return db
}

const serverSchema = `
CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS spaces (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, space TEXT NOT NULL REFERENCES spaces) STRICT;
CREATE TABLE IF NOT EXISTS members (space TEXT NOT NULL REFERENCES spaces, person TEXT NOT NULL REFERENCES people, PRIMARY KEY (space, person)) STRICT;
CREATE TABLE IF NOT EXISTS keys (fingerprint TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people) STRICT;
CREATE TABLE IF NOT EXISTS codes (fingerprint TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people, expires INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE IF NOT EXISTS runners (
  id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people, name TEXT NOT NULL, platform TEXT NOT NULL,
  fingerprint TEXT UNIQUE,                    -- none once it is removed
  record TEXT, changes INTEGER,               -- its record as last seen
  seen INTEGER, closed INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS offers (runner TEXT NOT NULL REFERENCES runners, space TEXT NOT NULL REFERENCES spaces, PRIMARY KEY (runner, space)) STRICT;
`

const spaceSchema = `
CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY, runner TEXT NOT NULL, person TEXT NOT NULL, created INTEGER NOT NULL,
  command TEXT NOT NULL,                      -- the whole Command, as JSON
  state TEXT NOT NULL DEFAULT 'queued', stop INTEGER NOT NULL DEFAULT 0,
  outcome TEXT, output TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS commands_open ON commands (runner) WHERE state <> 'settled';
CREATE TABLE IF NOT EXISTS sign_ins (provider TEXT PRIMARY KEY, sealed TEXT NOT NULL) STRICT;
`

export function openServer(dir: string): Server {
  fs.mkdirSync(path.join(dir, "spaces"), { recursive: true, mode: 0o700 })
  const secrets = openSecrets(dir)
  const db = open(path.join(dir, "server.db"), serverSchema)
  const spaces = new Map<string, Db>()
  /** Checked again at every use, so access that was taken away stops at once. */
  const checks = new WeakMap<Access, () => boolean>()

  const isMember = db.prepare("SELECT 1 FROM members WHERE person = ? AND space = ?")
  const reaches = db.prepare(`
    SELECT s.id FROM runners r JOIN people p ON p.id = r.person JOIN spaces s
      ON s.id = p.space OR EXISTS (SELECT 1 FROM offers o JOIN members m ON m.space = o.space AND m.person = r.person WHERE o.runner = r.id AND o.space = s.id)
    WHERE r.id = ? AND r.fingerprint IS NOT NULL ORDER BY s.id`)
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

  return {
    db, secrets,
    setting(name, make) {
      db.prepare("INSERT INTO settings (name, value) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM settings WHERE name = ?)").run(name, make(), name)
      return db.prepare("SELECT value FROM settings WHERE name = ?").get(name)!.value as string
    },
    changeSetting(name, value) {
      db.prepare("INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(name, value)
    },
    addPerson(name, role) {
      const id = randomUUID(), space = randomUUID()
      transaction(db, () => {
        makeSpace(space, "personal", name)
        db.prepare("INSERT INTO people (id, name, role, space) VALUES (?, ?, ?, ?)").run(id, name, role, space)
        join(space, id)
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
      const row = db.prepare("SELECT space FROM people WHERE id = ?").get(person)
      if (!row) throw new NotFound()
      return row.space as string
    },
    access: (person, space) => grant(person, space, () => isMember.get(person, space) !== undefined),
    runnerAccess: (runner, space) => {
      const owner = db.prepare("SELECT person FROM runners WHERE id = ?").get(runner)?.person as string | undefined
      return grant(owner ?? "", space, () => runnerSpaces(runner).includes(space))
    },
    runnerSpaces,
    space(a) {
      if (!checks.get(a)?.() || !isId(a.space)) throw new NotFound()
      let found = spaces.get(a.space)
      if (!found) {
        const at = path.join(dir, "spaces", a.space)
        fs.mkdirSync(at, { recursive: true, mode: 0o700 })
        found = open(path.join(at, "space.db"), spaceSchema)
        spaces.set(a.space, found)
      }
      return found
    },
    close() {
      for (const s of spaces.values()) s.close()
      spaces.clear()
      db.close()
    },
  }
}
