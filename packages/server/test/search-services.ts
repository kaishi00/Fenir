// Stand-ins for Parallel, SearXNG and Firecrawl on one address, which answer as
// the real ones did (Parallel on 2026-12-30) and keep what they were asked.
import { once } from "node:events"
import http from "node:http"
import type { AddressInfo } from "node:net"
import type { TestContext } from "node:test"

export type Asked = { path: string; headers: http.IncomingHttpHeaders; raw: string; body: any }
export type Answers = (q: Asked, res: http.ServerResponse) => unknown
type Hit = { url: string; title: string | null; publish_date: string | null; excerpts: string[] }

export const hits: Hit[] = [
  { url: "https://beans.example/sow", title: "When to sow beans", publish_date: "2026-04-02", excerpts: ["Sow them from the middle of May.", "Not before the last frost."] },
  { url: "https://garden.example/calendar", title: null, publish_date: null, excerpts: ["A calendar for the garden."] },
]
export const events = (res: http.ServerResponse) => res.writeHead(200, { "content-type": "text/event-stream" })
export const json = (res: http.ServerResponse, status: number, body: unknown, headers = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body))
/** What Parallel gives for these. */
export const result = (id: number, results: unknown[] = hits, session = "session_1") => {
  const all = { search_id: "search_1", results, warnings: null, metadata: null, session_id: session }
  return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(all) }], isError: false, structuredContent: all } }
}
export const parallelSays: Answers = (q, res) => { events(res).end(`event: message\ndata: ${JSON.stringify(result(q.body.id))}\n\n`) }
export const searxngSays: Answers = (_, res) => { json(res, 200, { query: "q", results: [{ url: "https://beans.example/sow", title: "When to sow beans", content: "Sow them from the middle of May.", publishedDate: null }], unresponsive_engines: [] }) }

/** `picture`: what is at /bean.png. `parallel`, `searxng`, `firecrawl`: how each answers, which a test can change at any time. `page`: what is at /app, also once it is there. */
export async function services(t: Pick<TestContext, "after">) {
  const s = {
    asked: [] as Asked[], base: "", parallelAt: "", page: "<title>App</title><div id=app></div>" as string | Promise<string>,
    picture: undefined as Buffer | undefined,
    parallel: parallelSays, searxng: searxngSays,
    firecrawl: ((q, res) => { json(res, 200, { success: true, data: { markdown: `Drawn. ${"It has more text. ".repeat(20)}[On](https://beans.example/on)`, metadata: { title: "Drawn", sourceURL: q.body.url, url: q.body.url, statusCode: 200 } } }) }) as Answers,
  }
  const server = http.createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const part of req) parts.push(part as Buffer)
    const raw = Buffer.concat(parts).toString(), q: Asked = { path: req.url!, headers: req.headers, raw, body: raw ? JSON.parse(raw) : undefined }
    s.asked.push(q)
    await (q.path.startsWith("/mcp") ? s.parallel : q.path.startsWith("/searx/search?") ? s.searxng : q.path.endsWith("/scrape") ? s.firecrawl : async (_: Asked, r: http.ServerResponse) => { if (q.path === "/bean.png" && s.picture) return r.writeHead(200, { "content-type": "image/png" }).end(s.picture); if (q.path !== "/app") return r.writeHead(404).end(); const page = await s.page; r.writeHead(200, { "content-type": "text/html" }).end(page) })(q, res)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => { server.closeAllConnections(); server.close() })
  s.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  s.parallelAt = `${s.base}/mcp?tools=web_search`
  return s
}
