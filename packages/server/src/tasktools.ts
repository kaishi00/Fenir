// What a bot can do with tasks from a chat: start one, look at them, pass something on and stop them.
// A task itself has neither of these. The chat comes from the server, and a bot reaches only its own tasks.
import { randomUUID } from "node:crypto"
import type { Task } from "@fenir/protocol"
import type { Tool } from "./answers.ts"
import { titleFor, titleOf, type Chats } from "./chats.ts"
import { Refused } from "./commands.ts"
import { codeOf } from "./context.ts"
import { codeOf as longCode } from "./long/store.ts"
import { readable } from "./memory/readable.ts"
import { askedBefore, askedByPerson, markOf, readOutside } from "./outside.ts"
import type { Access, Db } from "./storage.ts"
import { endTool, type Tasks } from "./tasks.ts"

const listed = 10, longest = 6000
const words = (description: string) => ({ type: "string", description })

/** The answer that is being written, which called the tool. */
const writing = (db: Db, chat: string) => db.prepare("SELECT id, created FROM messages WHERE chat = ? AND state = 'writing'").get(chat) as { id: string; created: number }

/** Only a task has it. What it says is read from the call, see `saidIn` in tasks.ts. */
export const endTask = (chats: Chats): Tool => ({
  name: endTool, work: "only",
  description: "Ends the task. Call it alone, in the same message as your last words, once you have seen what everything else gave. If the task had ended before and the person only asks about it, answer without this.",
  input: { type: "object", properties: { how: { type: "string", enum: ["done", "partly", "person"], description: "done: all that was asked is done. partly: you can't do more, and something is missing. person: you can't go on without an answer from the person" }, left: words("With partly: what is missing, in one line") }, required: ["how"] },
  async run(a, chat, { how, left }) {
    const db = chats.open(a), { id } = writing(db, chat)
    if (how !== "done" && how !== "partly" && how !== "person") throw new Refused('"how" has to be done, partly or person.')
    if (how === "partly" && (typeof left !== "string" || !left.trim() || left.length > 500)) throw new Refused('With partly, say in "left" what is missing, in one line.')
    if (Number(db.prepare("SELECT count(*) AS n FROM parts WHERE message = ?1 AND call IS NOT NULL AND nr > (SELECT max(nr) FROM parts WHERE message = ?1 AND call IS NULL)").get({ 1: id })!.n) > 1) throw new Refused("Call it alone, after you have seen what the others gave.")
    const runs = how === "person" ? undefined : db.prepare("SELECT id FROM commands WHERE chat = ? AND state <> 'settled' LIMIT 1").get(chat)
    if (runs) throw new Refused(`A command of yours hasn't ended: ${longCode(runs.id as string)}. Wait for it, or stop it, before you end the task.`)
    return { text: "Write your last words now." }
  },
})

