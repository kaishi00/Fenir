// A signed-in device without the work of a password, for tests about other things.
import { randomUUID } from "node:crypto"
import { fingerprint, newSecret, type Server } from "../src/storage.ts"

export function signedIn(server: Server, person: string, device = "Phone"): { id: string; secret: string } {
  const id = randomUUID(), secret = newSecret(), now = Date.now()
  server.db.prepare("INSERT INTO sessions (id, person, fingerprint, device, created, seen) VALUES (?, ?, ?, ?, ?, ?)").run(id, person, fingerprint(secret), device, now, now)
  return { id, secret }
}
