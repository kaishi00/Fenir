// Where what Fenir says stands in a chat. Messages come in the order in which they began, and an answer goes on after it began:
// what a task reports meanwhile would stand below it, and the answer would grow above that, in the middle of the page.
import type { Card, Message } from "@fenir/protocol"

export type FromFenir = Extract<Message, { from: "fenir" }>
type Answer = Extract<Message, { from: "model" }>
export type OfTask = FromFenir & { card: Extract<Card, { kind: "task" }> }
/** `rows`: one below the other. `within`: for an answer, by its ID, what came of the tasks that it started, which stand in it. */
export type Placed = { rows: Message[]; within: Map<string, OfTask[]> }

/** What is only there for the bot has no words of its own in the chat. */
const shows = (m: Message): boolean => m.from === "person" || (m.from === "model" ? m.state !== "steered" || !!m.text || !!m.did?.length : m.card !== null && !["part", "check", "how", "then", "meanwhile"].includes(m.card.kind))
export const isOfTask = (m: Message): m is OfTask => m.from === "fenir" && m.card?.kind === "task"
const started = (m: Message, task: string | null): m is Answer => m.from === "model" && task !== null && !!m.did?.some((d) => d.kind === "task" && d.task === task)

/** The answer that was written when it came. `during` is missing in what an older server saved. Then it goes by how long the answer's steps took. */
function wroteThen(all: Message[], i: number): Answer | undefined {
  const m = all[i] as FromFenir, before = all.slice(0, i)
  if (m.during !== undefined) return before.findLast((x): x is Answer => x.from === "model" && x.id === m.during)
  const last = before.findLast((x): x is Answer => x.from === "model")
  return last?.work && m.created <= last.created + last.work.ms ? last : undefined
}

/**
 * A task has one line, in the answer that started it, and its bot says what came of it. What nobody says stands at the end too:
 * that it needs the person, or how one ended that nobody waits for.
 * `before`: what this gave last time. A list that is the same stays the same one, so that an answer isn't drawn again for each word of another.
 */
export function placed(all: Message[], before?: Placed): Placed {
  const rows: Message[] = [], within: Placed["within"] = new Map()
  let last: Message | undefined
  for (const [i, m] of all.entries()) {
    if (m.from === "fenir" && shows(m)) {
      const by = wroteThen(all, i)
      if (isOfTask(m)) {
        const { task } = m.card, from = all.slice(0, i).findLast((x) => started(x, task))
        if (from && (m.card.then || from === by || from === last)) { within.set(from.id, [...(within.get(from.id) ?? []), m]); continue }
        if (task !== null && all.slice(i + 1).some((x) => isOfTask(x) && x.card.task === task)) continue // it has said something newer
      }
      if (by) { rows.splice(rows.indexOf(by), 0, m); continue }
    }
    rows.push(m)
    if (shows(m)) last = m
  }
  for (const [id, now] of within) { const had = before?.within.get(id); if (had?.length === now.length && now.every((m, i) => m === had[i])) within.set(id, had) }
  return { rows, within }
}
