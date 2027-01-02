// What a bot waits with. In a task its answer ends there, and no model is asked until it has happened or the time is over.
import type { Tool } from "../answers.ts"
import type { Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { isWake } from "../follows/is.ts"
import { aboutOf, kinds } from "./github.ts"
import type { Events } from "./store.ts"

const hour = 3600_000, longestWhat = 200
/** How long it waits if its bot doesn't say. Checks that take a day are stuck, and a person takes longer. */
const usualHours = (kind: string): number => (kind === "checks" ? 24 : 7 * 24)
const words = (description: string) => ({ type: "string", description })

export function eventTool(chats: Chats, events: Events, now: () => number = Date.now): Tool {
  const offered = () => kinds.filter(events.offers)
  return {
    name: "wait_for", work: "too", reads: false, there: (a, chat) => events.sources(a).length > 0 && !isWake(chats.open(a), chat), // a bot that only looks at what is due ends that, and starts a task for what has to wait
    description: "Waits for something that happens outside, instead of looking again and again. You are asked to go on once it has happened.",
    input: {},
    as(a) {
      const all = events.sources(a), github = all.some((s) => s.kind === "github"), other = all.some((s) => s.kind === "other")
      return { input: { type: "object", properties: {
        from: { type: "string", enum: all.map((s) => s.name) }, what: words("What you wait for, in a few words that the person understands"),
        ...(github ? { kind: { type: "string", enum: offered(), description: "From GitHub" }, about: words(`From GitHub: owner/repo#12${offered().includes("checks") ? ", and for checks owner/repo@ with the whole commit" : ""}`) } : {}),
        ...(other ? { words: { type: "array", items: { type: "string" }, description: `${github ? "From others: w" : "W"}ords that are all in it` } } : {}),
        hours: { type: "number", description: "At most" }, stop: { type: "boolean", description: "Wait for nothing any more" },
      } } }
    },
    async run(a, chat, input, signal) {
      const db = chats.open(a)
      if (input.stop === true) return { text: events.waitsNoMore(a, chat) ? "You wait for nothing any more." : "You waited for nothing." }
      const s = events.sources(a).find((x) => x.name === input.from), what = typeof input.what === "string" ? input.what.replace(/\s+/g, " ").trim() : ""
      if (!s) throw new Refused(`Say in "from" where it comes from: ${events.sources(a).map((x) => x.name).join(", ")}.`)
      if (!what || what.length > longestWhat) throw new Refused(`Say in "what" what you wait for, with at most ${longestWhat} characters.`)
      let kind = "message", about: string | null = null, some: string[] = []
      if (s.kind === "github") {
        if (!offered().includes(input.kind as never)) throw new Refused(`"kind" has to be ${offered().join(", ")}.`)
        kind = input.kind as string
        about = aboutOf(kind, typeof input.about === "string" ? input.about : "") ?? null
        if (about === null) throw new Refused(kind === "checks" ? '"about" has to be owner/repo@ and the whole commit, as git rev-parse prints it.' : '"about" has to be a pull request, such as owner/repo#12.')
      } else {
        some = Array.isArray(input.words) ? [...new Set(input.words.filter((w) => typeof w === "string").map((w) => w.trim().toLowerCase()).filter(Boolean))].sort() : []
        if (!some.length) throw new Refused(`Say in "words" what has to be in it, so that nothing else wakes you.`)
      }
      const hours = input.hours ?? usualHours(kind), until = typeof hours === "number" && hours > 0 ? Math.round(now() + hours * hour) : NaN
      if (!Number.isSafeInteger(until)) throw new Refused('"hours" has to be a number above 0.')
      const { id, created } = db.prepare("SELECT id, created FROM messages WHERE chat = ? AND state = 'writing'").get(chat) as { id: string; created: number }, task = db.prepare("SELECT began FROM tasks WHERE chat = ?").get(chat)
      const came = await events.wait(a, chat, id, { source: s.id, kind, about, words: some, what, until }, Number(task?.began ?? created), signal)
      if (came.came) {
        if (came.at === undefined) return { text: "It has happened already. What came of it is the next thing that you are given." }
        const ago = Math.round((now() - came.at) / 60_000)
        return { text: `It has happened already, ${ago < 1 ? "less than a minute" : ago === 1 ? "a minute" : `${ago} minutes`} ago. What came of it is the next thing that you are given. If only a later one counts, wait for it again.` }
      }
      if (came.unseen) return { text: `${came.unseen} You wait all the same, since GitHub may still send it here. Check what you gave in "about". If it is wrong, call this with "stop". If it is right, ${task ? "write a message without a tool, and you go on here once it has happened" : "tell the person that you wait, and that Fenir can't see it itself, and end your answer"}.` }
      const so = came.so ? ` ${came.so}` : ""
      return { text: (task ? "You wait now, and go on here once it has happened." : "You are asked here once it has happened. Tell the person that you wait, and end your answer.") + so }
    },
  }
}
