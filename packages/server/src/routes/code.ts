// Repositories, and what a task changed in one.
import { PassThrough, pipeline } from "node:stream"
import { bad, id, integer, list, object, parseHanding, text } from "@fenir/protocol"
import { onlyToSave, route, Stream, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }
const some = (b: Record<string, unknown>, name: string) => (b[name] === undefined || b[name] === null ? undefined : text(b[name], name))
const lines = (b: Record<string, unknown>, name: string) => (b[name] === undefined ? undefined : list(b[name], name, (x) => text(x, name)))
const commit = (x: unknown): string => { const c = text(x, "now"); return /^[0-9a-f]{40,64}$/.test(c) ? c : bad("now") }

route("repositories", "GET", "/v1/repositories", (c) => ({ repositories: c.work.list(account(c)) }))
/** The app makes its ID. Asked again, there is still one. */
route("repository-add", "POST", "/v1/repositories", async (c) => {
  const a = account(c), b = object(c.body, "body")
  return { repository: await c.work.add(a, id(b.id), { folder: some(b, "folder"), address: some(b, "address"), base: some(b, "base"), name: some(b, "name"), setup: some(b, "setup"), sites: lines(b, "sites"), files: lines(b, "files"), keeps: b.keeps === undefined || b.keeps === null ? b.keeps : integer(b.keeps, "keeps") }) }
})
route("repository-change", "PATCH", "/v1/repositories/:repository", async (c) => {
  const a = account(c), b = object(c.body, "body")
  return { repository: await c.work.change(a, c.params.repository!, { base: some(b, "base"), name: some(b, "name"), setup: some(b, "setup"), sites: lines(b, "sites"), files: lines(b, "files"), keeps: b.keeps === undefined || b.keeps === null ? b.keeps : integer(b.keeps, "keeps") }) }
})
route("repository-remove", "DELETE", "/v1/repositories/:repository", (c) => { c.work.remove(account(c), c.params.repository!) })

/** File by file, as they are now, committed or not. */
route("task-changes", "GET", "/v1/tasks/:task/changes", async (c) => ({ changes: await c.work.changes(account(c), c.params.task!, c.gone) }))
/** `now`: the state that the list was of. Without a file: all of them, to save it. */
route("task-patch", "GET", "/v1/tasks/:task/patch", async (c) => {
  const a = account(c), task = c.params.task!, now = commit(c.query.get("now")), path = c.query.get("path")
  if (path !== null) return c.work.patch(a, task, { now, path, was: c.query.get("was") ?? undefined }, c.gone)
  const all = new PassThrough({ highWaterMark: 1 << 20 }), left = new AbortController(), begun = Promise.withResolvers<void>()
  all.on("error", () => {}).on("close", () => left.abort())
  c.work.download(a, task, now, async (bytes) => {
    left.signal.throwIfAborted()
    begun.resolve()
    if (!all.write(bytes)) await new Promise<void>((go) => { all.once("drain", go); left.signal.addEventListener("abort", () => go(), { once: true }) })
  }, AbortSignal.any([c.gone, left.signal])).then(() => { begun.resolve(); all.end() }, (e: Error) => { begun.reject(e); all.destroy(e) })
  await begun.promise // until then it can still say why it can't
  return new Stream((res) => {
    res.writeHead(200, { ...onlyToSave, "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="changes.patch"' })
    pipeline(all, res, () => {}) // one that breaks off is seen to be broken off
  }, () => void all.destroy())
})
/** "Looks good": the person's own word for exactly what they saw. It goes on if they leave. */
route("task-hand", "POST", "/v1/tasks/:task/changes", async (c) => {
  const a = account(c), task = c.params.task!, b = object(c.body, "body"), chat = c.chats.get(a, task)
  return { handed: await c.work.hand(a, task, parseHanding(b.how), commit(b.now), { title: some(b, "title")?.trim().slice(0, 200) || chat.title, body: some(b, "body")?.slice(0, 20_000) ?? "" }) }
})
