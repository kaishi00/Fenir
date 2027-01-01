// Seals what has to be saved but never read by whoever gets a copy of a database.
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

export interface Secrets {
  /** `about` says what the value is and whose. It opens only with the same one. */
  seal(plain: string, about: string): string
  unseal(sealed: string, about: string): string
  /** Shows that a text that anyone may read came from this server. The same each time. */
  sign(text: string, about: string): string
  isSigned(text: string, sign: string, about: string): boolean
}

/** The key is a file of its own, outside every database. Without it nothing sealed can be opened. */
function readKey(file: string): Buffer {
  if (!fs.existsSync(file)) {
    const part = `${file}.${randomUUID()}.part`
    const f = fs.openSync(part, "wx", 0o600)
    fs.writeSync(f, randomBytes(32))
    fs.fsyncSync(f)
    fs.closeSync(f)
    // Two commands can start at once. The first key stays, whole, and both use it.
    try { fs.linkSync(part, file) } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e }
    fs.rmSync(part)
  }
  const key = fs.readFileSync(file)
  if (key.length !== 32) throw new Error(`${file} is damaged. Put it back from a backup, or remove it and sign in again everywhere.`)
  return key
}

export function openSecrets(dir: string): Secrets {
  const key = readKey(path.join(dir, "secret.key"))
  const signOf = (text: string, about: string) => createHmac("sha256", createHmac("sha256", key).update("sign").digest()).update(JSON.stringify([about, text])).digest()
  return {
    sign: (text, about) => signOf(text, about).toString("base64url"),
    isSigned(text, sign, about) { const given = Buffer.from(sign, "base64url"), is = signOf(text, about); return given.length === is.length && timingSafeEqual(given, is) },
    seal(plain, about) {
      const iv = randomBytes(12)
      const c = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(about))
      return Buffer.concat([iv, c.update(plain, "utf8"), c.final(), c.getAuthTag()]).toString("base64")
    },
    unseal(sealed, about) {
      try {
        const all = Buffer.from(sealed, "base64")
        const d = createDecipheriv("aes-256-gcm", key, all.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(about)).setAuthTag(all.subarray(-16))
        return Buffer.concat([d.update(all.subarray(12, -16)), d.final()]).toString("utf8")
      } catch {
        throw new Error("This sealed value can't be opened here")
      }
    },
  }
}
