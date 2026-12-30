// Runners: the code that pairs one, and the secret it got for that. People are in people.ts.
import { randomInt, randomUUID } from "node:crypto"
import { fingerprint, newSecret, NotFound, transaction, type Server } from "./storage.ts"

const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789" // none that look alike
const codeMs = 10 * 60_000
const tries = 5

/** A code that a person types. */
export const typedCode = (length: number) => Array.from({ length }, () => letters[randomInt(letters.length)]).join("")

export class WrongCode extends Error {
  constructor(message = "This code is wrong, used or expired. Make a new one.") { super(message) }
}

export function openPairing(server: Server, now: () => number = Date.now) {
  const { db } = server
  return {
    newCode(person: string): string {
      const code = typedCode(8)
      db.prepare("DELETE FROM codes WHERE expires <= ?").run(now())
      db.prepare("INSERT INTO codes (fingerprint, person, expires) VALUES (?, ?, ?)").run(fingerprint(code), person, now() + codeMs)
      return code
    },
    pair(code: string, name: string, platform: string): { runner: string; secret: string } {
      const paired = transaction(db, () => {
        const used = db.prepare("DELETE FROM codes WHERE fingerprint = ? AND expires > ? AND tries < ? RETURNING person")
          .get(fingerprint(code.trim().toUpperCase()), now(), tries)
        if (!used) {
          // A wrong code doesn't say which one was meant, so it counts for all of them.
          db.prepare("UPDATE codes SET tries = tries + 1").run()
          return undefined
        }
        const runner = randomUUID(), secret = newSecret()
        db.prepare("INSERT INTO runners (id, person, name, platform, fingerprint) VALUES (?, ?, ?, ?, ?)")
          .run(runner, used.person!, name, platform, fingerprint(secret))
        return { runner, secret }
      })
      if (!paired) throw new WrongCode()
      return paired
    },
    /** The server's own computer, which is never paired. It keeps its place, and its secret is new each time. */
    local(owner: string, name: string, platform: string): { runner: string; secret: string } {
      const secret = newSecret()
      return transaction(db, () => {
        const there = db.prepare("UPDATE runners SET person = ?, name = ?, platform = ?, fingerprint = ? WHERE kind = 'local' RETURNING id").get(owner, name, platform, fingerprint(secret))
        if (there) return { runner: there.id as string, secret }
        const runner = randomUUID()
        db.prepare("INSERT INTO runners (id, person, name, platform, fingerprint, kind) VALUES (?, ?, ?, ?, ?, 'local')").run(runner, owner, name, platform, fingerprint(secret))
        return { runner, secret }
      })
    },
    /** For a server that runs nothing on its own computer. `local` turns it on again. */
    localOff(): void { db.prepare("UPDATE runners SET fingerprint = 'off' WHERE kind = 'local'").run() },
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