/** `there`: whether a task of this chat would have something to work with. */
export function taskTools(chats: Chats, tasks: Tasks, there: (a: Access, chat: string) => boolean): Tool[] {
  /** Whether the person's own message led to this answer, and not one of Fenir's. `group`: else, what Fenir told the bot of. */
  function ledBy(db: Db, chat: string, before: number): { asked: boolean; group: string | null } {
    const m = db.prepare("SELECT card ->> 'group' AS \"group\" FROM messages WHERE chat = ? AND created < ? AND (sender = 'person' OR wakes = 1) ORDER BY created DESC LIMIT 1").get(chat, before)
    return { asked: askedByPerson(db, chat, before), group: m?.group as string | null ?? null }
  }
  /** Those of a group that are meant, by their titles or codes. */
  function namedIn(db: Db, group: string, names: unknown): string[] {
    const all = db.prepare("SELECT c.id, c.title FROM tasks t JOIN chats c ON c.id = t.chat WHERE t.together = ? ORDER BY t.nr").all(group) as { id: string; title: string }[], given = typeof names === "string" ? [names] : names ?? []
    if (!Array.isArray(given) || given.some((x) => typeof x !== "string")) throw new Refused('"after" has to be a list of titles or codes.')
    return (given as string[]).map((name) => {
      const same = (x: string) => x.trim().toLowerCase(), some = all.filter((t) => codeOf(t.id) === same(name)), found = some.length ? some : all.filter((t) => same(t.title) === same(titleOf(name)))
      if (found.length > 1) throw new Refused(`Two tasks are called "${name}". Use the code: ${found.map((t) => codeOf(t.id)).join(" or ")}.`)
      if (!found.length) throw new Refused(`There is no task "${name}" for this. Start the ones that it needs first, with "then" too.`)
      return found[0]!.id
    })
  }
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
      name: "start_task", there,
      description: "Starts work that takes many steps, beside this chat. It runs by itself, sees nothing of this chat but the goal, the person's last words and the files with them, and what comes of it arrives here. Use it when they ask for something that takes long. Answer short questions yourself.",
      input: { type: "object", properties: { title: words("A few words"), goal: words("What to do, with all that it needs to know, and how to tell that it is done"), then: words("If you need what comes of it, or of several that you start now: what you do here once all of them have ended"), after: { type: "array", items: { type: "string" }, description: "With then: titles or codes of the others that it begins after. It gets what came of them" }, anyway: { type: "boolean", description: "It begins also if one of those isn't done" }, hurry: { type: "boolean", description: "With then: you are asked at once if it fails" } }, required: ["title", "goal"] },
      async run(a, chat, input) {
        const db = chats.open(a), now = writing(db, chat), id = randomUUID()
        const what = text(input, "then"), { asked, group } = ledBy(db, chat, now.created), together = asked ? now.id : group
        // Or it could go on like that for ever, with nobody there.
        if (what && !together) throw new Refused('The person hasn\'t written since you began this. Start it without "then", and tell them what you would do after it.')
        const after = input.after === undefined ? [] : what ? namedIn(db, together!, input.after) : undefined
        if (!after) throw new Refused('"after" needs "then": only tasks for one thing wait for each other.')
        tasks.start(a, { id, by: "bot", ...(what ? { next: { together: together!, what, repair: !asked, after, anyway: input.anyway === true, hurry: input.hurry === true } } : {}), from: chat, title: text(input, "title"), goal: text(input, "goal"), asked: askedBefore(db, chat, now.created), outside: markOf(db, now.id) > 0 })
        return { text: `Started: ${codeOf(id)}. The person can open it. What comes of it arrives here by itself, so don't wait for it.${after.length ? " It begins when the others have ended." : ""}${what ? " You are asked to go on once all of them have ended." : ""}`, did: { kind: "task", id } }
      },
    },
    {
      name: "tasks", there,
      description: "Your tasks with this person. Without a code: the newest ones and how they are.",
      input: { type: "object", properties: { code: words("Of one task, such as t-1a2b3c4d"), do: { type: "string", enum: ["look", "tell", "stop"], description: "look: what it did and said. tell: pass on what the person wants. stop: only if they ask" }, text: words("With tell: what to pass on") } },
      async run(a, chat, input) {
        const db = chats.open(a), code = text(input, "code"), now = writing(db, chat)
        const line = (t: { id: string; title: string; task?: Task }) => `${codeOf(t.id)} ${t.task!.state}${t.task!.why === "person" ? " for the person" : t.task!.why === "others" ? " for other tasks" : ""}: ${titleFor(db, t.id, t.title)}`
        if (!code) {
          const { tasks: all } = tasks.list(a, { bot: chats.get(a, chat).bot })
          return { text: all.length ? all.slice(0, listed).map(line).join("\n") : "There are no tasks." }
        }
        const id = named(db, chat, code), what = text(input, "do") || "look"
        if (what === "stop") { tasks.stop(a, id, "bot"); return { text: line(chats.get(a, id)) } }
        if (what === "tell") { tasks.tell(a, id, text(input, "text"), { from: chat, outside: markOf(db, now.id) > 0, asked: ledBy(db, chat, now.created).asked }); return { text: `It has it. ${line(chats.get(a, id))}` } }
        if (what !== "look") throw new Refused('"do" has to be look, tell or stop.')
        if (db.prepare("SELECT 1 FROM messages WHERE chat = ? AND outside > 0 LIMIT 1").get(id)) readOutside(db, now.id) // a stranger can have written what it says
        const clean = readable(db), steps = db.prepare("SELECT p.name, p.failed, p.result IS NULL AS open FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND p.call IS NOT NULL ORDER BY m.created DESC, p.nr DESC LIMIT 10").all(id).reverse()
        const last = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND sender = 'model' AND text <> '' ORDER BY created DESC LIMIT 1").get(id), said = last ? clean(last.id as string, last.text as string) : ""
        return { text: [line(chats.get(a, id)), ...(steps.length ? [`Its last steps: ${steps.map((s) => `${s.name}${s.open ? " (not finished)" : s.failed ? " (failed)" : ""}`).join(", ")}`] : []), said ? `It said last:\n${said.length > longest ? `…${said.slice(-longest)}` : said}` : "It has said nothing yet."].join("\n\n") }
      },
    },
  ]
}
