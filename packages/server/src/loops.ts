// Whether what a bot does still leads anywhere. No number of steps or rounds ends work: only the same thing again,
// with nothing new since, does. All of it is read from what is saved of each step and of each round of tasks, so it
// holds after a restart and from one answer to the next, and asks no model.
import type { ToolCall } from "@fenir/engine"
import { fingerprint, type Db } from "./storage.ts"

/** The same call that brings nothing new is told so from the second time on, and doesn't run any more after the third. */
const warnAt = 2, sameMost = 3
/** Different calls of one tool that bring nothing, with nothing new in between. */
const emptyWarn = 3, emptyMost = 8
/** So many calls that didn't run, and the model has to say what is in its way. */
const refusedMost = 3
/** Rounds of tasks in a row that brought nothing new. */
export const idleMost = 3

/** From when on a bot that looks again and again is told to wait longer in between. */
const waitsAt = 3

/** What came of a step. `unknown`: nobody knows whether it took effect. `waits`: what it watches hasn't changed yet, which is never a loop. */
export const came = { fresh: 0, nothing: 1, refused: 2, unknown: 3, waits: 4 } as const
export type Gave = { text: string; failed?: boolean; refused?: true; unknown?: true; /** It didn't work yet, only because something still runs. */ waits?: true; /** It comes from what was saved before, so waiting can't change it. */ kept?: true }
/** What a tool does with a call. `acts`: it changes something, so that the same once more would do it twice. "again": that can be meant, as with a click, but not while nobody knows whether it took effect. `looks`: it only finds out, so the same result for other words is nothing new. `watches`: what it gives can change by itself, such as a build or its checks, so asking again is waiting. */
export type Does = { acts?: boolean | "again"; /** What in a call says nothing about what it asks for. */ aside?: string[]; looks?: boolean; watches?: boolean }
type Row = { same: string; gave: string | null; tool: string; failed: number | null; came: number | null; woke: number }

/** With the names in one order, since a model can give them in another. */
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v)
export const sameOf = (c: ToolCall, { aside = [] }: Does = {}): string => fingerprint(JSON.stringify([c.name, sorted(Object.fromEntries(Object.entries(c.input).filter(([k, v]) => !aside.includes(k) && v !== null && v !== "")))]))

/** Each result can have codes of its own, though it says the same, each look at a page in the browser has its number, and what still runs has run for longer. */
const gaveOf = (text: string): string => fingerprint(text.replace(/\b[a-z]-[0-9a-f]{8}\b/g, "").replace(/^Page \d+/gm, "Page").replace(/, for \d+ \w+ so far\b/, ""))

/** When this work began: the person said something, or something else than the work itself woke the bot. */
const beganAt = (db: Db, chat: string) => Number(db.prepare("SELECT max(created) AS at FROM messages WHERE chat = ? AND (sender = 'person' OR (wakes = 1 AND card ->> 'kind' NOT IN ('part', 'check', 'how', 'then')))").get(chat)!.at ?? 0)
/** The steps of this work, and `last`: from which on nothing was new. That one is with them. A round of tasks that brought something counts as new. */
function stepsOf(db: Db, chat: string): { all: Row[]; since: Row[] } {
  const began = beganAt(db, chat)
  const all = db.prepare(`SELECT s.same, s.gave, s.tool, s.failed, s.came, m.created AS at FROM step_counts s JOIN messages m ON m.id = s.message WHERE m.chat = ? AND m.created > ? AND s.same IS NOT NULL ORDER BY m.created, s.nr`).all(chat, began) as (Row & { at: number })[]
  const rounds = db.prepare("SELECT created AS at, card ->> 'idle' AS idle FROM messages WHERE chat = ? AND created > ? AND card ->> 'kind' = 'then' ORDER BY created").all(chat, began) as { at: number; idle: number | null }[]
  // What another task found, asked or answered, and what a helper came to, is something new too.
  const heard = Number(db.prepare("SELECT max(created) AS at FROM messages WHERE chat = ? AND created > ? AND sender = 'fenir' AND (card ->> 'kind' IN ('finding', 'question', 'answer') OR card ->> 'helper' = 1)").get(chat, began)!.at ?? 0)
  const useful = Math.max(heard, rounds.findLast((r) => r.idle === null)?.at ?? 0), woke = rounds.at(-1)?.at ?? 0
  const rows = all.map((r) => ({ ...r, woke: Number(r.at > woke) }))
  return { all: rows, since: rows.slice(Math.max(0, rows.findLastIndex((r) => r.came === came.fresh))).filter((r) => (r as Row & { at: number }).at > useful) }
}
const times = (n: number) => (n === 2 ? "twice" : `${n} times`)

