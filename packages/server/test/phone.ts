// A phone that reaches the server through iroh, as the app does: with a key of its own, and a request to each stream.
import { once } from "node:events"
import http from "node:http"
import type { TestContext } from "node:test"
import { Endpoint, EndpointAddr, EndpointId, RelayMode, presetMinimal, type Connection } from "@number0/iroh"
import { alpn, Wire } from "../src/away/wire.ts"

/** An answer can come before all of the request was read. The rest of that isn't wanted then, and the answer still is. */
class Asks extends Wire {
  override _write(b: Buffer, how: BufferEncoding, done: (e?: Error) => void): void { super._write(b, how, () => done()) }
}

export type Phone = Awaited<ReturnType<typeof phone>>

/** `to`: the server's key and its addresses. */
export async function phone(t: TestContext, to: { key: string; at: string[] }) {
  const b = Endpoint.builder()
  presetMinimal(b)
  b.relayMode(RelayMode.disabled())
  ;(b as typeof b & { portmapper?: (on: boolean) => void }).portmapper?.(false) // a test asks no router for anything
  const own = await b.bind()
  t.after(() => own.close())
  let c: Connection | undefined
  async function connect(): Promise<Connection> {
    c = await own.connect(new EndpointAddr(EndpointId.fromString(to.key), null, to.at), alpn)
    return c
  }
  async function ask(method: string, at: string, o: { secret?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<http.IncomingMessage> {
    const wire = new Asks(await (c && c.closeReason() === null ? c : await connect()).openBi(), "server")
    const body = o.body === undefined ? undefined : Buffer.from(JSON.stringify(o.body))
    const req = http.request({ createConnection: () => wire, method, path: at, headers: { host: "fenir", connection: "close", ...(body ? { "content-length": body.length } : {}), ...(o.secret ? { authorization: `Bearer ${o.secret}` } : {}), ...o.headers } })
    req.end(body)
    return (await once(req, "response"))[0] as http.IncomingMessage
  }
  return {
    key: own.id().toString(), connect, ask,
    /** The connection it has now. */
    get connection() { return c },
    async call(method: string, at: string, o: Parameters<typeof ask>[2] = {}): Promise<{ status: number; body: any }> {
      const res = await ask(method, at, o), parts: Buffer[] = []
      for await (const part of res) parts.push(part as Buffer)
      return { status: res.statusCode!, body: JSON.parse(Buffer.concat(parts).toString("utf8")) }
    },
  }
}
