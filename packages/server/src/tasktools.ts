// What a bot can do with tasks from a chat: start one, look at them, pass something on and stop them.
// A task itself has neither of these. The chat comes from the server, and a bot reaches only its own tasks.
import { randomUUID } from "node:crypto"
import type { Task } from "@fenir/protocol"
import type { Tool } from "./answers.ts"
import type { Approvals, Later } from "./approvals.ts"
import type { Places } from "./code/adding.ts"
import { titleFor, type Chats } from "./chats.ts"
import { Refused } from "./commands.ts"
import { codeOf } from "./context.ts"
import { waitsIn } from "./events/waits.ts"
import { codeOf as longCode } from "./long/store.ts"
import { readable } from "./memory/readable.ts"
import { isOneOf, named, othersTool } from "./between.ts"
import { askedBefore, askedByPerson, markOf, readOutside } from "./outside.ts"
import { asksToGoOn, type Says } from "./resume.ts"
import { blockedBy, canBegin, sees } from "./together.ts"
import { transaction, type Access, type Db } from "./storage.ts"
import { endTool, type Tasks } from "./tasks.ts"
import { commandOf, stepSays } from "./waited.ts"

const listed = 10, longest = 6000
const words = (description: string) => ({ type: "string", description })

/** The answer that is being written, which called the tool. */
const writing = (db: Db, chat: string) => db.prepare("SELECT id, created FROM messages WHERE chat = ? AND state = 'writing'").get(chat) as { id: string; created: number }

