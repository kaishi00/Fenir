// Tells browsers through their makers' push services (RFC 8030, 8291 and 8292). A service sees which browser gets
// something and when, and none of what it says.
import { createHash, createPrivateKey, generateKeyPairSync, sign } from "node:crypto"
import { object, text } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import type { Server } from "../storage.ts"
import { seal, type Keys } from "./seal.ts"
import type { Result, Told, Transport } from "./send.ts"

/** A browser names its own address, so without this anyone here could have the server ask things of the home network. */
const services = /^(fcm\.googleapis\.com|[a-z0-9-]+\.push\.apple\.com|([a-z0-9-]+\.)+push\.services\.mozilla\.com|push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com)$/
/** Services want to know whom to write to when something is wrong. That is whoever makes Fenir, never the household. */
const contact = "https://github.com/kaishi00/Fenir"
export const shortName = (bot: string): string => [...bot].slice(0, 100).join("")
const hour = 3600, longest = 2048
const b64 = (x: Buffer | string) => Buffer.from(x).toString("base64url")
/** The connection never came about, so nobody got anything. */
const never = ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"]

/** `topic`: what a service that holds one for a sleeping device puts this in the place of. `silent`: it isn't for the person to see. */
export type How = { until: number; topic?: string; silent?: boolean }
type Allowed = (url: URL) => boolean
/** `parse` and `post` are for any service that speaks like the browsers'. `parse` gives nothing if it isn't an address that may be used. */
export type WebPush = Transport & { key(): string; parse(address: unknown, allowed: Allowed): string | undefined; post(address: string, text: string, how: How, allowed: Allowed, signal: AbortSignal): Promise<Result> }
/** Stands for the chat, or for a reminder, and says nothing about it to the service. */
export const topicOf = (told: Told): string | undefined => (told.chat === null ? undefined : createHash("sha256").update(told.slot ?? told.chat).digest("base64url").slice(0, 32))
export function openWebPush(server: Server, o: { pushAt?: string[]; now?: () => number } = {}): WebPush {
  const { now = Date.now } = o, pushAt = (o.pushAt ?? []).map((x) => new URL(x).origin)
  const allowed = (url: URL) => pushAt.includes(url.origin) || (url.protocol === "https:" && !url.port && services.test(url.hostname))
  /** Seconds or a date. */
  const wait = (after: string | null) => Math.max(0, (after && !/^\d+$/.test(after) ? Date.parse(after) - now() : Number(after) * 1000) || 0)
  type Pair = { x: string; y: string; d: string }
  let mine: Pair | undefined // it never changes
  const pair = (): Pair => mine ??= JSON.parse(server.secrets.unseal(server.setting("push-key", () => server.secrets.seal(JSON.stringify(generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" })), "push-key")), "push-key"))
  const publicKey = ({ x, y }: Pair) => Buffer.concat([Buffer.from([4]), Buffer.from(x, "base64url"), Buffer.from(y, "base64url")]).toString("base64url")
  function says(origin: string): string {
    const p = pair(), { x, y, d } = p
    const head = `${b64(JSON.stringify({ typ: "JWT", alg: "ES256" }))}.${b64(JSON.stringify({ aud: origin, exp: Math.floor(now() / 1000) + 12 * hour, sub: contact }))}`
    const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x, y, d } })
    return `vapid t=${head}.${sign("sha256", Buffer.from(head), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}, k=${publicKey(p)}`
  }

  return {
    kind: "web-push",
    /** Its public half, which a browser subscribes with. */
    key: () => publicKey(pair()),
    check(address) {
      const good = this.parse(address, allowed)
      if (good === undefined) throw new Refused("This browser's address for notifications isn't one that Fenir can send to.")
      return good
    },
    parse(address, allowed) {
      let endpoint: string, keys: Keys
      try {
        const a = object(address, "address"), k = object(a.keys, "keys")
        endpoint = text(a.endpoint, "endpoint")
        keys = { p256dh: text(k.p256dh, "p256dh"), auth: text(k.auth, "auth") }
        const point = Buffer.from(keys.p256dh, "base64url")
        if (Buffer.from(keys.auth, "base64url").length !== 16 || point.length !== 65 || point[0] !== 4) return undefined
        seal("", keys) // throws if there is no such key
      } catch { return undefined }
      const url = URL.parse(endpoint)
      if (!url || endpoint.length > longest || url.username || url.password || !allowed(url)) return undefined
      return JSON.stringify({ endpoint: url.href, keys })
    },
    send({ id, address }, told, until, signal) {
      const topic = topicOf(told)
      return this.post(address, JSON.stringify({ device: id, ...told, bot: shortName(told.bot) }), { until, ...(topic === undefined ? {} : { topic }) }, allowed, signal)
    },
    async post(address, said, { until, topic, silent = false }, allowed, signal) {
      const { endpoint, keys } = JSON.parse(address) as { endpoint: string; keys: Keys }, url = new URL(endpoint), { origin } = url
      if (!allowed(url)) return "refused" // it was, when it was saved
      const body = seal(said, keys)
      let res: Response
      try {
        res = await fetch(endpoint, {
          method: "POST", redirect: "manual", signal, body: new Uint8Array(body),
          headers: {
            authorization: says(origin), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", urgency: silent ? "very-low" : "high", ttl: String(Math.max(0, Math.floor((until - now()) / 1000))),
            // While a device is asleep, its service keeps only the newest of a chat, or of a reminder.
            ...(topic === undefined ? {} : { topic }),
          },
        })
        void res.body?.cancel().catch(() => {})
      } catch (e) {
        const why = (e as { cause?: { code?: string } }).cause?.code
        return why && never.includes(why) ? { again: 0 } : "unknown"
      }
      if (res.ok) return "handed-over"
      if (res.status === 404 || res.status === 410) return "gone"
      if (res.status === 504) return "unknown" // it heard nothing from who comes after it, which may have it
      if (res.status === 429 || res.status >= 500) return { again: wait(res.headers.get("retry-after")) }
      console.error(`A push service refused a notification with ${res.status}`) // not which, since that tells what a person uses
      return "refused"
    },
  }
}
