// How Fenir is reached from outside the home, which the owner chooses, and
// which phones may come in that way. Every phone has a key. One that nobody
// signed in on gets no further than signing in.
import { randomBytes } from "node:crypto"
import type { HowReached } from "@fenir/protocol"
import { isNear } from "@fenir/home"
import type { Connection } from "@number0/iroh"
import { whatFailed } from "../log.ts"
import { Refused } from "../commands.ts"
import type { People, Session } from "../people.ts"
import type { Server } from "../storage.ts"
import type { Announce } from "./announce.ts"
import { binds, Wire, type Bind, type End } from "./wire.ts"

export type Way = NonNullable<HowReached["way"]>
export type Options = {
  bind?: Bind
  /** The relay that comes with Fenir, once there is one. */
  relay?: string
  /** How many phones that nobody signed in on may be connected at once. One more, and the oldest goes. */
  mostUnknown?: number
  /** Whether an address is in the home. */
  near?: (ip: string) => boolean
  /** Says in the home's network that it is here. */
  announce?: Announce
  /** How long what a request says first may take to come. */
  headersMs?: number
  /** When what didn't open is tried again, at first. Each time it waits twice as long, at most five minutes. */
  againMs?: number
  /** The web's own port, which the encrypted way has too, or one of the next. So a firewall has to let in only those. */
  port?: () => number | undefined
  /** Where a browser in the home opens Fenir. */
  home?: () => Promise<string[]>
}
/** As it is saved. `before`: relays that some phones still look for it at. */
type Settings = { way: Way | null; relay: string | null; address: string | null; before: string[]; port: number | null; onlyHttps: boolean }
// Only strangers are held back, whom anyone on the internet can be: what they open costs memory before anyone signed in.
// QUIC wants a number for everyone. A request over it waits for another to end, and none is refused.
const about = "away/key", goodbyeMs = 500, streamsOfUnknown = 4, streams = 1000, inside = "home"
/** The one for IPv4, which is the one it can have again, or where there is none the one for IPv6. */
const portOf = (at: string[]) => Number((at.find((x) => !x.startsWith("[")) ?? at[0])?.split(":").at(-1)) || null

function addressOf(typed: string | null | undefined, refusal: string, schemes: RegExp): string {
  const url = URL.parse(typed?.trim() ?? "")
  if (!url || !schemes.test(url.protocol) || url.username || url.password || url.search || url.hash) throw new Refused(refusal)
  return url.href
}

