// Who is asking: people by their key, runners by the secret they got for a code.
import { randomInt, randomUUID } from "node:crypto"
import { fingerprint, newSecret, NotFound, transaction, type Server } from "./storage.ts"

const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789" // none that look alike
const codeMs = 10 * 60_000
const tries = 5

export class WrongCode extends Error {
  constructor() { super("This code is wrong, used or expired. Make a new one.") }
}

export function openPairing(server: Server, now: () => number = Date.now) {
  const { db } = server
  return {
    /** A person's key for the API. Only its fingerprint is saved. */
    newKey(person: string): string {
      const key = newSecret()
      db.prepare("INSERT INTO keys (fingerprint, person) VALUES (?, ?)").run(fingerprint(key), person)
      return key
    },
    checkKey(key: string): string | undefined {
      return db.prepare("SELECT person FROM keys WHERE fingerprint = ?").get(fingerprint(key))?.person as string | undefined
    },
    newCode(person: string): string {
      const code = Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join("")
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
