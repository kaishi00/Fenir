// What a bot can do with tasks from a chat: start one, look at them, pass something on and stop them.
// A task itself has neither of these. The chat comes from the server, and a bot reaches only its own tasks.
import { randomUUID } from "node:crypto"
import type { Task } from "@fenir/protocol"
import type { Tool } from "./answers.ts"
import type { Approvals, Later } from "./approvals.ts"
import { titleFor, titleOf, type Chats } from "./chats.ts"
import { Refused } from "./commands.ts"
import { codeOf } from "./context.ts"
import { codeOf as longCode } from "./long/store.ts"
import { readable } from "./memory/readable.ts"
import { askedBefore, askedByPerson, markOf, readOutside } from "./outside.ts"
import { asksToGoOn, type Says } from "./resume.ts"
import { transaction, type Access, type Db } from "./storage.ts"
import { endTool, type Tasks } from "./tasks.ts"

const listed = 10, longest = 6000
const words = (description: string) => ({ type: "string", description })

/** The answer that is being written, which called the tool. */
const writing = (db: Db, chat: string) => db.prepare("SELECT id, created FROM messages WHERE chat = ? AND state = 'writing'").get(chat) as { id: string; created: number }

/** Only a task has it. What it says is read from the call, see `saidIn` in tasks.ts. */
export const endTask = (chats: Chats, tasks: Pick<Tasks, "notYet">): Tool => ({
  name: endTool, work: "only",
  description: "Ends the task. Call it alone, in the same message as your last words, once you have seen what everything else gave. If the task had ended before and the person only asks about it, answer without this.",
  input: { type: "object", properties: { how: { type: "string", enum: ["done", "partly", "person", "nothing"], description: "done: all that was asked is done. partly: you can't do more, and something is missing. person: you can't go on without an answer from the person. nothing: only if this task says when to use it" }, left: words("With partly: what is missing, in one line") }, required: ["how"] },
  async run(a, chat, { how, left }) {
    const db = chats.open(a), { id } = writing(db, chat)
    if (how !== "done" && how !== "partly" && how !== "person" && how !== "nothing") throw new Refused('"how" has to be done, partly or person.')
    if (how === "nothing" && !db.prepare("SELECT 1 FROM comings WHERE task = ? AND tell IN ('news', 'once') AND delivered IS NULL").get(chat)) throw new Refused("This task has to say what came of it. Use done, partly or person.")
    if (how === "partly" && (typeof left !== "string" || !left.trim() || left.length > 500)) throw new Refused('With partly, say in "left" what is missing, in one line.')
    if (Number(db.prepare("SELECT count(*) AS n FROM parts WHERE message = ?1 AND call IS NOT NULL AND nr > (SELECT max(nr) FROM parts WHERE message = ?1 AND call IS NULL)").get({ 1: id })!.n) > 1) throw new Refused("Call it alone, after you have seen what the others gave.")
    const runs = how === "person" ? undefined : db.prepare("SELECT id FROM commands WHERE chat = ? AND state <> 'settled' LIMIT 1").get(chat)
    if (runs) return { text: `A command of yours hasn't ended: ${longCode(runs.id as string)}. Wait for it, or stop it, before you end the task.`, failed: true, waits: true }
    if (tasks.notYet(db, chat)) return { text: "The task isn't over yet. Go through what comes next first, and do what is left of it.", failed: true, waits: true }
    return { text: "Write your last words now." }
  },
})

