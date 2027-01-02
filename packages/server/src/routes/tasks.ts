// Tasks. What is said in one, reading it, its model and deleting it go through the addresses of chats.
import { bad, id, integer, list, object, text } from "@fenir/protocol"
import { parseZone } from "../days.ts"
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
  const a = account(c), b = object(c.body, "body"), task = id(b.id), from = id(b.from, "from"), goal = text(b.goal, "goal")
  const isNew = !c.chats.there(a, task)
  c.tasks.start(a, { id: task, from, goal, ...(b.title === undefined ? {} : { title: text(b.title, "title") }), ...(b.most === undefined ? {} : { most: most(b.most) }), ...(b.repository === undefined ? {} : { repository: id(b.repository, "repository") }), ...(b.skills === undefined ? {} : { skills: list(b.skills, "skills", (x) => id(x, "skill")) }) })
  if (isNew) c.kept.giveSaid(a, c.chats.get(a, from).bot, goal)
  return { chat: c.chats.get(a, task) }
})
/** How many tokens it may use in all. One that waited for more goes on. */
route("task-change", "PATCH", "/v1/tasks/:task", (c) => { const a = account(c), task = c.params.task!; c.tasks.limit(a, task, most(object(c.body, "body").most)); return { chat: c.chats.get(a, task) } })
/** It waits for an answer that the person doesn't have: it ends with what it had. */
route("task-without", "POST", "/v1/tasks/:task/without", (c) => { const a = account(c), task = c.params.task!; c.tasks.without(a, task); return { chat: c.chats.get(a, task) } })
/** It waits for others, and is to begin without them. Or it would go on by itself later, and is to do so now. */
route("task-begin", "POST", "/v1/tasks/:task/begin", (c) => { const a = account(c), task = c.params.task!; c.tasks.begin(a, task); return { chat: c.chats.get(a, task) } })
/** What it was when, and what it waited for. */
route("task-history", "GET", "/v1/tasks/:task/history", (c) => c.tasks.history(account(c), c.params.task!))
/** The tasks for one thing, and what they told and asked each other, the latest first. */
route("group", "GET", "/v1/groups/:group", (c) => c.tasks.group(account(c), c.params.group!, c.query.get("before") ?? undefined))
/** How many tokens the tasks for one thing may use together. */
route("group-change", "PATCH", "/v1/groups/:group", (c) => ({ group: c.tasks.limitTogether(account(c), c.params.group!, most(object(c.body, "body").most)) }))
/** What the person says to some of them, or all: the same words for each, and all have them or none. The app makes an ID for each message. `waiting`: those whose files are still on their way, where the task is working. */
route("group-send", "POST", "/v1/groups/:group/messages", (c) => {
  const a = account(c), b = object(c.body, "body"), to = list(b.to, "to", (x) => { const t = object(x, "to"); return { task: id(t.task, "task"), id: id(t.id) } })
  const sent = c.answers.sendTogether(a, c.params.group!, to, text(b.text, "text"), parseZone(b.zone), b.files === undefined ? [] : list(b.files, "files", (x) => id(x, "file")))
  return { messages: sent.filter((m) => "from" in m), waiting: sent.filter((m) => !("from" in m)) }
})
route("task-stop", "POST", "/v1/tasks/:task/stop", (c) => { const a = account(c), task = c.params.task!; c.tasks.stop(a, task); return { chat: c.chats.get(a, task) } })
