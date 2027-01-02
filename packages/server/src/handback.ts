// An answer in a chat whose bot waited for its person to give its browser back when the server stopped. It still waits after
// that, as the same answer, and its step has no result before they gave it back or something else ended the waiting.
import { came } from "./loops.ts"
import type { Db } from "./storage.ts"

const step = `SELECT p.message, p.nr, p.input ->> 'do' AS does FROM parts p JOIN messages m ON m.id = p.message JOIN chats c ON c.id = m.chat
  WHERE m.state = 'writing' AND p.name = 'browser' AND p.started IS NOT NULL AND p.result IS NULL`

/** Whether an answer is in a step that waits for that. While the server runs, its tool knows more. */
export const waitsForBrowser = (db: Db, message: string): boolean => db.prepare(`${step} AND c.waits = 1 AND m.id = ?`).get(message) !== undefined

/** What changes nothing on a page, whatever came of it. The person can have taken the browser just after anything else took effect. */
const harmless = ["open", "read", "find", "look", "ask"]
const nothing = "The person has had the browser, and Fenir was restarted meanwhile, so this gave you nothing."
const unknown = "The person took the browser, and Fenir was restarted meanwhile, so it isn't known whether this took effect."
const ends = {
  given: "They have given it back. Read the page before you go on.",
  without: "They want you to go on without it. Do what you can, and say what is missing.",
  other: "They may still have it. If the work still needs it, use it again: it waits until they are done.",
}
/** Gives that step what came of it, once no tool runs in it any more. False if there is none. With "other" they can still have the browser, and giving it back later is heard as always. In a transaction. */
export function endsWaiting(db: Db, chat: string, how: keyof typeof ends): boolean {
  const p = db.prepare(`${step} AND m.chat = ?`).get(chat) as { message: string; nr: number; does: string } | undefined
  if (!p) return false
  const sure = harmless.includes(p.does), text = `${sure ? nothing : unknown} ${ends[how]}${sure ? "" : " If it changes something, don't do it again before you know that it didn't happen."}`
  db.prepare("UPDATE parts SET result = ?, failed = 1 WHERE message = ? AND nr = ?").run(text, p.message, p.nr)
  db.prepare("UPDATE step_counts SET came = ?2 WHERE message = ?1 AND nr = (SELECT max(nr) FROM step_counts WHERE message = ?1)").run({ 1: p.message, 2: sure ? came.nothing : came.unknown })
  if (how !== "other") db.prepare("UPDATE chats SET waits = 0 WHERE id = ?").run(chat)
  return true
}
