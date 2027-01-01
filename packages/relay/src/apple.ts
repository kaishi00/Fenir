// Hands a notification to Apple, over one connection that is kept.
import { createPrivateKey, sign } from "node:crypto"
import http2, { type ClientHttp2Session } from "node:http2"

/** `key`: what Apple gave the app's publisher, as PEM. `topic`: the app. */
export type Publisher = { key: string; keyId: string; team: string; topic: string }
export type Note = { token: string; payload: string; silent: boolean; collapse?: string; until: number }
/** `status`: 0 if it didn't answer, and `never` if it can't have got anything. `why`: Apple's own word for what is wrong. */
export type Answer = { status: number; why: string; never?: true }

const production = "https://api.push.apple.com"
/** Apple refuses a token that is older than an hour, and one that is renewed more than every 20 minutes. */
const renewMs = 40 * 60_000

export function openApple(who: Publisher, o: { at?: string; longestMs?: number; now?: () => number } = {}) {
  const { at = production, longestMs = 8000, now = Date.now } = o, key = createPrivateKey(who.key)
  let link: ClientHttp2Session | undefined, token = { text: "", made: -Infinity }
  const b64 = (x: object) => Buffer.from(JSON.stringify(x)).toString("base64url")
  function says(): string {
    if (now() - token.made >= renewMs) {
      const text = `${b64({ alg: "ES256", kid: who.keyId })}.${b64({ iss: who.team, iat: Math.floor(now() / 1000) })}`
      token = { text: `${text}.${sign("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`, made: now() }
    }
    return `bearer ${token.text}`
  }
  function open(): ClientHttp2Session {
    if (link && !link.closed && !link.destroyed) return link
    const l = link = http2.connect(at), over = () => { if (link === l) link = undefined }
    l.on("error", over).on("close", over).on("goaway", () => { over(); l.close() }) // what is on its way there still ends
    return l
  }
  return {
    send(n: Note): Promise<Answer> {
      return new Promise((done) => {
        const l = open(), end = (a: Answer) => { clearTimeout(timer); done(a.status === 0 && l.connecting ? { ...a, never: true } : a) }
        // A connection can be dead without anyone saying so. The next one starts anew, and what else is on its way here still has its own time.
        const timer = setTimeout(() => { if (link === l) link = undefined; setTimeout(() => l.destroy(), longestMs).unref(); end({ status: 0, why: "" }) }, longestMs)
        let status = 0, body = ""
        try {
          const s = l.request({
            ":method": "POST", ":path": `/3/device/${n.token}`, authorization: says(), "apns-topic": who.topic,
            "apns-push-type": n.silent ? "background" : "alert", "apns-priority": n.silent ? "5" : "10", "apns-expiration": String(Math.floor(n.until / 1000)),
            ...(n.collapse === undefined ? {} : { "apns-collapse-id": n.collapse }),
          })
          s.setEncoding("utf8")
          s.on("response", (h) => { status = Number(h[":status"]) }).on("data", (x: string) => { if (body.length < 1000) body += x }).on("error", () => {})
          s.on("close", () => {
            let why = ""
            try { why = String(JSON.parse(body).reason) } catch {}
            end({ status, why: /^\w{1,60}$/.test(why) ? why : "" })
          })
          s.end(n.payload)
        } catch { end({ status: 0, why: "", never: true }) }
      })
    },
    close(): void { link?.destroy() },
  }
}
export type Apple = ReturnType<typeof openApple>
