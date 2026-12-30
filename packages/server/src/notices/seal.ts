// Seals a text so that only one device can read it, whoever carries it there: RFC 8291, with aes128gcm (RFC 8188).
import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto"

/** What a device gives out: its public key and a secret, in base64url. */
export type Keys = { p256dh: string; auth: string }
const derive = (key: Buffer, salt: Buffer, info: Buffer, bytes: number) => Buffer.from(hkdfSync("sha256", key, salt, info, bytes))
const recordSize = 4096, most = recordSize - 17 // the mark that ends it, and what proves it whole

/** `fixed`: only for the example in the RFC. Otherwise both are new each time. Throws if the key isn't one, or the text is too long for one record. */
export function seal(text: string, to: Keys, fixed?: { privateKey: string; salt: string }): Buffer {
  if (Buffer.byteLength(text) > most) throw new RangeError("Too long to seal")
  const ecdh = createECDH("prime256v1"), theirs = Buffer.from(to.p256dh, "base64url")
  if (fixed) ecdh.setPrivateKey(Buffer.from(fixed.privateKey, "base64url"))
  else ecdh.generateKeys()
  const ours = ecdh.getPublicKey(), salt = fixed ? Buffer.from(fixed.salt, "base64url") : randomBytes(16)
  const key = derive(ecdh.computeSecret(theirs), Buffer.from(to.auth, "base64url"), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]), 32)
  const c = createCipheriv("aes-128-gcm", derive(key, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16), derive(key, salt, Buffer.from("Content-Encoding: nonce\0"), 12))
  const head = Buffer.alloc(5)
  head.writeUInt32BE(recordSize)
  head[4] = ours.length
  return Buffer.concat([salt, head, ours, c.update(text, "utf8"), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]) // 2: this is the last record
}
