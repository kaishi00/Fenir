// The only way between Fenir and a small virtual machine on the same computer:
// one line, the input and output of the program that started it. The machine
// has no network. What is inside asks for a door by its name, and gets nothing
// else, so what a door leads to is decided out here.
import { once } from "node:events"
import http2 from "node:http2"
import net from "node:net"
import { Duplex, pipeline, type Readable, type Writable } from "node:stream"

const { HTTP2_HEADER_AUTHORITY: name, HTTP2_HEADER_METHOD: method, HTTP2_HEADER_STATUS: status } = http2.constants
/** Many at once, each with its own pace: that is what HTTP/2 does, over any line. */
const settings = { maxConcurrentStreams: 1000 }

/** What a program reads and what it writes, as one. */
export const lineOf = (readable: Readable, writable: Writable): Duplex => Duplex.from({ readable, writable } as never) // its types know only the web's streams

/** Outside. Each door is told who came through. Ends with the line. */
export function openDoors(line: Duplex, doors: Record<string, (through: Duplex) => void>): { ended: Promise<void>; close(): void } {
  const session = http2.performServerHandshake(line, { settings })
  session.on("error", () => {})
  session.on("stream", (s, headers) => {
    s.on("error", () => {})
    const asked = String(headers[name]), door = headers[method] === "CONNECT" && Object.hasOwn(doors, asked) ? doors[asked] : undefined
    if (!door) return void s.respond({ [status]: 404 }, { endStream: true })
    s.respond({ [status]: 200 })
    door(s)
  })
  return { ended: once(session, "close").then(() => {}), close: () => session.destroy() }
}
/** A door that leads to where something listens. */
export const leadsTo = (at: () => net.NetConnectOpts) => (through: Duplex): void => { const there = net.connect({ ...at(), allowHalfOpen: true }); pipeline(through, there, through, () => { through.destroy(); there.destroy() }) }

/** Inside. */
export function openLine(line: Duplex) {
  const session = http2.connect("http://fenir", { createConnection: () => line, settings, peerMaxConcurrentStreams: 1000 })
  session.on("error", () => {})
  function through(door: string): Duplex {
    const s = session.request({ [method]: "CONNECT", [name]: door })
    s.on("response", (h) => { if (Number(h[status]) !== 200) s.destroy(new Error("There is no such door")) })
    return s
  }
  return {
    through,
    /** Something here that listens, and leads through that door. The caller listens and closes. */
    entry(door: string): net.Server & { closeAllConnections(): void } {
      const all = new Set<net.Socket>()
      const server = net.createServer({ allowHalfOpen: true }, (near) => {
        all.add(near)
        near.on("close", () => all.delete(near))
        if (session.destroyed) return void near.destroy()
        const far = through(door)
        pipeline(near, far, near, () => { near.destroy(); far.destroy() })
      })
      return Object.assign(server, { closeAllConnections: () => { for (const s of all) s.destroy() } })
    },
    ended: once(session, "close").then(() => {}),
    close: () => session.destroy(),
  }
}
export type Line = ReturnType<typeof openLine>
