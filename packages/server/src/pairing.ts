// Runners: the code that pairs one, and the secret it got for that. People are in people.ts.
import { randomInt, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { Told } from "@fenir/protocol"
import { fingerprint, newSecret, NotFound, transaction, type Server } from "./storage.ts"

const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789" // none that look alike
const codeMs = 10 * 60_000
const tries = 5

/** A code that a person types. */
export const typedCode = (length: number) => Array.from({ length }, () => letters[randomInt(letters.length)]).join("")

export class WrongCode extends Told {
  constructor(said = "This code is wrong, used or expired. Make a new one.") { super(said) }
}

/** On the server's own computer: the owner's, and the one for everyone else. */
export type Own = "local" | "household"

/** The file that asks the system to start the household's runner. */
export const householdWanted = "household-wanted"
/** What the household's machine was last made or updated for. */
export const householdMade = "household-made"
/** The setting that says why the household's commands wait, while their machine is made. */
export const householdSays = "household-says"

export function openPairing(server: Server, now: () => number = Date.now) {
  const { db } = server
  const handed = (kind: Own) => db.prepare("SELECT value FROM settings WHERE name = ?").get(`${kind}-runner`)?.value as string | undefined
  return {
    /** `name`: how its person calls the computer. Without one, it is called as it calls itself. */
    newCode(person: string, name?: string): string {
      const code = typedCode(8)
      db.prepare("DELETE FROM codes WHERE expires <= ?").run(now())
      db.prepare("INSERT INTO codes (fingerprint, person, expires, name) VALUES (?, ?, ?, ?)").run(fingerprint(code), person, now() + codeMs, name ?? null)
      return code
    },
    pair(code: string, name: string, platform: string): { runner: string; secret: string } {
      const paired = transaction(db, () => {
        const used = db.prepare("DELETE FROM codes WHERE fingerprint = ? AND expires > ? AND tries < ? RETURNING person, name")
          .get(fingerprint(code.trim().toUpperCase()), now(), tries)
        if (!used) {
          // A wrong code doesn't say which one was meant, so it counts for all of them.
          db.prepare("UPDATE codes SET tries = tries + 1").run()
          return undefined
        }
        // A bot says which one it means by its name, so no two of a person have the same.
        const own = (used.name as string | null) ?? name, runner = randomUUID(), secret = newSecret(), taken = db.prepare("SELECT 1 FROM runners WHERE person = ? AND name = ? COLLATE NOCASE AND kind = 'remote' AND fingerprint IS NOT NULL")
        let as = own
        for (let n = 2; taken.get(used.person!, as); n++) as = `${own} ${n}`
        db.prepare("INSERT INTO runners (id, person, name, platform, fingerprint) VALUES (?, ?, ?, ?, ?)")
          .run(runner, used.person!, as, platform, fingerprint(secret))
        return { runner, secret }
      })
      if (!paired) throw new WrongCode()
      return paired
    },
    /**
     * A runner on the server's own computer, which is never paired. It keeps its place, and its secret is new each time.
     * Without one, it was handed its secret by `handOver` and is started by someone else.
     */
    local(owner: string, name: string, platform: string, kind: Own = "local"): { runner: string; secret?: string } {
      const secret = newSecret()
      return transaction(db, () => {
        const other = handed(kind), print = other ?? fingerprint(secret), found = other ? {} : { secret }
        const there = db.prepare("UPDATE runners SET person = ?, name = ?, platform = ?, fingerprint = ? WHERE kind = ? RETURNING id").get(owner, name, platform, print, kind)
        if (there) return { runner: there.id as string, ...found }
        const runner = randomUUID()
        db.prepare("INSERT INTO runners (id, person, name, platform, fingerprint, kind) VALUES (?, ?, ?, ?, ?, ?)").run(runner, owner, name, platform, print, kind)
        return { runner, ...found }
      })
    },
    /** For a runner that has another account than the server, which can't start it. Also before there is an owner. */
    handOver(kind: Own = "local"): string {
      const secret = newSecret()
      server.changeSetting(`${kind}-runner`, fingerprint(secret))
      db.prepare("UPDATE runners SET fingerprint = ? WHERE kind = ?").run(fingerprint(secret), kind)
      return secret
    },
    /** Whether that runner was handed its secret. */
    handed: (kind: Own) => handed(kind) !== undefined,
    /** For a server that runs nothing on its own computer. `local` turns it on again. */
    localOff(): void {
      db.prepare("UPDATE runners SET fingerprint = NULL WHERE kind <> 'remote'").run()
      fs.rmSync(path.join(server.dir, householdWanted), { force: true })
    },
    checkSecret(secret: string): string | undefined {
      return db.prepare("SELECT id FROM runners WHERE fingerprint = ?").get(fingerprint(secret))?.id as string | undefined
    },
    /** Throws "not found" unless this runner is theirs. */
    own(person: string, runner: string): void {
      if (!db.prepare("SELECT 1 FROM runners WHERE id = ? AND person = ? AND fingerprint IS NOT NULL").get(runner, person)) throw new NotFound()
    },
  }
}
export type Pairing = ReturnType<typeof openPairing>