/** What is kept of what a bot wants to pass on to a task that was stopped. */
type Passes = { outside: boolean; /** When it was stopped. A yes is for that stop alone. */ stop: number }
/** `there`: whether a task of this chat would have something to work with. */
export function taskTools(chats: Chats, tasks: Tasks, approvals: Approvals, there: (a: Access, chat: string) => boolean): Tool[] {
  approvals.late("resume", (a, db, r, said) => {
    if (said !== "once") return () => {}
    const { what, command } = JSON.parse(r.later!) as Later, { outside, stop } = what as Passes
    // It is gone, something in this was forgotten, or it went on meanwhile.
    if (r.goes || !tasks.is(db, r.value) || tasks.heldAt(a, r.value) !== stop) return undefined
    return tasks.tell(a, r.value, command, { from: r.chat, outside, asked: true, yes: true, theirs: askedBefore(db, r.chat, db.prepare("SELECT created FROM messages WHERE id = ?").get(r.message)!.created as number) }) // they saw the words with the button
  })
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
  /** What the person's own words, that this answer is about, say about a task that was stopped. Those from before that say nothing. */
  function wantsOn(a: Access, db: Db, chat: string, task: string, now: number): Says {
    if (!askedByPerson(db, chat, now)) return "no" // Fenir led to this answer
    const since = tasks.heldAt(a, task) ?? 0, read = readable(db), one = db.prepare("SELECT id, text, created, coalesce(written, created) AS written FROM messages WHERE id = ?") // one that waited was written earlier
    const said = askedBefore(db, chat, now).map((m) => one.get(m) as { id: string; text: string; created: number; written: number }).filter((m) => m.written > since)
    const named = (id: string, title: string) => ({ title: titleFor(db, id, title), code: codeOf(id) }), all = db.prepare("SELECT c.id, c.title, t.ended FROM tasks t JOIN chats c ON c.id = t.chat WHERE c.bot = (SELECT bot FROM chats WHERE id = ?)").all(chat) as { id: string; title: string; ended: number | null }[]
    const it = all.find((t) => t.id === task)!, held = all.filter((t) => t !== it && tasks.isHeld(a, t.id)), others = all.filter((t) => t !== it && (t.ended === null || held.includes(t))).map((t) => named(t.id, t.title))
    // A question from before the stop asked about something else. And they can only say yes to one that was there when they wrote.
    const before = said.length ? db.prepare("SELECT id, text, state, (SELECT max(ended) FROM requests WHERE message = m.id) AS ended FROM messages m WHERE chat = ? AND created < ? AND created > ? AND sender = 'model' ORDER BY created DESC LIMIT 1").get(chat, said[0]!.created, since) : undefined
    let says: Says = "no"
    for (const m of said) {
      const next = asksToGoOn(read(m.id, m.text), named(it.id, it.title), others, before && before.state !== "steered" && Number(before.ended ?? 0) < m.written ? read(before.id as string, before.text as string) : "", !held.length)
      if (next !== "no" && (next !== "names" || says === "no")) says = next // they may have thought again
    }
    return says
  }
  return [
    {
      name: "start_task", there, acts: () => true,
      description: "Starts long work beside this chat. It runs by itself, sees nothing of this chat but the goal, the person's last words and their files, and what comes of it arrives here. Answer short questions yourself. To do something here with what comes of it, such as one list from several tasks, give each of them \"then\". Else you aren't asked to go on.",
      input: { type: "object", properties: { title: words("A few words"), goal: words("What to do, with all it needs to know, and how to tell that it is done"), then: words("What to do here once all have ended"), after: { type: "array", items: { type: "string" }, description: "With then: titles or codes it begins after" }, anyway: { type: "boolean", description: "Also if one of those isn't done" }, hurry: { type: "boolean", description: "With then: hear at once if it fails" } }, required: ["title", "goal"] },
      async run(a, chat, input) {
        const db = chats.open(a), now = writing(db, chat), id = randomUUID()
        const what = text(input, "then"), { asked, group } = ledBy(db, chat, now.created), together = (asked ? undefined : group) ?? now.id
        const after = input.after === undefined ? [] : what ? namedIn(db, together, input.after) : undefined
        if (!after) throw new Refused('"after" needs "then": only tasks for one thing wait for each other.')
        const led = askedBefore(db, chat, now.created), skills = db.prepare("SELECT p.skill FROM skill_picks p JOIN skills s ON s.id = p.skill AND s.off = 0 JOIN skill_bots b ON b.skill = s.id AND b.bot = ? WHERE p.message IN (SELECT value FROM json_each(?)) GROUP BY p.skill ORDER BY min(p.rowid)").all(chats.get(a, chat).bot, JSON.stringify(led)).map((r) => r.skill as string) // what the person picked for this is for the task too
        tasks.start(a, { id, by: "bot", ...(what ? { next: { together, what, repair: !asked, after, anyway: input.anyway === true, hurry: input.hurry === true } } : {}), from: chat, title: text(input, "title"), goal: text(input, "goal"), asked: led, skills, outside: markOf(db, now.id) > 0 })
        return { text: `Started: ${codeOf(id)}. The person can open it. ${what ? `What comes of it arrives here by itself, so don't wait for it.${after.length ? " It begins when the others have ended." : ""} You are asked to go on once all of them have ended.` : "The person gets here what comes of it, so don't wait for it. You aren't asked to go on then, as it has no \"then\"."}`, did: { kind: "task", id } }
      },
    },
    {
      name: "tasks", there, acts: (input) => input.do === "tell" || input.do === "stop",
      description: "Your tasks with this person. Without a code: the newest and how they are.",
      input: { type: "object", properties: { code: words("Such as t-1a2b3c4d"), do: { type: "string", enum: ["look", "tell", "stop"], description: "look: what it did and said. tell: pass on what they want. A stopped one goes on with it and keeps what it did. stop: only if they ask" }, text: words("What to pass on") } },
      async run(a, chat, input) {
        const db = chats.open(a), code = text(input, "code"), now = writing(db, chat)
        const line = (t: { id: string; title: string; task?: Task }) => `${codeOf(t.id)} ${t.task!.state}${t.task!.why === "person" ? " for the person" : t.task!.why === "others" ? " for other tasks" : ""}: ${titleFor(db, t.id, t.title)}`
        if (!code) {
          const { tasks: all } = tasks.list(a, { bot: chats.get(a, chat).bot })
          return { text: all.length ? all.slice(0, listed).map(line).join("\n") : "There are no tasks." }
        }
        const id = named(db, chat, code), what = text(input, "do") || "look"
        if (what === "stop") { tasks.stop(a, id, "bot"); return { text: line(chats.get(a, id)) } }
        if (what === "tell") {
          const passes = text(input, "text"), outside = markOf(db, now.id) > 0, { asked } = ledBy(db, chat, now.created)
          const held = tasks.isHeld(a, id), says = held && passes ? wantsOn(a, db, chat, id, now.created) : "no"
          // What they wrote since then hasn't been read, and may say something else.
          if (held && db.prepare("SELECT 1 FROM messages WHERE chat = ?1 AND sender = 'person' AND created > ?2 UNION SELECT 1 FROM waiting WHERE chat = ?1 AND how = 'steer' AND held = 0 AND text IS NOT NULL LIMIT 1").get({ 1: chat, 2: now.created })) throw new Refused("It was stopped, and the person has just written again. Read that first.")
          // Where the words aren't clear, what the bot made of them only counts if nothing else could have led it to this.
          if (says === "maybe" || (says === "names" && !outside)) {
            if (db.prepare("SELECT 1 FROM approvals WHERE message = ? AND of = 'resume' AND value = ? AND answer = 'declined'").get(now.id, id)) throw new Refused("The person has just said that it stays stopped.")
            const part = Number(db.prepare("SELECT min(nr) AS nr FROM parts WHERE message = ? AND call IS NOT NULL AND result IS NULL").get(now.id)!.nr)
            approvals.offer(a, chat, now.id, { of: "resume", value: id, title: "A task was stopped. Let it go on?", may: ["once"], later: { part, what: { outside, stop: tasks.heldAt(a, id)! } satisfies Passes, command: passes } })
            return { text: "It was stopped, so it hasn't got this. It isn't clear that the person wants it to go on, so they have a button for that here now. Tell them so in one line." }
          }
          transaction(db, () => tasks.tell(a, id, passes, { from: chat, outside, asked, ...(asked && !outside ? { theirs: askedBefore(db, chat, now.created) } : {}), ...(says === "asks" ? { yes: true } : {}) }))()
          return { text: `It has it. ${line(chats.get(a, id))}` }
        }
        if (what !== "look") throw new Refused('"do" has to be look, tell or stop.')
        if (db.prepare("SELECT 1 FROM messages WHERE chat = ? AND outside > 0 LIMIT 1").get(id)) readOutside(db, now.id) // a stranger can have written what it says
        const clean = readable(db), steps = db.prepare("SELECT p.name, p.failed, p.result IS NULL AS open FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND p.call IS NOT NULL ORDER BY m.created DESC, p.nr DESC LIMIT 10").all(id).reverse()
        const last = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND sender = 'model' AND text <> '' ORDER BY created DESC LIMIT 1").get(id), said = last ? clean(last.id as string, last.text as string) : ""
        return { text: [line(chats.get(a, id)), ...(tasks.isHeld(a, id) ? ["What it did is kept. If the person wants it to go on, use tell with this code and don't start another one."] : []), ...(steps.length ? [`Its last steps: ${steps.map((s) => `${s.name}${s.open ? " (not finished)" : s.failed ? " (failed)" : ""}`).join(", ")}`] : []), said ? `It said last:\n${said.length > longest ? `…${said.slice(-longest)}` : said}` : "It has said nothing yet."].join("\n\n") }
      },
    },
  ]
}
