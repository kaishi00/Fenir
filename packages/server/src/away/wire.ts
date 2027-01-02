// How the server is reached without an address: iroh, which finds a way from
// one key to another, straight or through a relay that can't read along. Each
// request comes on a stream of its own and is HTTP, as everywhere else.
import { createRequire } from "node:module"
import { Duplex } from "node:stream"
import type { BiStream, Connection, Endpoint } from "@number0/iroh"

export const alpn = Buffer.from("fenir/1")

/** One stream, for Node's HTTP. `phone`: the key of whoever is at the other end. */
export class Wire extends Duplex {
  readonly phone: string
  readonly remoteAddress = "iroh"
  /** How much came so far. */
  got = 0
  readonly #s: BiStream
  constructor(s: BiStream, phone: string) {
    super({ allowHalfOpen: true })
    this.#s = s
    this.phone = phone
  }
  override _read(): void { this.#s.recv.read(65536).then((b) => { this.got += b.length; this.push(b.length ? Buffer.from(b) : null) }, (e) => this.destroy(e)) }
  override _write(b: Buffer, _: BufferEncoding, done: (e?: Error) => void): void { this.#s.send.writeAll(b).then(() => done(), done) }
  override _final(done: () => void): void { this.#s.send.finish().then(() => this.#s.send.stopped()).then(() => done(), done) } // once the other side has all of it
  override _destroy(_: Error | null, done: () => void): void {
    void this.#s.recv.stop(0n).catch(() => {})
    if (!this.writableFinished) void this.#s.send.reset(0n).catch(() => {})
    done()
  }
  // What HTTP asks of a socket and a stream doesn't have.
  setTimeout(): this { return this }
  setNoDelay(): this { return this }
  setKeepAlive(): this { return this }
  ref(): this { return this }
  unref(): this { return this }
}

/** The server's end, for as long as it is open. */
export type End = {
  key: string
  /** Where it can be reached straight, as far as it knows. */
  at(): string[]
  /** Its relay has it, or it needs none. */
  up(): boolean
  close(): Promise<void>
}
/** `relay`: null for none. `ports`: what it may have, the first one that is free, or any if none is. `router`: whether it may ask the router for a port. `near`: who may connect, by their address, if not everyone. `on`: whoever connects. `changed`: something it says is another now. */
export type Bind = (o: { secret: Uint8Array; relay: string | null; ports: number[]; router: boolean; near: ((ip: string) => boolean) | null; on: (c: Connection) => void; changed: () => void }) => Promise<End>

/** With the program built for Fenir, where there is one for this computer. Iroh's own can't leave the router alone. */
let loaded: Promise<typeof import("@number0/iroh")> | undefined
const iroh = () => (loaded ??= (async () => {
  const name = `@number0/iroh-${process.platform}-${process.arch}${{ linux: "-gnu", win32: "-msvc" }[process.platform as string] ?? ""}`, its = "NAPI_RS_NATIVE_LIBRARY_PATH"
  try { process.env[its] ??= createRequire(import.meta.url).resolve(name) } catch {} // none was made for this computer
  try { return await import("@number0/iroh") } finally { delete process.env[its] } // not for what Fenir starts
})())

export const binds: Bind = async (o) => {
  // Only here, so that a computer it isn't made for runs everything else.
  const { Endpoint, RelayMode, presetMinimal } = await iroh()
  const open = (port: number | null) => {
    const b = Endpoint.builder()
    presetMinimal(b) // no directory: a phone learns the key and the relay from Fenir itself
    b.secretKey(o.secret)
    b.alpns([alpn])
    if (!o.router) {
      // Only in the build of Fenir's own, see scripts/iroh/router.patch.
      const switched = b as typeof b & { portmapper?: (on: boolean) => void }
      if (!switched.portmapper) throw new Error("this build of iroh can't leave the router alone")
      switched.portmapper(false)
    }
    b.relayMode(o.relay === null ? RelayMode.disabled() : RelayMode.customFromUrls([o.relay]))
    if (port !== null) b.bindAddr(`0.0.0.0:${port}`)
    return b.bind()
  }
  const free = async (): Promise<Endpoint> => {
    for (const port of o.ports) { const end = await open(port).catch(() => undefined); if (end) return end }
    return open(null)
  }
  const end = await free()
  const watching = [end.watchAddr(o.changed), end.watchHomeRelay(o.changed)]
  void (async () => {
    for (let next; (next = await end.acceptNext()); ) {
      const coming = next
      void (async () => {
        if (o.near) {
          const { kind, addr } = await coming.remoteAddr()
          if (kind !== "ip" || !o.near(addr!.replace(/:\d+$/, "").replace(/^\[|\]$/g, ""))) return coming.refuse()
        }
        o.on(await (await coming.accept()).connect())
      })().catch(() => {}) // it left again
    }
  })().catch(() => {})
  return {
    key: end.id().toString(),
    at: () => end.addr().directAddresses(),
    up: () => o.relay === null || end.homeRelayStatus().some((r) => r.isConnected),
    async close() {
      await Promise.all(watching.map((w) => w.stop()))
      await end.close()
    },
  }
}
