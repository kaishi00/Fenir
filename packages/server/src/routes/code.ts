// Repositories, and what a task changed in one.
import { bad, id, list, object, parseHanding, text } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }
const some = (b: Record<string, unknown>, name: string) => (b[name] === undefined || b[name] === null ? undefined : text(b[name], name))
const lines = (b: Record<string, unknown>, name: string) => (b[name] === undefined ? undefined : list(b[name], name, (x) => text(x, name)))
const commit = (x: unknown): string => { const c = text(x, "now"); return /^[0-9a-f]{40,64}$/.test(c) ? c : bad("now") }

route("repositories", "GET", "/v1/repositories", (c) => ({ repositories: c.work.list(account(c)) }))
/** The app makes its ID. Asked again, there is still one. */
route("repository-add", "POST", "/v1/repositories", async (c) => {
  const a = account(c), b = object(c.body, "body")
  return { repository: await c.work.add(a, id(b.id), { folder: some(b, "folder"), address: some(b, "address"), base: some(b, "base"), name: some(b, "name"), setup: some(b, "setup"), sites: lines(b, "sites"), files: lines(b, "files") }) }
})
route("repository-change", "PATCH", "/v1/repositories/:repository", async (c) => {
  const a = account(c), b = object(c.body, "body")
  return { repository: await c.work.change(a, c.params.repository!, { base: some(b, "base"), name: some(b, "name"), setup: some(b, "setup"), sites: lines(b, "sites"), files: lines(b, "files") }) }
})
route("repository-remove", "DELETE", "/v1/repositories/:repository", (c) => { c.work.remove(account(c), c.params.repository!) })

/** File by file, as they are now, committed or not. */
route("task-changes", "GET", "/v1/tasks/:task/changes", async (c) => ({ changes: await c.work.changes(account(c), c.params.task!, c.gone) }))
/** `now`: the state that the list was of. Without a file: all of them, to download. */
route("task-patch", "GET", "/v1/tasks/:task/patch", (c) => c.work.patch(account(c), c.params.task!, { now: commit(c.query.get("now")), path: c.query.get("path") ?? undefined, was: c.query.get("was") ?? undefined }, c.gone))
/** "Looks good": the person's own word for exactly what they saw. It goes on if they leave. */
route("task-hand", "POST", "/v1/tasks/:task/changes", async (c) => {
  const a = account(c), task = c.params.task!, b = object(c.body, "body"), chat = c.chats.get(a, task)
  return { handed: await c.work.hand(a, task, parseHanding(b.how), commit(b.now), { title: some(b, "title")?.trim().slice(0, 200) || chat.title, body: some(b, "body")?.slice(0, 20_000) ?? "" }) }
})
