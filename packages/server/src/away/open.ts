// How Fenir is reached from outside the home, which the owner chooses, and
// which phones may come in that way. Every phone has a key. One that nobody
// signed in on gets no further than signing in.
import { randomBytes } from "node:crypto"
import type { Away } from "@fenir/protocol"
import type { Connection } from "@number0/iroh"
import { Refused } from "../commands.ts"
import type { People, Session } from "../people.ts"
import type { Server } from "../storage.ts"
import { binds, Wire, type Bind, type End } from "./wire.ts"

export type Way = NonNullable<Away["way"]>
export type Options = {
  bind?: Bind
  /** The relay that comes with Fenir, once there is one. */
  relay?: string
  /** How many phones that nobody signed in on may be connected at once. */
  mostUnknown?: number
}
/** As it is saved. `before`: relays that some phones still look for it at. */
type Settings = { way: Way | null; relay: string | null; address: string | null; before: string[]; port: number | null }
const about = "away/key", goodbyeMs = 500, streamsOfUnknown = 4, streams = 200

function addressOf(typed: string | null | undefined, what: string, schemes: RegExp): string {
  const url = URL.parse(typed?.trim() ?? "")
  if (!url || !schemes.test(url.protocol) || url.username || url.password || url.search || url.hash) throw new Refused(`That isn't an address for ${what}.`)
  return url.href
}

/** `came`: is given each request's stream. `changed`: something here is another now. */
export function openAway(server: Server, people: People, came: (w: Wire) => void, changed: () => void, o: Options = {}) {
  const { db } = server, bind = o.bind ?? binds
  const set = (): Settings => ({ way: null, relay: null, address: null, before: [], port: null, ...JSON.parse(server.setting("away", () => "{}")) as Partial<Settings> })
  const save = (s: Partial<Settings>) => server.changeSetting("away", JSON.stringify({ ...set(), ...s }))
  /** By relay, "" without one. */
  const ends = new Map<string, End>(), connections = new Set<{ c: Connection; phone: string; known: boolean }>()
  /** Iroh says the same several times over, and every app asks again each time it is told. */
  let said = ""
  const moved = () => { const now = JSON.stringify([...ends].map(([relay, end]) => [relay, end.at(), end.up()])); if (now !== said) { said = now; changed() } }
  let trouble: string | null = null, running = false, last: Promise<void> = Promise.resolve()

  const known = (phone: string) => db.prepare("SELECT 1 FROM sessions WHERE phone = ?").get(phone) !== undefined
  const relayOf = (s: Settings) => (s.way === "fenir" ? o.relay ?? null : s.way === "relay" ? s.relay : null)
  /** Where it has to be open now, the one that counts first. */
  function wanted(s: Settings): string[] {
    if (s.way === null || s.way === "home" || s.way === "address") return []
    const now = relayOf(s)
    return s.way === "straight" || now ? [now ?? "", ...s.before] : []
  }
  function secret(): Buffer {
    const make = () => server.secrets.seal(randomBytes(32).toString("base64"), about)
    const read = (sealed: string) => Buffer.from(server.secrets.unseal(sealed, about), "base64")
    // Whoever lost the file that opens it has to sign in again everywhere, so a new one costs nothing more.
    try { return read(server.setting("away-key", make)) } catch { const next = make(); server.changeSetting("away-key", next); return read(next) }
  }

  function connected(c: Connection): void {
    const phone = c.remoteId().toString(), one = { c, phone, known: known(phone) }
    connections.add(one)
    void c.closed().finally(() => connections.delete(one))
    const strangers = [...connections].filter((x) => !x.known)
    for (const { c } of strangers.slice(0, Math.max(0, strangers.length - (o.mostUnknown ?? 50)))) c.close(0n, Buffer.from("busy"))
    c.setMaxConcurrentBiStreams(BigInt(one.known ? streams : streamsOfUnknown))
    void (async () => { for (;;) { const w = new Wire(await c.acceptBi(), phone); w.on("error", () => {}); came(w) } })().catch(() => {})
  }

  async function look(): Promise<void> {
    const want = running ? wanted(set()) : [] // by then the database may be closed
    for (const [relay, end] of ends) if (!want.includes(relay)) { ends.delete(relay); await end.close() }
    for (const [i, relay] of want.entries()) {
      if (ends.has(relay)) continue
      try {
        const end = await bind({ secret: secret(), relay: relay || null, port: i ? null : set().port, on: connected, changed: moved })
        ends.set(relay, end)
        trouble = null
        // The same one after a restart, so that a phone without a relay still finds it.
        const port = Number(end.at()[0]?.split(":").at(-1))
        if (!i && port && port !== set().port) save({ port })
      } catch (e) {
        trouble = "Fenir can't be reached from outside on this computer."
        console.error(`Reaching Fenir from outside failed: ${(e as Error).message}`)
      }
    }
    moved()
  }
  /** One after the other. */
  const again = (): Promise<void> => (last = last.then(look))

  people.onEnd(({ phone }) => {
    if (!phone) return
    // What it was still told, such as that signing out worked, gets there first. It may do nothing more from here on.
    setTimeout(() => { if (!known(phone)) for (const x of connections) if (x.phone === phone) x.c.close(1n, Buffer.from("signed out")) }, goodbyeMs).unref()
  })

  return {
    start(): Promise<void> { running = true; return again() },
    close(): Promise<void> { running = false; changed = () => {}; return again() },
    /** Someone is signed in on this phone now. */
    knows(phone: string): void { for (const x of connections) if (x.phone === phone && !x.known) { x.known = true; x.c.setMaxConcurrentBiStreams(BigInt(streams)) } },
    /** `app`: the session of an app, which finds Fenir by what it is told here. */
    state(app?: Session): Away {
      const s = set(), relay = relayOf(s), end = ends.get(relay ?? "")
      if (app) {
        db.prepare("UPDATE sessions SET told = ? WHERE id = ? AND told IS NOT ?").run(relay, app.id, relay)
        if (s.before.length && !db.prepare("SELECT 1 FROM sessions WHERE (phone IS NOT NULL OR told IS NOT NULL) AND told IS NOT ?").get(relay)) { save({ before: [] }); void again() }
      }
      return { way: s.way, key: end?.key ?? null, relay, address: s.way === "address" ? s.address : null, at: end?.at() ?? [], up: end?.up() ?? false, trouble, ready: o.relay !== undefined }
    },
    async change(person: string, way: Way, given: { relay?: string; address?: string }): Promise<void> {
      if (db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") throw new Refused("Only the owner can change how Fenir is reached.")
      const was = set(), next: Settings = { ...was, way }
      if (way === "fenir" && !o.relay) throw new Refused("Fenir has no relay of its own yet.")
      if (way === "relay") next.relay = addressOf(given.relay, "a relay. It looks like https://relay.example.com", /^https:$/)
      if (way === "address") next.address = addressOf(given.address, "Fenir. It looks like https://fenir.example.com", /^https?:$/)
      const [old, now] = [relayOf(was), relayOf(next)]
      next.before = now === null ? [] : [...new Set([...was.before, ...(old === null ? [] : [old])])].filter((r) => r !== now)
      save(next)
      await again()
      changed()
    },
  }
}
export type AwayOpen = ReturnType<typeof openAway>
