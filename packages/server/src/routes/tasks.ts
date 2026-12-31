// Tasks. What is said in one, reading it, its model and deleting it go through the addresses of chats.
import { bad, id, integer, list, object, text } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }
const most = (x: unknown): number => { const n = integer(x, "most"); return n >= 1000 && n <= 1_000_000_000 ? n : bad("most") }

/** `open`: only those that aren't finished. `words`: that are in it. */
route("tasks", "GET", "/v1/tasks", (c) => {
  const q = (name: string) => c.query.get(name) ?? undefined
  return c.tasks.list(account(c), { before: q("before"), bot: q("bot"), from: q("from"), words: q("words"), open: q("open") === "true" })
})
/** The app makes its ID. Asked again, there is still one. `from`: the chat it belongs to. `skills`: those that it is to work with. */
route("task-start", "POST", "/v1/tasks", (c) => {
  const a = account(c), b = object(c.body, "body"), task = id(b.id)
  c.tasks.start(a, { id: task, from: id(b.from, "from"), goal: text(b.goal, "goal"), ...(b.title === undefined ? {} : { title: text(b.title, "title") }), ...(b.most === undefined ? {} : { most: most(b.most) }), ...(b.skills === undefined ? {} : { skills: list(b.skills, "skills", (x) => id(x, "skill")) }) })
  return { chat: c.chats.get(a, task) }
})
/** How many tokens it may use in all. One that waited for more goes on. */
route("task-change", "PATCH", "/v1/tasks/:task", (c) => { const a = account(c), task = c.params.task!; c.tasks.limit(a, task, most(object(c.body, "body").most)); return { chat: c.chats.get(a, task) } })
route("task-stop", "POST", "/v1/tasks/:task/stop", (c) => { const a = account(c), task = c.params.task!; c.tasks.stop(a, task); return { chat: c.chats.get(a, task) } })
