// Stands in for the server: gives the built app, and answers with what a recording says (contract/recordings).
// It shows how the app draws and asks. Whether both really work together is for e2e/.
import { once } from "node:events"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import type { Recording, Step } from "../../../contract/recording.ts"
import { files } from "../../server/src/files.ts"

const root = path.join(import.meta.dirname, "..", "..", "..")
type Asked = Extract<Step, { ask: unknown }>
export type Player = {
  url: string
  /** What the app asked, such as "GET /v1/me". */
  asked: string[]
  /** What it asked that the recording doesn't know. */
  unknown: string[]
  /** How long an answer takes. */
  slowMs: number
  /** Nobody answers. */
  down: boolean
  /** What gets no answer, such as "GET /v1/me". */
  lost: string[]
  /** As if the session was ended from somewhere else. */
  end(): void
  close(): Promise<void>
}

/** `after`: the change the recording starts behind, such as someone else leaving. `signedIn`: that the browser already is. */
export async function play(name: string, o: { after?: string; signedIn?: boolean } = {}): Promise<Player> {
  const { steps } = JSON.parse(fs.readFileSync(path.join(root, "contract", "recordings", `${name}.json`), "utf8")) as Recording
  const reads = (method: string, where: string) => method === "GET" || where === "/v1/join/look" // looking changes nothing
  const all = steps.filter((s): s is Asked => "ask" in s), what = (s: Asked) => `${s.ask.method} ${s.ask.path}`
  let at = o.after === undefined ? -1 : all.findIndex((s) => what(s) === o.after), signedIn = !!o.signedIn
  if (o.after !== undefined && at < 0) throw new Error(`${name} has no ${o.after}`)

  function answer(method: string, where: string, body: unknown): { status: number; answer: unknown; wait?: number } {
    const asked = `${method} ${where}`
    p.asked.push(asked)
    if (method === "GET") {
      if (asked !== "GET /v1/house" && !signedIn) return { status: 401, answer: { error: "not signed in" } }
      // What held after the last change, or what comes next if the app asks sooner than the recorded one did.
      const next = all.findIndex((s, i) => i > at && !reads(s.ask.method, s.ask.path)), until = next < 0 ? all.length : next
      const found = all.findLast((s, i) => i < until && what(s) === asked && s.status !== 401) ?? all.find((s) => what(s) === asked && s.status !== 401)
      if (found) return found
      if (asked === "GET /v1/house") return { status: 200, answer: { setUp: true } }
    } else if (reads(method, where)) {
      const found = all.find((s) => what(s) === asked && isDeepStrictEqual(s.ask.body, body))
      if (found) return found
    } else {
      const plain = (x: unknown) => ({ ...(x as object), device: "" }) // each browser has a name of its own
      const i = all.findIndex((s, i) => i > at && what(s) === asked && isDeepStrictEqual(plain(s.ask.body), plain(body)))
      if (i >= 0) {
        const s = all[at = i]!
        if (s.status === 200 && /^POST \/v1\/(set-up|sign-in|join)$/.test(asked)) signedIn = true
        if (s.status === 200 && asked === "DELETE /v1/sign-in") signedIn = false
        return s.status === 429 ? { ...s, wait: 1 } : s
      }
    }
    p.unknown.push(`${asked} ${JSON.stringify(body) ?? ""}`)
    return { status: 404, answer: { error: "not found" } }
  }

  const app = files(path.join(import.meta.dirname, "..", "dist"))
  const server = http.createServer(async (req, res) => {
    if (await app(req, res)) return
    if (p.down) return res.destroy()
    let text = ""
    for await (const part of req) text += part
    if (p.slowMs) await new Promise((go) => setTimeout(go, p.slowMs))
    const { status, answer: body, wait } = answer(req.method!, req.url!, text ? JSON.parse(text) : undefined)
    if (p.lost.includes(`${req.method} ${req.url}`)) return res.writeHead(status, { "content-length": 9 }).write("{", () => res.destroy()) // cut short, or the browser asks again itself
    res.writeHead(status, { "content-type": "application/json", ...(wait ? { "retry-after": String(wait) } : {}) }).end(JSON.stringify(body))
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const p: Player = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked: [], unknown: [], slowMs: 0, down: false, lost: [],
    end() { signedIn = false },
    async close() { const closed = once(server, "close"); server.close(); server.closeAllConnections(); await closed },
  }
  return p
}
