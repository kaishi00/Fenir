// What stands in a phone's address at this relay: the phone's token from Apple, and the key of the one server that may
// send there. It is sealed with the relay's own key, so the relay has to keep no list of phones.
import { createCipheriv, createDecipheriv, createPublicKey, randomBytes, verify } from "node:crypto"

/** `token`: from Apple, in hex. `key`: a server's public key, as browsers take it: a point on P-256, uncompressed, in base64url. */
export type Pass = { token: string; key: string }
const point = 65, mark = Buffer.from("fenir relay pass 1")

export const isToken = (x: unknown): x is string => typeof x === "string" && /^([0-9a-f]{2}){16,200}$/.test(x)
export function isKey(x: unknown): x is string {
  if (typeof x !== "string" || x.length !== 87) return false
  try { return Buffer.from(x, "base64url").toString("base64url") === x && publicKey(x) !== undefined } catch { return false }
}
function publicKey(key: string) {
  const p = Buffer.from(key, "base64url")
  if (p.length !== point || p[0] !== 4) return undefined
  return createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: p.subarray(1, 33).toString("base64url"), y: p.subarray(33).toString("base64url") } })
}

export function sealPass(own: Buffer, { token, key }: Pass): string {
  const nonce = randomBytes(12), c = createCipheriv("aes-256-gcm", own, nonce).setAAD(mark)
  return Buffer.concat([nonce, c.update(Buffer.concat([Buffer.from(key, "base64url"), Buffer.from(token, "hex")])), c.final(), c.getAuthTag()]).toString("base64url")
}
/** Nothing, if this relay didn't make it. */
export function openPass(own: Buffer, pass: string): Pass | undefined {
  const all = Buffer.from(pass, "base64url")
  if (all.length < 12 + point + 16 + 16 || all.toString("base64url") !== pass) return undefined
  try {
    const d = createDecipheriv("aes-256-gcm", own, all.subarray(0, 12)).setAAD(mark).setAuthTag(all.subarray(-16))
    const plain = Buffer.concat([d.update(all.subarray(12, -16)), d.final()])
    return { key: plain.subarray(0, point).toString("base64url"), token: plain.subarray(point).toString("hex") }
  } catch { return undefined }
}

/** Whether a request is signed by the server that `key` belongs to, for this relay, and still counts (RFC 8292). */
export function isSigned(authorization: string | undefined, key: string, origin: string, now: number): boolean {
  const [, token, k] = /^vapid t=([\w-]+\.[\w-]+\.[\w-]+), ?k=([\w-]+)$/.exec(authorization ?? "") ?? []
  if (!token || k !== key) return false
  const [head, claims, signature] = token.split(".") as [string, string, string], json = (x: string) => JSON.parse(Buffer.from(x, "base64url").toString("utf8"))
  try {
    const { aud, exp } = json(claims)
    if (json(head).alg !== "ES256" || aud !== origin || typeof exp !== "number" || exp * 1000 <= now || exp * 1000 > now + 24 * 3600_000) return false
    return verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey(key)!, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))
  } catch { return false }
}
