// An answer in which the model asked for tools has several turns. What it said in them, and what it said last, as it was
// saved: whoever gives that to a model asks `readable` about the message first.
import type { Db } from "./storage.ts"

/** What the person sees of an answer: what the model said in each of its turns. */
export const joined = (turns: string[]): string => turns.filter((t) => t).join("\n\n")
/** What came after `before`, which `text` starts with. */
export const addedTo = (before: string, text: string): string => (before ? text.slice(before.length + 2) : text)
/** What the model said in the turns of an answer in which it asked for tools. */
export const turnsOf = (db: Db, message: string): string[] => db.prepare("SELECT text FROM parts WHERE message = ? AND call IS NULL ORDER BY nr").all(message).map((r) => r.text as string)
/** An answer's last words, without what it said beside its steps. While it has none yet, the last that it said beside one. */
export function lastWords(db: Db, message: string, text: string): string {
  const turns = turnsOf(db, message), before = joined(turns)
  return (before && text.startsWith(before) ? addedTo(before, text) : before ? "" : text) || turns.findLast((x) => x.trim()) || text
}
