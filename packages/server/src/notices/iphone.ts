// Tells iPhones, through a relay that speaks like a browser's push service and hands over to Apple. Apple takes an app's
// notifications only from its publisher, so for the app from the App Store that is the publisher's relay. It gets sealed
// text and can't read it. No relay hears of this server before a phone here has an address there.
import { Refused } from "../commands.ts"
import type { Server } from "../storage.ts"
import type { More, Result, Told, Transport } from "./send.ts"
import { shortName, topicOf, type WebPush } from "./webpush.ts"

/** The relay of whoever publishes the app. None until it is running. */
export const publishers: string | null = null
/** Of a text, before it is sealed. The relay takes 2,880 bytes, and sealing adds 103. */
const longest = 2880 - 103
const kinds = ["command", "site"]
const off = "off"

export type Phones = Transport & { state(): { relay: string | null; publishers: string | null }; change(person: string, relay: string | null): void }
export function openPhones(server: Server, push: WebPush, o: { relayAt?: string[] } = {}): Phones {
  const plain = (o.relayAt ?? []).map((x) => new URL(x).origin)
  // Looked up each time, so a change counts at once. Empty: the publisher's, also if that moves.
  const relay = (): string | null => { const is = server.setting("relay", () => ""); return is === "" ? publishers : is === off ? null : is }
  const allowed = (url: URL) => url.origin === relay()
  const bytes = (x: object) => Buffer.byteLength(JSON.stringify(x))
  return {
    kind: "iphone",
    state: () => ({ relay: relay(), publishers }),
    change(person, to) {
      if (server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") throw new Refused("Only the owner can change this.")
      if (to === null) return server.changeSetting("relay", off)
      const url = URL.parse(to.trim())
      if (!url || url.username || url.password || url.pathname !== "/" || url.search || url.hash || (url.protocol !== "https:" && !plain.includes(url.origin))) throw new Refused("A relay's address begins with https:// and has nothing after its name.")
      server.changeSetting("relay", url.origin === publishers ? "" : url.origin)
    },
    check(address) {
      if (relay() === null) throw new Refused("This Fenir has no relay for iPhones, so it can't tell the app anything. The owner can set one.")
      const good = push.parse(address, allowed)
      if (good === undefined) throw new Refused("This phone's address for notifications isn't at the relay that this Fenir uses.")
      return good
    },
    async send({ id, address }, told: Told, until, signal, more: More = { asks: null, gone: [] }): Promise<Result> {
      if (!allowed(new URL((JSON.parse(address) as { endpoint: string }).endpoint))) return "gone" // the owner chose another. The phone gets a new address there
      const topic = topicOf(told), least = { device: id, ...told, bot: shortName(told.bot) }
      // Whoever says yes there has to see all of what they say yes to. One that is too long, or of another kind, is answered in the app.
      const asks = more.asks && kinds.includes(more.asks.of) && more.asks.what && bytes({ ...least, asks: more.asks }) <= longest ? { asks: more.asks } : {}
      const all = { ...least, ...asks, ...(more.gone.length ? { gone: more.gone } : {}) }
      return push.post(address, JSON.stringify(bytes(all) <= longest ? all : { ...least, ...asks }), { until, ...(topic === undefined ? {} : { topic }) }, allowed, signal)
    },
    async takeBack({ id, address }, gone, until, signal): Promise<Result> {
      if (!allowed(new URL((JSON.parse(address) as { endpoint: string }).endpoint))) return "gone"
      return push.post(address, JSON.stringify({ device: id, gone }), { until, topic: "gone", silent: true }, allowed, signal)
    },
  }
}