const flag = (description: string) => ({ type: "boolean", description })
/** What only tasks have. How one ends is read from the call, see `saidIn` in tasks.ts. */
/** `code`: for those that work in a repository. `beforeEnd`: what one still has to hear of the others there. `state`: what its copy is now. */
export const workTools = (chats: Chats, tasks: Tasks, code?: { beforeEnd(a: Access, chat: string, signal: AbortSignal): Promise<string | undefined>; state(a: Access, chat: string, signal: AbortSignal): Promise<string | undefined> }): Tool[] => [{
  name: endTool, work: "only", reads: false,
  description: "Ends the task. Call it alone, in the same message as your last words, once you have seen what everything else gave. If the task had ended before and the person only asks about it, answer without this.",
  input: { type: "object", properties: { how: { type: "string", enum: ["done", "partly", "person", "nothing"], description: "done: all that was asked is done. partly: you can't do more, and something is missing. person: you can't go on without an answer from the person. nothing: only if this task says when to use it" }, left: words("With partly: what is missing, in one line") }, required: ["how"] },
  async run(a, chat, { how, left }, signal) {
    const db = chats.open(a), { id } = writing(db, chat)
    if (how !== "done" && how !== "partly" && how !== "person" && how !== "nothing") throw new Refused('"how" has to be done, partly or person.')
    if (how === "nothing" && !db.prepare("SELECT 1 FROM comings WHERE task = ? AND tell IN ('news', 'once') AND delivered IS NULL").get(chat)) throw new Refused("This task has to say what came of it. Use done, partly or person.")
    if (how === "partly" && (typeof left !== "string" || !left.trim() || left.length > 500)) throw new Refused('With partly, say in "left" what is missing, in one line.')
    if (Number(db.prepare("SELECT count(*) AS n FROM parts WHERE message = ?1 AND call IS NOT NULL AND nr > (SELECT max(nr) FROM parts WHERE message = ?1 AND call IS NULL)").get({ 1: id })!.n) > 1) throw new Refused("Call it alone, after you have seen what the others gave.")
    if (how === "done" && tasks.helped(db, chat)) throw new Refused("Your helpers aren't all done, or you haven't read what came of them. Write a message without a tool, and you go on once they are.")
    const waits = how === "done" ? waitsIn(db, chat) : []
    if (waits.length) throw new Refused(`You still wait for "${waits[0]!.what}". Write a message without a tool, and you go on once it happened. If you don't need it any more, call wait_for with "stop" first.`)
    const runs = how === "person" ? undefined : db.prepare("SELECT id FROM commands WHERE chat = ? AND (state <> 'settled' OR id IN (SELECT command FROM trips WHERE state <> 'done')) LIMIT 1").get(chat)
    if (runs) return { text: `A command of yours hasn't ended: ${longCode(runs.id as string)}. Wait for it, or stop it, before you end the task.`, failed: true, waits: true }
    if (tasks.notYet(db, chat)) return { text: "The task isn't over yet. Go through what comes next first, and do what is left of it.", failed: true, waits: true }
    const first = how === "person" ? undefined : await code?.beforeEnd(a, chat, signal)
    if (first) return { text: first, failed: true, waits: true }
    return { text: "Write your last words now." }
  },
}, {
  name: "start_helper", work: "lead", reads: false, acts: () => true,
  description: "Starts a helper for a long part of this task. It sees only its goal, and what comes of it arrives here. To wait for all of them, write a message without a tool.",
  input: { type: "object", properties: { title: words("A few words"), goal: words("What to do, with all it needs to know, and how to tell that it is done") }, required: ["title", "goal"] },
  async run(a, chat, input, signal) {
    const db = chats.open(a), at = await code?.state(a, chat, signal), id = randomUUID(), asked = JSON.parse(db.prepare("SELECT asked FROM tasks WHERE chat = ?").get(chat)!.asked as string) as string[]
    tasks.start(a, { id, from: chat, helper: true, by: "bot", title: text(input, "title"), goal: text(input, "goal"), asked, outside: markOf(db, writing(db, chat).id) > 0, ...(at ? { at } : {}) })
    const branch = db.prepare("SELECT branch FROM copies WHERE chat = ?").get(id)?.branch
    return { text: `Started: ${codeOf(id)}. What comes of it arrives here by itself.${branch ? ` It has a copy of its own, which begins as yours is now. Its changes don't come by themselves: get them with repository and update once it is done, and merge ${branch}.` : ""}`, did: { kind: "task", id } }
  },
}, {
  // Also for a task on its own: with its first helper, a new tool would have the provider read all of the task again at the full price.
  name: othersTool, work: "only", reads: ({ answer }) => answer === true, acts: () => true,
  description: "Tells tasks that belong together with this one what you found that changes their work, or asks one. Not for how far you are.",
  input: { type: "object", properties: {
    to: { type: "array", items: { type: "string" }, description: 'Titles or codes, or "all"' }, say: words("In one or two sentences"), shows: words("Of a finding: the file, line, address or result that shows it"),
    ask: flag("You wait for its answer"), answer: flag("This answers what it asked you"), wrong: flag("With answer: your finished work is wrong"),
  }, required: ["say"] },
  async run(a, chat, input) {
    const db = chats.open(a)
    return { text: tasks.others(a, chat, { to: input.to, say: text(input, "say"), shows: text(input, "shows"), ask: input.ask === true, answer: input.answer === true, wrong: input.wrong === true, outside: markOf(db, writing(db, chat).id) > 0 }) }
  },
}]
function text(input: Record<string, unknown>, name: string): string {
  const v = input[name] ?? ""
  if (typeof v !== "string") throw new Refused(`"${name}" has to be a text.`)
  return v.trim()
}

type Titled = { id: string; title: string }
/** What is kept of what a bot wants to pass on to a task that was stopped. */
type Passes = { outside: boolean; /** The person's own, word for word. */ words?: true; /** When it was stopped. A yes is for that stop alone. */ stop: number }
/** `there`: whether a task of this chat would have something to work with. */
/** `places`: the repositories that its bot can work in here, and how it gets to another one. */
export function taskTools(chats: Chats, tasks: Tasks, approvals: Approvals, there: (a: Access, chat: string) => boolean, places?: Places): Tool[] {
  approvals.late("resume", (a, db, r, said) => {
    if (said !== "once") return () => {}
    const { what, command } = JSON.parse(r.later!) as Later, { outside, stop, words = false } = what as Passes
    // It is gone, something in this was forgotten, or it went on meanwhile.
    if (r.goes || !tasks.is(db, r.value) || tasks.heldAt(a, r.value) !== stop) return undefined
    // They saw the words with the button.
    const theirs = askedBefore(db, r.chat, db.prepare("SELECT created FROM messages WHERE id = ?").get(r.message)!.created as number)
    return tasks.tell(a, [r.value], command, { from: r.chat, outside, words, theirs, sent: theirs, asked: true, yes: true })
  })
  /** Whether the person's own message led to this answer, and not one of Fenir's. `group`: else, what Fenir told the bot of. */
  function ledBy(db: Db, chat: string, before: number): { asked: boolean; group: string | null } {
    const m = db.prepare("SELECT card ->> 'group' AS \"group\" FROM messages WHERE chat = ? AND created < ? AND (sender = 'person' OR wakes = 1) ORDER BY created DESC LIMIT 1").get(chat, before)
    return { asked: askedByPerson(db, chat, before), group: m?.group as string | null ?? null }
  }
  /** Whether a task is for this chat's bot. One that another bot handed over is for that one, so the other chats of the bot that does it can't look at it or tell it something. */
  const isFor = "coalesce(t.giver, c.bot) = (SELECT bot FROM chats WHERE id = ?)"
  /** All tasks that are this bot's, also from other answers and chats. */
  const own = (db: Db, chat: string) => db.prepare(`SELECT c.id, c.title FROM tasks t JOIN chats c ON c.id = t.chat WHERE ${isFor} ORDER BY t.nr`).all(chat) as Titled[]
  /** Another bot's, or another person's, is like one that doesn't exist. */
  const unknown = (name: string) => `You have no task "${name}". Use tasks without a code to see them.`
  /** Those that a new one begins after: what the bot started for the same thing, by title or code, and any other of its tasks by its code, which stays with what it was started for. A title alone can be that of something from long ago. */
  function namedIn(db: Db, chat: string, group: string, names: unknown): string[] {
    const same = db.prepare("SELECT c.id, c.title FROM tasks t JOIN chats c ON c.id = t.chat WHERE c.parent = ? AND t.together = ? ORDER BY t.nr").all(chat, group) as Titled[], all = own(db, chat)
    const one = (name: unknown) => {
      if (isOneOf(same, name)) return named(same, [name], "after", unknown)
      const earlier = named(all, [name], "after", unknown)
      if (codeOf(earlier[0]!.id) !== String(name).trim().toLowerCase()) throw new Refused(`"${name}" wasn't started for this. If you mean the earlier task, give its code: ${codeOf(earlier[0]!.id)}.`)
      return earlier
    }
    return [...new Set((Array.isArray(names) ? names : [names]).flatMap((name) => one(name).map((t) => t.id)))]
  }
  function coded(db: Db, chat: string, code: string): string {
    const start = code.replace(/^t-/, "").replace(/[\\%_]/g, "\\$&"), all = start ? db.prepare(`SELECT c.id FROM chats c JOIN tasks t ON t.chat = c.id WHERE ${isFor} AND c.id NOT IN (SELECT chat FROM wakes) AND c.id LIKE ? ESCAPE '\\' LIMIT 2`).all(chat, `${start}%`) : []
    if (all.length !== 1) throw new Refused("There is no such task. Use tasks without a code to see them.")
    return all[0]!.id as string
  }
  /** What the person's own words, that this answer is about, say about a task that was stopped. Those from before that say nothing. */
  function wantsOn(a: Access, db: Db, chat: string, task: string, now: number): Says {
    if (!askedByPerson(db, chat, now)) return "no" // Fenir led to this answer
    const since = tasks.heldAt(a, task) ?? 0, read = readable(db), one = db.prepare("SELECT id, text, created, coalesce(written, created) AS written FROM messages WHERE id = ?") // one that waited was written earlier
    const said = askedBefore(db, chat, now).map((m) => one.get(m) as { id: string; text: string; created: number; written: number }).filter((m) => m.written > since)
    const named = (id: string, title: string) => ({ title: titleFor(db, id, title), code: codeOf(id) }), all = db.prepare(`SELECT c.id, c.title, t.ended FROM tasks t JOIN chats c ON c.id = t.chat WHERE ${isFor}`).all(chat) as { id: string; title: string; ended: number | null }[]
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
  /** Why one never began, and whether it could now. */
  function blocked(db: Db, id: string): string {
    const on = blockedBy(db, id), all = on.map((b) => (b.task === null ? "- A task that is deleted" : `- "${titleFor(db, b.task, db.prepare("SELECT title FROM chats WHERE id = ?").get(b.task)!.title as string)}" (${codeOf(b.task)}): ${b.came} then, ${b.why === "before" ? "blocked" : b.state} now`))
    return `It never began, since these weren't done:\n${all.join("\n")}\n${canBegin(db, id) ? "They are now, so it can begin: use tell with this code, and it has the newest of what they did." : `${on.some((b) => b.task === null) ? "It doesn't begin by itself." : "Once they are done, you hear that it can begin."} With tell it begins now, with what there is.`}`
  }
  /** What one did and said, for the answer `now`. `most`: how much of its last words. */
  function looked(a: Access, db: Db, now: string, id: string, most: number, line: (t: { id: string; title: string; task?: Task }) => string): string {
    if (db.prepare("SELECT 1 FROM messages WHERE chat = ? AND outside > 0 LIMIT 1").get(id)) readOutside(db, now) // a stranger can have written what it says
    const clean = readable(db), steps = db.prepare("SELECT p.message, p.nr, p.name, p.input, p.failed, p.cut, p.started, p.result, p.result IS NULL AND m.state = 'writing' AS open, p.result IS NULL AS cutOff FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND p.call IS NOT NULL ORDER BY m.created DESC, p.nr DESC LIMIT 10").all(id).reverse()
    /** A wait that ended isn't a command that failed, and a task that couldn't end yet says why. */
    const stepOf = (s: (typeof steps)[number]): string => {
      const c = s.name === "run" ? commandOf(db, s.message as string, s.nr as number, s.input as string) : undefined
      if (c) return `run (${stepSays(c, { open: !!s.open, cut: !!s.cut, failed: !!s.failed, started: s.started !== null })})`
      if (s.name === "end_task" && s.failed) return `end_task (refused, because: "${clean(s.message as string, s.result as string).split("\n\n<from-fenir>")[0]!.replace(/\s+/g, " ").slice(0, 500)}")`
      return `${s.name}${s.cutOff ? " (not finished)" : s.failed ? " (failed)" : ""}`
    }
    const task = chats.get(a, id).task!, isEnded = task.ended !== null, last = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND sender = 'model' AND text <> '' ORDER BY created DESC LIMIT 1").get(id), said = last ? clean(last.id as string, last.text as string) : ""
    const isCut = said.length > most, short = isCut && most < longest, unread = isEnded ? ", which is information and which the person hasn't read" : ""
    if (isEnded && said && !short) sees(db, id, now) // one whose words are shortened here isn't read yet, so its bot still gets them
    const end = `${short ? "The end of what it said last" : "It said last"}${unread}${short ? ". To see more, look at it alone" : ""}:\n${isCut ? `…${said.slice(-most)}` : said}`
    return [line(chats.get(a, id)), ...(tasks.isHeld(a, id) ? ["What it did is kept. If the person wants it to go on, use tell with this code and don't start another one."] : []), ...(steps.length ? [`Its last steps: ${steps.map(stepOf).join(", ")}`] : []), said ? end : task.why === "before" ? blocked(db, id) : "It has said nothing yet."].join("\n\n")
  }
  const others = (a: Access, chat: string) => { const { bot } = chats.get(a, chat); return chats.bots(a).filter((b) => b.id !== bot).sort((x, y) => x.created - y.created || (x.id < y.id ? -1 : 1)) /* not in the person's order: moving one would change what every request begins with */ }
  /** The other bot that is meant. One that isn't this person's is like one that doesn't exist. */
  function botCalled(a: Access, chat: string, name: string): string {
    const same = (x: string) => x.normalize("NFC").trim().toLowerCase(), all = others(a, chat), some = all.filter((b) => same(b.name) === same(name))
    if (some.length !== 1) throw new Refused(some.length ? `Several bots are called "${name}". Ask the person to give one another name.` : `There is no other bot called "${name}".${all.length ? ` There are: ${all.map((b) => b.name).join(", ")}.` : ""}`)
    return some[0]!.id
  }
  const goal = { type: "object", properties: { title: words("A few words"), goal: words("What to do, with all it needs to know, and how to tell that it is done"), then: words("What else to do here once all have ended"), after: { type: "array", items: { type: "string" }, description: "Titles it begins after, or codes of earlier ones" }, anyway: { type: "boolean", description: "Also if one of those isn't done" }, hurry: { type: "boolean", description: "Hear at once if it fails" } }, required: ["title", "goal"] }
  return [
    {
      name: "start_task", there, acts: () => true,
      as(a, chat) {
        const bots = others(a, chat), all = places?.all(a, chat) ?? bots.map((b) => places?.all(a, chat, b.id)).find((x) => x !== undefined)
        return all || bots.length ? { input: { ...goal, properties: {
          ...goal.properties,
          ...(bots.length ? { bot: words(`Another bot of theirs to do it, if that is better at it: ${bots.map((b) => b.name).join(", ")}. It may do only what both of you may`) } : {}),
          ...(all ? { repository: words(`Only to change code: ${all.length ? `${all.map((r) => r.name).join(", ")}, or the` : "the"} folder or address of ${all.length ? "another" : "its"} Git repository. One made in this chat you work on here`) } : {}),
          ...(all?.length ? { changes: { type: "array", items: { type: "string" }, description: "Titles or codes of tasks, also long ended ones, whose code changes it begins with, as they are now. It gets those of the ones in after by itself, and no others" } } : {}),
        } } } : {}
      },
      description: "Starts long work beside this chat. It runs by itself, sees nothing of this chat but the goal, the person's last words and their files. Answer short questions yourself. One task does all that they ask for, also several parts: more are slower, and miss what another finds. Start more only if they want that, or for long parts that need nothing of each other. Once all have ended, you get what came of it and tell the person, who sees only that they ended.",
      input: goal,
      async run(a, chat, input, signal) {
        const db = chats.open(a), now = writing(db, chat), id = randomUUID(), name = text(input, "repository"), bot = text(input, "bot") ? botCalled(a, chat, text(input, "bot")) : undefined
        const what = text(input, "then"), { asked, group } = ledBy(db, chat, now.created), together = (asked ? undefined : group) ?? now.id
        const after = input.after == null ? [] : namedIn(db, chat, together, input.after)
        const led = askedBefore(db, chat, now.created), skills = db.prepare("SELECT p.skill FROM skill_picks p JOIN skills s ON s.id = p.skill AND s.off = 0 JOIN skill_bots b ON b.skill = s.id AND b.bot = ? WHERE p.message IN (SELECT value FROM json_each(?)) GROUP BY p.skill ORDER BY min(p.rowid)").all(bot ?? chats.get(a, chat).bot, JSON.stringify(led)).map((r) => r.skill as string) // what the person picked for this is for the task too, as far as whoever does it has it
        if (name && !places) throw new Refused("You can't work in repositories.")
        // Those that it waits for come with what they have by then.
        const from = input.changes == null ? [] : named(own(db, chat), input.changes, "changes", unknown).map((t) => t.id)
        if (from.length && !places) throw new Refused("You can't work in repositories.")
        const given = from.length ? await places!.changes(a, chat, from, after, signal, bot) : undefined
        // Before one is added for nothing.
        if (given && name && places!.known(a, name)?.id !== given.repository.id) throw new Refused(`Those tasks changed ${given.repository.name}, and not ${name}. Leave "repository" out, or name that one.`)
        const repository = given?.repository ?? (name ? await places!.get(a, chat, now.id, name, signal, bot) : undefined)
        tasks.start(a, { id, by: "bot", next: { together, what, repair: !asked, after, anyway: input.anyway === true, hurry: input.hurry === true }, from: chat, title: text(input, "title"), goal: text(input, "goal"), ...(repository ? { repository: repository.id } : {}), ...(given ? { changes: given.changes } : {}), asked: led, skills, outside: markOf(db, now.id) > 0, ...(bot ? { bot } : {}) })
        return { text: `Started: ${codeOf(id)}. The person can open it. ${given ? `${given.say}\n` : ""}What comes of it arrives here by itself, so don't wait for it.${after.length ? " It begins when the others have ended." : ""} You are asked to go on once all of them have ended.`, did: { kind: "task", id } }
      },
    },
    {
      name: "tasks", there, acts: (input) => input.do === "tell" || input.do === "stop",
      description: "Your tasks with this person. Without a code: how the newest are.",
      input: { type: "object", properties: { code: words("Such as t-1a2b3c4d. Several to look or tell"), do: { type: "string", enum: ["look", "tell", "stop"], description: "look: what it did and said. tell: pass on what they want. One that ended keeps what it did and goes on, a blocked one begins with the newest of what it needed. stop: only if they ask" }, text: words("Else their last words") } },
      async run(a, chat, input) {
        const db = chats.open(a), code = text(input, "code"), now = writing(db, chat)
        const line = (t: { id: string; title: string; task?: Task }) => `${codeOf(t.id)} ${t.task!.why === "before" ? `blocked${t.task!.can ? ", and can begin now" : ""}` : t.task!.state}${t.task!.why === "person" ? " for the person" : t.task!.why === "others" ? " for other tasks" : t.task!.why === "event" ? " for something outside" : ""}: ${titleFor(db, t.id, t.title)}`
        if (!code) {
          const { tasks: all } = tasks.list(a, { for: chats.get(a, chat).bot, helpers: false })
          return { text: all.length ? all.slice(0, listed).map(line).join("\n") : "There are no tasks." }
        }
        const what = text(input, "do") || "look"
        if (what === "tell") {
          const ids = [...new Set(code.split(/[\s,]+/).filter(Boolean).map((x) => coded(db, chat, x)))], given = text(input, "text"), led = ledBy(db, chat, now.created), clean = readable(db), outside = markOf(db, now.id) > 0
          const sent = askedBefore(db, chat, now.created), own = given ? [] : sent.map((m) => clean(m, db.prepare("SELECT text FROM messages WHERE id = ?").get(m)!.text as string)), passes = given || own.join("\n\n")
          if (!given && (!led.asked || !own.length)) throw new Refused('The person hasn\'t written since you began this. Say in "text" what to pass on.')
          const held = ids.filter((id) => tasks.isHeld(a, id)), says = new Map(held.map((id) => [id, wantsOn(a, db, chat, id, now.created)]))
          // What they wrote since then hasn't been read, and may say something else.
          if (held.length && db.prepare("SELECT 1 FROM messages WHERE chat = ?1 AND sender = 'person' AND created > ?2 UNION SELECT 1 FROM waiting WHERE chat = ?1 AND how = 'steer' AND held = 0 AND text IS NOT NULL LIMIT 1").get({ 1: chat, 2: now.created })) throw new Refused("It was stopped, and the person has just written again. Read that first.")
          const [one] = ids, it = ids.length === 1 ? says.get(one!) : undefined
          // Where the words aren't clear, what the bot made of them only counts if nothing else could have led it to this.
          if (it === "maybe" || (it === "names" && !outside)) {
            if (db.prepare("SELECT 1 FROM approvals WHERE message = ? AND of = 'resume' AND value = ? AND answer = 'declined'").get(now.id, one!)) throw new Refused("The person has just said that it stays stopped.")
            const part = Number(db.prepare("SELECT min(nr) AS nr FROM parts WHERE message = ? AND call IS NOT NULL AND result IS NULL").get(now.id)!.nr)
            approvals.offer(a, chat, now.id, { of: "resume", value: one!, title: "A task was stopped. Let it go on?", may: ["once"], later: { part, what: { outside, stop: tasks.heldAt(a, one!)!, ...(given ? {} : { words: true }) } satisfies Passes, command: passes } })
            return { text: "It was stopped, so it hasn't got this. It isn't clear that the person wants it to go on, so they have a button for that here now. Tell them so in one line." }
          }
          // Of several, those that were stopped only get it where the person clearly wants that. The others don't wait for them.
          const not = ids.length > 1 ? held.filter((id) => says.get(id) !== "asks") : [], to = ids.filter((id) => !not.includes(id))
          if (to.length) transaction(db, () => tasks.tell(a, to, passes, { from: chat, outside, words: !given, asked: led.asked, ...(led.asked ? { sent, ...(outside ? {} : { theirs: sent }) } : {}), ...(to.some((id) => says.get(id) === "asks") ? { yes: true } : {}) }))()
          return { text: ids.map((id) => (not.includes(id) ? `It was stopped, so it hasn't got this. If the person wants it to go on, pass this on to it alone. ${line(chats.get(a, id))}` : `It has it. ${line(chats.get(a, id))}`)).join("\n") }
        }
        const codes = [...new Set(code.split(/[\s,]+/).filter(Boolean))]
        if (what === "stop" && codes.length > 1) throw new Refused("Stop takes one code at a time. Nothing was stopped.")
        if (what === "stop") { const id = coded(db, chat, codes[0] ?? ""); tasks.stop(a, id, "bot"); return { text: line(chats.get(a, id)) } }
        if (what !== "look") throw new Refused('"do" has to be look, tell or stop.')
        if (codes.length < 2) return { text: looked(a, db, now.id, coded(db, chat, codes[0] ?? ""), longest, line) }
        // One that isn't there doesn't keep the others from being seen.
        const all = codes.map((x) => { try { return { x, id: coded(db, chat, x) } } catch (e) { if (e instanceof Refused) return { x, id: undefined }; throw e } }), there = all.filter((t, i) => t.id !== undefined && all.findIndex((o) => o.id === t.id) === i), gone = all.filter((t) => t.id === undefined)
        if (!there.length) throw new Refused("There are no such tasks. Use tasks without a code to see them.")
        const each = Math.floor(longest / Math.min(there.length, 4))
        return { text: [...there.map((t) => looked(a, db, now.id, t.id!, each, line)), ...(gone.length ? [`There is no such task: ${gone.map((t) => t.x).join(", ")}. Use tasks without a code to see them.`] : [])].join("\n\n---\n\n") }
      },
    },
  ]
}
