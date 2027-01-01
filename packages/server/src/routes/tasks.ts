// Tasks. What is said in one, reading it, its model and deleting it go through the addresses of chats.
import { bad, id, integer, list, object, text } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }
/** Tokens. null: as many as it needs. */
const most = (x: unknown): number | null => { if (x === null) return null; const n = integer(x, "most"); return n >= 1000 && n <= 1_000_000_000_000 ? n : bad("most") }

/** `open`: only those that aren't finished. `words`: that are in it. `atOnce`: how many of theirs run at once. `budget`: the tokens that a task gets, and those for one thing. */
route("tasks", "GET", "/v1/tasks", (c) => {
  const q = (name: string) => c.query.get(name) ?? undefined
  return c.tasks.list(account(c), { before: q("before"), bot: q("bot"), from: q("from"), words: q("words"), open: q("open") === "true" })
})
route("tasks-at-once", "PUT", "/v1/tasks/at-once", (c) => {
  const a = account(c), n = integer(object(c.body, "body").n, "n")
  if (n < 1 || n > 1000) return bad("n")
  c.tasks.allow(a, n)
  return { n }
})
route("tasks-budget", "PATCH", "/v1/tasks/budget", (c) => {
  const { one, together } = object(c.body, "body")
  c.tasks.budget(account(c), { ...(one === undefined ? {} : { one: most(one) }), ...(together === undefined ? {} : { together: most(together) }) })
  return {}
})
/** The app makes its ID. Asked again, there is still one. `from`: the chat it belongs to. `skills`: those that it is to work with. */
route("task-start", "POST", "/v1/tasks", (c) => {
  const a = account(c), b = object(c.body, "body"), task = id(b.id)
  c.tasks.start(a, { id: task, from: id(b.from, "from"), goal: text(b.goal, "goal"), ...(b.title === undefined ? {} : { title: text(b.title, "title") }), ...(b.most === undefined ? {} : { most: most(b.most) }), ...(b.skills === undefined ? {} : { skills: list(b.skills, "skills", (x) => id(x, "skill")) }) })
  return { chat: c.chats.get(a, task) }
})
/** How many tokens it may use in all. One that waited for more goes on. */
route("task-change", "PATCH", "/v1/tasks/:task", (c) => { const a = account(c), task = c.params.task!; c.tasks.limit(a, task, most(object(c.body, "body").most)); return { chat: c.chats.get(a, task) } })
/** It waits for an answer that the person doesn't have: it ends with what it had. */
route("task-without", "POST", "/v1/tasks/:task/without", (c) => { const a = account(c), task = c.params.task!; c.tasks.without(a, task); return { chat: c.chats.get(a, task) } })
/** It waits for others, and is to begin without them. */
route("task-begin", "POST", "/v1/tasks/:task/begin", (c) => { const a = account(c), task = c.params.task!; c.tasks.begin(a, task); return { chat: c.chats.get(a, task) } })
/** What it was when, and what it waited for. */
route("task-history", "GET", "/v1/tasks/:task/history", (c) => c.tasks.history(account(c), c.params.task!))
/** How many tokens the tasks for one thing may use together. */
route("group-change", "PATCH", "/v1/groups/:group", (c) => ({ group: c.tasks.limitTogether(account(c), c.params.group!, most(object(c.body, "body").most)) }))
route("task-stop", "POST", "/v1/tasks/:task/stop", (c) => { const a = account(c), task = c.params.task!; c.tasks.stop(a, task); return { chat: c.chats.get(a, task) } })
