// What a bot can do with tasks from a chat: start one, look at them, pass something on and stop them.
// A task itself has neither of these. The chat comes from the server, and a bot reaches only its own tasks.
import { randomUUID } from "node:crypto"
import type { Tool } from "./answers.ts"
import type { Chats } from "./chats.ts"
import { Refused } from "./commands.ts"
import { codeOf } from "./context.ts"
import { readable } from "./memory/readable.ts"
import { askedBefore, markOf, readOutside } from "./outside.ts"
import type { Db } from "./storage.ts"
import type { Tasks } from "./tasks.ts"

const listed = 10, longest = 6000
const words = (description: string) => ({ type: "string", description })

export function taskTools(chats: Chats, tasks: Tasks): Tool[] {
  /** The answer that is being written, which called the tool. */
  const writing = (db: Db, chat: string) => db.prepare("SELECT id, created FROM messages WHERE chat = ? AND state = 'writing'").get(chat) as { id: string; created: number }
  function text(input: Record<string, unknown>, name: string): string {
    const v = input[name] ?? ""
    if (typeof v !== "string") throw new Refused(`"${name}" has to be a text.`)
    return v.trim()
  }
  function named(db: Db, chat: string, code: string): string {
    const start = code.replace(/^t-/, "").replace(/[\\%_]/g, "\\$&"), all = start ? db.prepare("SELECT id FROM chats WHERE kind = 'task' AND bot = (SELECT bot FROM chats WHERE id = ?) AND id LIKE ? ESCAPE '\\' LIMIT 2").all(chat, `${start}%`) : []
    if (all.length !== 1) throw new Refused("There is no such task. Use tasks without a code to see them.")
    return all[0]!.id as string
  }
  return [
    {
      name: "start_task",
      description: "Starts work that takes many steps, beside this chat. It runs by itself, sees nothing of this chat but the goal and the person's last words, and what comes of it arrives here. Use it when they ask for something that takes long. Answer short questions yourself.",
      input: { type: "object", properties: { title: words("A few words"), goal: words("What to do, with all that it needs to know, and how to tell that it is done"), then: words("If you need what comes of it, or of several that you start now: what you do here once all of them have ended") }, required: ["title", "goal"] },
      async run(a, chat, input) {
        const db = chats.open(a), now = writing(db, chat), id = randomUUID()
        const what = text(input, "then"), by = db.prepare("SELECT sender FROM messages WHERE chat = ? AND created < ? AND (sender = 'person' OR wakes = 1) ORDER BY created DESC LIMIT 1").get(chat, now.created)?.sender
        // Or it could go on like that for ever, with nobody there.
        if (what && by === "fenir") throw new Refused('The person hasn\'t written since you began this. Start it without "then", and tell them what you would do after it.')
        tasks.start(a, { id, ...(what ? { next: { together: now.id, what } } : {}), from: chat, title: text(input, "title"), goal: text(input, "goal"), asked: askedBefore(db, chat, now.created), outside: markOf(db, now.id) > 0 })
        return { text: `Started: ${codeOf(id)}. The person can open it. What comes of it arrives here by itself, so don't wait for it.${what ? " You are asked to go on once all of them have ended." : ""}`, did: { kind: "task", id } }
      },
    },
    {
      name: "tasks",
      description: "Your tasks with this person. Without a code: the newest ones and how they are.",
      input: { type: "object", properties: { code: words("Of one task, such as t-1a2b3c4d"), do: { type: "string", enum: ["look", "tell", "stop"], description: "look: what it did and said. tell: pass on what the person wants. stop: only if they ask" }, text: words("With tell: what to pass on") } },
      async run(a, chat, input) {
        const db = chats.open(a), code = text(input, "code"), now = writing(db, chat)
        const line = (t: { id: string; title: string; task?: { state: string; ended: number | null } }) => `${codeOf(t.id)} ${t.task!.state}: ${t.title}`
        if (!code) {
          const { tasks: all } = tasks.list(a, { bot: chats.get(a, chat).bot })
          return { text: all.length ? all.slice(0, listed).map(line).join("\n") : "There are no tasks." }
        }
        const id = named(db, chat, code), what = text(input, "do") || "look"
        if (what === "stop") { tasks.stop(a, id); return { text: line(chats.get(a, id)) } }
        if (what === "tell") { tasks.tell(a, id, text(input, "text"), markOf(db, now.id) > 0); return { text: `It has it. ${line(chats.get(a, id))}` } }
        if (what !== "look") throw new Refused('"do" has to be look, tell or stop.')
        if (db.prepare("SELECT 1 FROM messages WHERE chat = ? AND outside > 0 LIMIT 1").get(id)) readOutside(db, now.id) // a stranger can have written what it says
        const clean = readable(db), steps = db.prepare("SELECT p.name, p.failed, p.result IS NULL AS open FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND p.call IS NOT NULL ORDER BY m.created DESC, p.nr DESC LIMIT 10").all(id).reverse()
        const last = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND sender = 'model' AND text <> '' ORDER BY created DESC LIMIT 1").get(id), said = last ? clean(last.id as string, last.text as string) : ""
        return { text: [line(chats.get(a, id)), ...(steps.length ? [`Its last steps: ${steps.map((s) => `${s.name}${s.open ? " (not finished)" : s.failed ? " (failed)" : ""}`).join(", ")}`] : []), said ? `It said last:\n${said.length > longest ? `…${said.slice(-longest)}` : said}` : "It has said nothing yet."].join("\n\n") }
      },
    },
  ]
}