/**
 * Why a call doesn't run, if it doesn't. Asked before its own row is there.
 * Once something else has brought something new, the same call is another matter: a test after a change, or a page that was looked at in between.
 */
export function refusal(db: Db, chat: string, c: ToolCall, does: Does): string | undefined {
  const { acts = false } = does, same = sameOf(c, does), { since } = stepsOf(db, chat), mine = since.filter((r) => r.same === same && r.came !== came.refused && r.came !== came.waits)
  if (isStuck(since)) return "This didn't run, because what you do leads nowhere." // the rest of what it asked for at once
  const last = since.findLast((r) => r.came !== came.refused)
  const unsure = (r: Row) => r.came === came.unknown || r.came === null // one that a crash cut off has nothing
  if (acts === true ? mine.some(unsure) : acts && last?.same === same && unsure(last)) return "This didn't run. You did exactly this before, and it isn't known whether that took effect. Find out first. If you can't, tell the person."
  if (acts === true && mine.some((r) => r.woke && !r.failed)) return "This didn't run, because you did exactly this already, and it worked. Go on with what comes next."
  if (mine.length < sameMost) return undefined
  return `This didn't run. You did exactly this ${times(mine.length)}, and ${mine.at(-1)!.failed ? "it failed each time" : "it gave the same each time"}. Try another way, or say what is in your way. What you started and wait for is told to you by itself.`
}

/** Saves what came of a step, which has its row. Gives what the model gets: that, and a word if it leads nowhere. */
export function noted(db: Db, chat: string, message: string, nr: number, c: ToolCall, does: Does, given: Gave): string {
  const { looks = false, watches = false } = does, same = sameOf(c, does), gave = gaveOf(given.text), { all, since: before } = stepsOf(db, chat)
  // One for a tool that isn't there, or with an input that isn't valid, never runs, so `refusal` wasn't asked.
  const what = given.refused || before.filter((r) => r.same === same && r.came === came.nothing).length >= sameMost ? came.refused : given.unknown ? came.unknown : given.waits ? came.waits : given.failed ? came.nothing : !all.some((r) => (r.same === same || (looks && r.tool === c.name)) && r.gave === gave) ? came.fresh : watches && !given.kept ? came.waits : came.nothing
  db.prepare("UPDATE step_counts SET same = ?, gave = ?, came = ?, failed = ? WHERE message = ? AND nr = ?").run(same, gave, what, Number(given.failed ?? false), message, nr)
  if (what === came.fresh) return given.text
  const { since } = stepsOf(db, chat), mine = since.filter((r) => r.same === same && r.came !== came.refused).length, add = (words: string) => `${given.text}\n\n<from-fenir>\n${words}\n</from-fenir>`
  if (what === came.waits) return since.filter((r) => r.same === same && r.came === came.waits).length >= waitsAt ? add("This hasn't changed. If you wait for it, wait longer before you look again.") : given.text
  if (isStuck(since)) return add("This leads nowhere, so you get no more tools for now. Tell the person what you tried, what is in your way, and what you need from them to go on.")
  if (what === came.refused || what === came.unknown) return given.text
  if (mine >= warnAt) return add(`You did exactly this ${times(mine)}, and ${given.failed ? "it failed each time" : "it gave the same each time"}. Do something else now.`)
  const empty = emptyOf(since, c.name)
  return empty >= emptyWarn ? add(`${empty} different calls of ${c.name} in a row brought nothing new. Think about why before you try the next one.`) : given.text
}

const emptyOf = (since: Row[], tool: string) => new Set(since.filter((r) => r.tool === tool && r.came === came.nothing).map((r) => r.same)).size
const isStuck = (since: Row[]) => since.filter((r) => r.came === came.refused).length >= refusedMost || [...new Set(since.map((r) => r.tool))].some((tool) => emptyOf(since, tool) >= emptyMost)
/** Whether a bot tried the same things for so long that only the person can help. Until they write, it answers without tools. */
export const stuck = (db: Db, chat: string): boolean => isStuck(stepsOf(db, chat).since)