/** `came`: is given each request's stream. `changed`: something here is another now. */
export function openAway(server: Server, people: People, came: (w: Wire) => void, changed: () => void, o: Options = {}) {
  const { db } = server, bind = o.bind ?? binds
  const set = (): Settings => ({ way: null, relay: null, address: null, before: [], port: null, onlyHttps: false, ...JSON.parse(server.setting("away", () => "{}")) as Partial<Settings> })
  const save = (s: Partial<Settings>) => server.changeSetting("away", JSON.stringify({ ...set(), ...s }))
  /** By relay, "" without one, and `inside` for the home alone. */
  const ends = new Map<string, End>(), connections = new Set<{ c: Connection; phone: string; known: boolean; room: () => void }>()
  /** Iroh says the same several times over, and every app asks again each time it is told. */
  let said = ""
  const moved = () => { const now = JSON.stringify([...ends].map(([relay, end]) => [relay, end.at(), end.up()])); if (now !== said) { said = now; changed() } }
  let trouble: string | null = null, wrong = "", tries = 0, failedAt = 0, soon: NodeJS.Timeout | undefined, running = false, last: Promise<void> = Promise.resolve()

  const relayOf = (s: Settings) => (s.way === "fenir" ? o.relay ?? null : s.way === "relay" ? s.relay : null)
  /** Where it has to be open now, the one that counts first. The home always reaches it, so that an app there needs no address. */
  const mainOf = (s: Settings) => relayOf(s) ?? (s.way === "straight" ? "" : inside)
  const wanted = (s: Settings) => [mainOf(s), ...s.before]
  let silent = () => {}, announced = ""
  function announce(): void {
    const s = running ? set() : undefined, end = s && ends.get(mainOf(s)), port = end && portOf(end.at())
    const x = end && port ? { key: end.key, port, fresh: people.setUpCode() !== undefined } : undefined, now = JSON.stringify(x) ?? ""
    if (!o.announce || now === announced) return
    silent()
    announced = now
    silent = x ? o.announce(x, (e) => { if (announced !== now) return; silent(); silent = () => {}; announced = ""; failed(`Apps can't find Fenir by themselves on this network: ${whatFailed(e)}`) }) : () => {}
  }
  /** It may have been for a moment only, such as before there was a network. */
  function failed(why: string): void {
    if (Date.now() - failedAt > 600_000) { tries = 0; wrong = "" } // it worked in between
    failedAt = Date.now()
    if (why !== wrong) console.error(wrong = why)
    if (running) soon ??= setTimeout(() => { soon = undefined; void again() }, Math.min(300_000, (o.againMs ?? 5000) * 2 ** tries++)).unref()
  }
  function secret(): Buffer {
    const make = () => server.secrets.seal(randomBytes(32).toString("base64"), about)
    const read = (sealed: string) => Buffer.from(server.secrets.unseal(sealed, about), "base64")
    // Whoever lost the file that opens it has to sign in again everywhere, so a new one costs nothing more.
    try { return read(server.setting("away-key", make)) } catch { const next = make(); server.changeSetting("away-key", next); return read(next) }
  }

  /** The one it had comes first, so that a phone without a relay still finds it. */
  function ports(): number[] {
    const had = set().port, web = o.port?.()
    if (web === undefined) return had === null ? [] : [had]
    const all = Array.from({ length: 10 }, (_, i) => web + i).filter((p) => p < 65536)
    return had !== null && all.includes(had) ? [had, ...all.filter((p) => p !== had)] : all
  }

  function connected(c: Connection): void {
    const phone = c.remoteId().toString(), one = { c, phone, known: people.knows(phone), room: () => {} }
    connections.add(one)
    void c.closed().finally(() => { connections.delete(one); one.room() })
    const strangers = [...connections].filter((x) => !x.known)
    for (const { c } of strangers.slice(0, Math.max(0, strangers.length - (o.mostUnknown ?? 50)))) c.close(0n, Buffer.from("busy"))
    c.setMaxConcurrentBiStreams(BigInt(one.known ? streams : streamsOfUnknown))
    // The other side may have been allowed more before this was said, so the rest waits here.
    let open = 0
    void (async () => {
      for (;;) {
        while (!one.known && open >= streamsOfUnknown && c.closeReason() === null) await new Promise<void>((f) => { one.room = f })
        const w = new Wire(await c.acceptBi(), phone)
        open++
        w.on("error", () => {}).on("close", () => { open--; one.room() })
        came(w)
      }
    })().catch(() => {})
  }

  const leaving = new Set<End>()
  async function leave(which = [...leaving]): Promise<void> { await Promise.all(which.filter((e) => leaving.delete(e)).map((e) => e.close())) }
  async function look(): Promise<void> {
    const gone: End[] = [], want = running ? wanted(set()) : [] // by then the database may be closed
    for (const [relay, end] of ends) if (!want.includes(relay)) { ends.delete(relay); leaving.add(end); gone.push(end) }
    if (!running) await leave()
    for (const [i, relay] of want.entries()) {
      if (!running) return
      if (ends.has(relay)) { if (!i) trouble = null; continue }
      try {
        const end = await bind({ secret: secret(), relay: relay === inside ? null : relay || null, ports: i ? [] : ports(), router: relay !== inside, near: relay === inside ? o.near ?? isNear : null, on: connected, changed: moved })
        ends.set(relay, end)
        if (!running) return // whoever closed it looks next, and ends this one too
        if (!i) trouble = null
      } catch (e) {
        if (!i) trouble = "On this computer, phones reach Fenir only at an address of your own."
        failed(`Phones can't reach Fenir without an address: ${whatFailed(e)}`)
      }
    }
    // The answer to whoever changed it goes that way only now.
    if (gone.length) setTimeout(() => void leave(gone), goodbyeMs).unref()
    // The same one after a restart, so that a phone without a relay still finds it.
    const port = want.length ? portOf(ends.get(want[0]!)?.at() ?? []) : null
    if (port && port !== set().port) save({ port })
    moved()
    announce()
  }
  /** One after the other. */
  const again = (): Promise<void> => (last = last.then(look))
  /** Ends the ways from before once nobody looks there any more, and the one that counts works. */
  function retire(): void {
    const s = set()
    if (!running || !s.before.length || !ends.get(mainOf(s))?.up() || people.behind(relayOf(s))) return
    save({ before: [] })
    void again()
  }

  people.onSetUp(() => { if (running) announce() })
  people.onEnd(({ phone }) => {
    if (running) retire()
    if (!phone) return
    // What it was still told, such as that signing out worked, gets there first. It may do nothing more from here on.
    setTimeout(() => { if (!people.knows(phone)) for (const x of connections) if (x.phone === phone) x.c.close(1n, Buffer.from("signed out")) }, goodbyeMs).unref()
  })

  async function state(): Promise<HowReached> {
    const home = await o.home?.() ?? []
    const s = set(), relay = relayOf(s), main = mainOf(s), end = ends.get(main)
    return { way: s.way, key: end?.key ?? null, relay, address: s.way === "address" ? s.address : null, at: end?.at() ?? [], up: main !== inside && (end?.up() ?? false), trouble, ready: o.relay !== undefined, home, onlyHttps: s.onlyHttps }
  }

  /** What a change would save, or why it can't be. Nothing is changed. */
  function checked(person: string, way: Way, given: { relay?: string; address?: string }): Partial<Settings> & { way: Way } {
    if (db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") throw new Refused("Only the owner can change how Fenir is reached.")
    if (way === "fenir" && !o.relay) throw new Refused("Fenir has no relay of its own yet.")
    const typed: Partial<Settings> & { way: Way } = { way }
    if (way === "relay") typed.relay = addressOf(given.relay, "That isn't an address for a relay. It looks like https://relay.example.com.", /^https?:$/)
    if (way === "address") {
      const refusal = "That isn't an address for Fenir. It looks like https://fenir.example.com, with nothing after the name."
      typed.address = addressOf(given.address, refusal, /^https?:$/)
      if (new URL(typed.address).pathname !== "/") throw new Refused(refusal) // the web app is only ever at the top of an address
    }
    return typed
  }

  return {
    checked,
    start(): Promise<void> { running = true; return again() },
    close(): Promise<void> { running = false; clearTimeout(soon); changed = () => {}; return again() },
    /** Someone is signed in on this phone now. */
    knows(phone: string): void { for (const x of connections) if (x.phone === phone && !x.known) { x.known = true; x.room(); x.c.setMaxConcurrentBiStreams(BigInt(streams)) } },
    state,
    /** Who this server is and where its encrypted way is open, for an app that someone typed the home's address in. */
    here(): { key: string | null; port: number | null } { const end = ends.get(mainOf(set())); return { key: end?.key ?? null, port: end ? portOf(end.at()) : null } },
    /** Whether a browser gets in only over HTTPS, and the owner's address that has it. */
    https(): { only: boolean; at: string | null } { const s = set(); return { only: s.onlyHttps, at: s.way === "address" && s.address?.startsWith("https:") ? new URL(s.address).origin : null } },
    /** `works`: the one who asks is there over HTTPS right now, so they aren't shut out by it. */
    async changeHttps(person: string, only: boolean, works: boolean): Promise<HowReached> {
      if (db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") throw new Refused("Only the owner can change how Fenir is reached.")
      if (only && !works) throw new Refused("Open Fenir at its HTTPS address and turn this on there. That way you know that it works.")
      save({ onlyHttps: only })
      changed()
      return state()
    },
    /** An app, which finds Fenir by what `state` says, has that now. */
    told(app: Session, { relay }: HowReached): void {
      if (!running) return
      db.prepare("UPDATE sessions SET told = ? WHERE id = ? AND told IS NOT ?").run(relay, app.id, relay)
      retire()
    },
    /** Says how it is then. */
    change(person: string, way: Way, given: { relay?: string; address?: string }): Promise<HowReached> {
      const typed = checked(person, way, given)
      const made = last.then(async () => {
        const was = set(), next: Settings = { ...was, ...typed }, [old, now] = [relayOf(was), relayOf(next)]
        next.before = now === null ? [] : [...new Set([...was.before, ...(old === null ? [] : [old])])].filter((r) => r !== now)
        save(next)
        tries = 0
        await look()
        changed()
        return state()
      })
      last = made.then(() => {}, () => {})
      return made
    },
  }
}
export type AwayOpen = ReturnType<typeof openAway>
