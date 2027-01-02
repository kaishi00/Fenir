// How an answer came about, for the person whose chat it is: what the model thought, as far as it shows that, what it said on
// the way, and what it did, in that order. It is only ever read for them. Models get what `context.ts` gives them. Of thinking, that is only what a provider
// wants back for the model that thought it.
import type { AnswerStep, Work } from "@fenir/protocol"
import type { Db } from "./storage.ts"
import { commandOf } from "./waited.ts"

/** What of a call says what exactly it was for. What a bot types into a page isn't shown, since that can be a password. */
const signedIn = /^(?:([a-z][a-z\d+.-]*:[\\/]+)[^\\/?#]*|[^\\/?#\s]*:[^\\/?#]*)@/i // a name and a password in front of an address. What is read can also be a file, by its name
const shown: Record<string, string> = { search_web: "words", read: "what", browser: "address", run: "command", make_file: "name", start_task: "title", skill: "name", search_memory: "words" }
function ofCall(tool: string, input: string): string | null {
  const key = shown[tool], x = key === undefined ? undefined : (JSON.parse(input) as Record<string, unknown>)[key], text = (Array.isArray(x) ? x : [x]).filter((y) => typeof y === "string").map((y) => (tool === "browser" || (tool === "read" && (/^\s*[a-z][a-z\d+.-]*:[\\/]/i.test(y) || !/\s/.test(y.trim()))) ? y.trim().replace(signedIn, "$1") : y)).join(", ").trim()
  return text || null
}

/** What the model shows of its thinking for one request. `ended`: when the last piece of it came. */
export type Thought = { text: string; started: number; ended: number }
/** Saves it before the part that it led to, or before the last words. In the caller's transaction. */
export function keepThought(db: Db, message: string, t: Thought | undefined): void {
  if (!t?.text.trim()) return
  db.prepare("INSERT INTO thoughts (message, nr, text, started, ms) SELECT ?1, coalesce(max(nr), 0) + 1, ?2, ?3, ?4 FROM parts WHERE message = ?1 ON CONFLICT DO NOTHING").run({ 1: message, 2: t.text.trim(), 3: t.started, 4: Math.max(0, t.ended - t.started) })
}
/** What a model did for an answer, and what it thought, are gone. What the person sees of it stays. */
export function dropSteps(db: Db, message: string): void {
  db.prepare("DELETE FROM parts WHERE message = ?").run(message)
  db.prepare("DELETE FROM thoughts WHERE message = ?").run(message)
}

/** What an answer shows of its steps without a look at each. `thinking`: since when it does. */
export const works = (db: Db) => {
  const used = db.prepare("SELECT tool, count(*) AS times, max(started + coalesce(ms, 0)) AS upto FROM step_counts WHERE message = ? GROUP BY tool ORDER BY min(nr)")
  const thought = db.prepare("SELECT total(ms) AS ms, max(started + ms) AS upto FROM thoughts WHERE message = ?")
  const open = db.prepare("SELECT name, input, started FROM parts WHERE message = ? AND started IS NOT NULL AND result IS NULL ORDER BY nr LIMIT 1")
  return (m: { id: string; created: number; written: number | null; state: string | null }, thinking?: number): Work | undefined => {
    const tools = used.all(m.id) as { tool: string; times: number; upto: number }[], t = thought.get(m.id) as { ms: number; upto: number | null }, began = m.written ?? m.created // `created` only keeps the order after a clock was set back
    const step = m.state === "writing" ? open.get(m.id) as { name: string; input: string; started: number } | undefined : undefined
    const now = step ? { tool: step.name, of: ofCall(step.name, step.input), started: step.started } : thinking === undefined ? undefined : { tool: null, of: null, started: thinking }
    if (!tools.length && t.upto === null && !now) return undefined
    return { tools: tools.map(({ tool, times }) => ({ tool, times })), ...(t.upto === null ? {} : { thought: t.ms }), ms: Math.max(0, ...tools.map((x) => x.upto - began), (t.upto ?? 0) - began), ...(now ? { now } : {}) }
  }
}

/** All steps of an answer. None of one whose steps are gone because something in them was forgotten. */
export function stepsOf(db: Db, message: string): AnswerStep[] {
  const parts = db.prepare("SELECT nr, text, call, name, input, result, failed, cut, started, ms, (SELECT id FROM commands WHERE message = p.message AND part = p.nr ORDER BY created DESC, rowid DESC LIMIT 1) AS command FROM parts p WHERE message = ? ORDER BY nr").all(message) as { nr: number; text: string; call: string | null; name: string; input: string; result: string | null; failed: number | null; cut: number; started: number | null; ms: number | null; command: string | null }[]
  const thoughts = db.prepare("SELECT nr, text, started, ms FROM thoughts WHERE message = ? ORDER BY nr").all(message) as { nr: number; text: string; started: number; ms: number }[]
  const m = db.prepare("SELECT text, said FROM messages WHERE id = ?").get(message) as { text: string; said: string | null }, said = JSON.parse(m.said ?? "[]") as number[], turns = parts.filter((p) => p.call === null && p.text).length
  let turn = Math.max(0, said.length - 1 - turns) // those before something was forgotten have no parts any more
  let from = 0 // an answer from before `said` has each thing in its text, one after the other
  const all: (AnswerStep & { nr: number })[] = parts.flatMap((p): (AnswerStep & { nr: number })[] => {
    const c = p.cut ? commandOf(db, message, p.nr, p.input) : undefined
    if (p.call !== null) return p.started === null && p.result === null ? [] : [{ nr: p.nr, ...(p.started === null ? {} : { started: p.started }), ...(p.ms === null ? {} : { ms: p.ms }), kind: "tool", tool: p.name, of: ofCall(p.name, p.input) ?? c?.text ?? null, ...(c ? { cut: !c.outcome ? "goes-on" as const : c.outcome.kind === "unknown" ? "unknown" as const : "over" as const } : {}), ...(p.failed ? { failed: true as const } : {}), ...(c ? { command: c.id } : p.command === null ? {} : { command: p.command }) }]
    if (!p.text) return []
    const start = said.length ? said[turn++]! : m.text.indexOf(p.text, from)
    if (start < 0) return []
    from = start + p.text.length
    return [{ nr: p.nr, kind: "said", start, length: p.text.length }]
  })
  return [...thoughts.map((t) => ({ ...t, kind: "thought" as const })), ...all].sort((x, y) => x.nr - y.nr).map(({ nr: _, ...s }) => s)
}
