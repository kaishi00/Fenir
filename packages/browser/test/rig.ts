// A home, the internet and a filter between them, for browsers in tests. The filter here is a stand-in for the household's.
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import type { TestContext } from "node:test"
import { openBrowsers, type Browsers, type Place } from "../src/index.ts"
import { open, packed, pieces, type Db, type Rest, type SitePart } from "../src/state.ts"

export const linux = process.platform === "linux"
type Options = Parameters<typeof openBrowsers>[1] & object
/** In Fenir's app these tests run on its own pages (packages/desktop/test/real/pages.ts). Otherwise in Chromium in its box. */
const app = (globalThis as { fenirApp?: (place: Place, o: Options) => Browsers }).fenirApp
export const inApp = !!app
export const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && !i.internal && i.family === "IPv4")?.address ?? "127.0.0.1"
const listen = async (s: net.Server, ...at: [string] | [number, string]) => { s.listen(...at as [number, string]); await once(s, "listening"); return (s.address() as AddressInfo).port }

export async function site(t: TestContext, answer: http.RequestListener, host = "127.0.0.1") {
  const seen: string[] = []
  const s = http.createServer((q, r) => { seen.push(q.url!); r.setHeader("content-type", "text/html; charset=utf-8"); answer(q, r) })
  s.on("upgrade", (q, socket) => { seen.push(`socket ${q.url}`); socket.destroy() })
  const port = await listen(s, 0, host)
  t.after(() => { s.closeAllConnections(); s.close() })
  return { port, seen }
}
/** `names`: the sites that there are, each with its port. Everything else is refused. */
export async function filter(t: TestContext, folder: string, names: Record<string, number>) {
  const refused: string[] = [], at = path.join(folder, "way-out")
  const s = http.createServer((q, r) => {
    const u = URL.parse(q.url!), port = u && names[u.hostname]
    if (!u || !port) { refused.push(q.url!); r.writeHead(403); return r.end("Refused by the filter") }
    q.pipe(http.request({ port, host: "127.0.0.1", method: q.method!, path: u.pathname + u.search, headers: q.headers }, (x) => { r.writeHead(x.statusCode!, x.headers); x.pipe(r) }).on("error", () => r.destroy()))
  })
  s.on("connect", (q, c) => { refused.push(q.url!); c.on("error", () => {}); c.end("HTTP/1.1 403 Forbidden\r\n\r\n") })
  const port = app ? await listen(s, 0, "127.0.0.1") : await listen(s, at)
  t.after(() => { s.closeAllConnections(); s.close() })
  return { at: app ? `127.0.0.1:${port}` : at, refused }
}
export function folder(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-b-"))
  // Electron keeps the files of a profile open until it ends, and Windows deletes no such file.
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) } catch (e) { if (!app || process.platform !== "win32") throw e } })
  return dir
}
/** One person's browsers, and a site they can reach at http://site.test/. */
export async function person(t: TestContext, pages: Record<string, string> | http.RequestListener, o: Options & { names?: Record<string, number>; place?: Partial<Place> } = {}) {
  const dir = folder(t), web = await site(t, typeof pages === "function" ? pages : (q, r) => r.end(pages[q.url!.split("?")[0]!] ?? "<h1>Nothing here</h1>"))
  const f = await filter(t, dir, { "site.test": web.port, "other.test": web.port, "third.test": web.port, ...o.names })
  const place: Place = { folder: dir, wayOut: f.at, check: async () => undefined, ...o.place }
  const all: Browsers[] = []
  const start = () => { const b = (app ?? openBrowsers)(place, o); all.push(b); return b }
  t.after(async () => { for (const b of all) await b.close() })
  return { dir, web, filter: f, place, open: start, browsers: start() }
}
/** The reference of the first line that has this. */
export function ref(text: string | undefined, line: RegExp): string {
  const at = text?.split("\n").find((l) => line.test(l)), found = /\[((?:f\d+)?e\d+)\]/.exec(at ?? "")?.[1]
  if (!found) throw new Error(`No reference in a line like ${line}:\n${text}`)
  return found
}
export async function until(what: string, is: () => unknown, ms = 30_000): Promise<void> {
  for (const end = Date.now() + ms; !await is();) {
    if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

/** What a browser holds, all at once. */
type Site = { local: Record<string, string>; dbs: (Omit<Db, "stores"> & { stores: (Db["stores"][number] & { rows: unknown[] })[] })[]; lost?: true }
export type State = Rest & { sites: Record<string, Site> }
export type Parcel = { data: Buffer; secrets: string[] }
function* parts(origin: string, { local, dbs, lost }: Site): Generator<SitePart> {
  yield ["site", origin, local]
  for (const d of dbs) {
    yield ["db", { ...d, stores: d.stores.map(({ rows: _, ...s }) => s) }]
    for (const [n, { rows }] of d.stores.entries()) for (let at = 0; at < rows.length; at += 1000) yield ["rows", n, rows.slice(at, at + 1000) as [unknown, unknown][]]
  }
  if (lost) yield ["lost"]
}
export const pack = ({ sites, ...rest }: State): Buffer => Buffer.concat([...pieces({ rest, sites: () => Object.entries(sites).flatMap(([origin, x]) => [...parts(origin, x)].map(packed)) })])
export function unpack(b: Buffer): State {
  const [rest, ...all] = framesOf(b), sites: State["sites"] = {}
  let now: Site
  for (const p of all as SitePart[]) {
    if (p[0] === "site") now = sites[p[1]] = { local: p[2], dbs: [] }
    else if (p[0] === "db") now!.dbs.push({ ...p[1], stores: p[1].stores.map((s) => ({ ...s, rows: [] })) })
    else if (p[0] === "rows") now!.dbs.at(-1)!.stores[p[1]]!.rows.push(...p[2])
    else if (p[0] === "lost") now!.lost = true
  }
  return { ...rest as Rest, sites }
}
export function framesOf(b: Buffer): unknown[] { const all: unknown[] = []; for (let at = 0, n; at < b.length; at += 4 + n) { n = b.readUInt32BE(at); all.push(open(b.subarray(at + 4, at + 4 + n))) } return all }
export async function leave(b: Browsers, bot: string): Promise<Parcel> { const all: Buffer[] = [], secrets = await b.leave(bot, async (p) => { all.push(p) }); return { data: Buffer.concat(all), secrets } }
/** In two pieces, as a large one comes. */
export async function arrive(b: Browsers, bot: string, { data, secrets }: Parcel, epoch: number, gone?: string): Promise<void> {
  const half = data.length >> 1
  for (const [from, to] of [[0, half], [half, data.length]] as const) await b.bring(bot, epoch, { size: data.length, from, data: data.subarray(from, to), secrets, gone })
}
